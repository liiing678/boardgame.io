/*
 * Copyright 2017 The boardgame.io Authors
 *
 * Use of this source code is governed by a MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

import { Random } from './random';
import { makeMove, undo } from '../../core/action-creators';
import { CreateGameReducer } from '../../core/reducer';
import { InitializeGame } from '../../core/initialize';
import { Client } from '../../client/client';
import type { Game } from '../../types';
import { PlayerView } from '../main';

function Init(seed) {
  return new Random({ seed });
}

test('random', () => {
  const r = Init('hi there');
  // make sure that subsequent calls are different.
  expect(r._random()).toBe(0.573_445_922_927_931);
  expect(r._random()).toBe(0.469_541_304_977_610_7);
  expect(r._random()).toBe(0.594_319_463_009_014_7);
});

test('predefined dice values', () => {
  const r = Init(0);

  const rfns = [4, 6, 8, 10, 12, 20].map((v) => {
    return { fn: r.api()[`D${v}`], highest: v };
  });

  rfns.forEach((pair) => {
    const result = pair.fn();
    expect(result).toBeDefined();
    expect(result).toBeGreaterThanOrEqual(1);
    expect(result).toBeLessThanOrEqual(pair.highest);
    expect(r.state.prngstate).toBeDefined();

    const multiple = pair.fn(5);
    expect(multiple).toBeDefined();
    expect(multiple).toHaveLength(5);
    multiple.forEach((m) => {
      expect(m).toBeGreaterThanOrEqual(1);
      expect(m).toBeLessThanOrEqual(pair.highest);
    });
  });
});

test('Random.Die', () => {
  const r = Init(0);
  const api = r.api();

  {
    const result = api.Die(123);
    expect(result).toBeDefined();
    expect(result).toBe(74);
    expect(r.state.prngstate).toBeDefined();
  }

  {
    const result = api.Die();
    expect(result).toBeDefined();
    expect(result).toBeLessThanOrEqual(6);
    expect(r.state.prngstate).toBeDefined();
  }

  {
    const multiple = api.Die(6, 3);
    expect(multiple).toBeDefined();
    expect(multiple).toHaveLength(3);
    multiple.forEach((m) => {
      expect(m).toBeGreaterThanOrEqual(1);
      expect(m).toBeLessThanOrEqual(6);
    });
    expect(r.state.prngstate).toBeDefined();
  }
});

test('Random.Number', () => {
  const r = Init(0);
  const result = r.api().Number();
  expect(result).toBeDefined();
  expect(result).toBeGreaterThanOrEqual(0);
  expect(result).toBeLessThanOrEqual(1);
  expect(r.state.prngstate).toBeDefined();
});

test('Random.Shuffle', () => {
  const r = Init(0);
  const initialTiles = ['A', 'B', 'C', 'D', 'E'];
  const tiles = [...initialTiles];
  const result = r.api().Shuffle(tiles);
  expect(result).toHaveLength(initialTiles.length);
  expect(result).toEqual(expect.arrayContaining(initialTiles));
  expect(result.sort()).toEqual(initialTiles);
  expect(r.state.prngstate).toBeDefined();
});

test('Random API is not executed optimisitically', () => {
  const game: Game = {
    seed: 0,
    moves: {
      rollDie: ({ G, random }) => ({ ...G, die: random.D6() }),
    },
  };

  {
    const reducer = CreateGameReducer({ game });
    let state = InitializeGame({ game });
    expect(state.G.die).not.toBeDefined();
    state = reducer(state, makeMove('rollDie'));
    expect(state.G).toMatchObject({ die: 4 });
  }

  {
    const reducer = CreateGameReducer({ game, isClient: true });
    let state = InitializeGame({ game });
    expect(state.G.die).not.toBeDefined();
    state = reducer(state, makeMove('rollDie'));
    expect(state.G.die).not.toBeDefined();
  }
});

test('Random API works when its state is redacted by playerView', () => {
  const game = {
    seed: 0,
    moves: {
      rollDie: ({ G, random }) => ({ ...G, die: random.D6() }),
    },
  };

  const opts = { game, isClient: true };
  const reducer = CreateGameReducer(opts);
  let state = InitializeGame({ game });
  state.plugins = PlayerView(state, { ...opts, playerID: '0' });
  expect(state.plugins.random.data).not.toBeDefined();
  expect(state.G.die).not.toBeDefined();
  state = reducer(state, makeMove('rollDie'));
  expect(state.G.die).not.toBeDefined();
});

test('turn.onBegin has ctx APIs at the beginning of the game', () => {
  let random = null;
  let events = null;

  const game: Game = {
    turn: {
      onBegin: (context) => {
        random = context.random;
        events = context.events;
      },
    },
  };

  InitializeGame({ game });
  expect(random).not.toBe(null);
  expect(events).not.toBe(null);
});

test('PRNG state is not sent to the client', () => {
  const client = Client({ game: {} });
  expect(client.getState().plugins.random.data).toBeUndefined();
});

// ================================================================
// Dice-flow integrity tests: seed → roll → undo → roll → save → load
// ================================================================

describe('random state integrity across undo, save, and load', () => {
  const game: Game = {
    seed: 'fixed-seed-123',
    moves: {
      rollD6: ({ G, random }) => {
        const result = random.D6();
        if (!G.history) G.history = [];
        G.history.push(result);
        G.lastRoll = result;
      },
      noRandom: ({ G }) => {
        if (!G.history) G.history = [];
        G.history.push('noRandom');
      },
    },
  };

  test('seed → roll → roll → undo restores prngstate correctly', () => {
    const reducer = CreateGameReducer({ game });
    let state = InitializeGame({ game });

    expect(state.plugins.random.data.prngstate).toBeUndefined();

    state = reducer(state, makeMove('rollD6'));
    const prng1 = state.plugins.random.data.prngstate;
    expect(prng1).toBeDefined();

    state = reducer(state, makeMove('rollD6'));
    const prng2 = state.plugins.random.data.prngstate;
    expect(prng2).toBeDefined();
    expect(prng2).not.toEqual(prng1);

    // Undo: prngstate should be restored to prng1
    state = reducer(state, undo());
    expect(state.plugins.random.data.prngstate).toEqual(prng1);
  });

  test('roll → undo → roll produces same result (deterministic replay)', () => {
    const reducer = CreateGameReducer({ game });
    let state = InitializeGame({ game });

    state = reducer(state, makeMove('rollD6'));
    const roll1 = state.G.lastRoll;

    state = reducer(state, undo());

    state = reducer(state, makeMove('rollD6'));
    const roll2 = state.G.lastRoll;

    expect(roll1).toBe(roll2);
  });

  test('exact dice-flow: seed → roll → roll → undo → roll → save → load → roll', () => {
    const reducer = CreateGameReducer({ game });
    let state = InitializeGame({ game });

    // roll 1
    state = reducer(state, makeMove('rollD6'));
    const roll1 = state.G.lastRoll;
    const prng1 = state.plugins.random.data.prngstate;

    // roll 2
    state = reducer(state, makeMove('rollD6'));
    const roll2 = state.G.lastRoll;
    const prng2 = state.plugins.random.data.prngstate;

    // undo to after roll 1
    state = reducer(state, undo());
    expect(state.G.lastRoll).toBe(roll1);
    expect(state.plugins.random.data.prngstate).toEqual(prng1);

    // roll again (must equal roll2)
    state = reducer(state, makeMove('rollD6'));
    expect(state.G.lastRoll).toBe(roll2);
    expect(state.plugins.random.data.prngstate).toEqual(prng2);

    // save → load
    const saved = JSON.parse(JSON.stringify(state));
    expect(saved.plugins.random.data.prngstate).toEqual(prng2);

    // load into fresh reducer
    const loadedReducer = CreateGameReducer({ game });
    let loaded = loadedReducer(saved, makeMove('rollD6'));

    // continue without save/load
    let continued = reducer(state, makeMove('rollD6'));

    expect(loaded.G.lastRoll).toBe(continued.G.lastRoll);
    expect(loaded.plugins.random.data.prngstate).toEqual(
      continued.plugins.random.data.prngstate,
    );
  });

  test('non-random events do not advance prngstate cursor', () => {
    const reducer = CreateGameReducer({ game });
    let state = InitializeGame({ game });

    // Call non-random move
    state = reducer(state, makeMove('noRandom'));
    expect(state.plugins.random.data.prngstate).toBeUndefined();

    // Then roll
    state = reducer(state, makeMove('rollD6'));
    const rollWithNoRandom = state.G.lastRoll;

    // Fresh state: roll directly (no non-random move first)
    let fresh = InitializeGame({ game });
    fresh = reducer(fresh, makeMove('rollD6'));

    expect(rollWithNoRandom).toBe(fresh.G.lastRoll);
  });

  test('prngstate survives JSON round-trip (serialization)', () => {
    const reducer = CreateGameReducer({ game });
    let state = InitializeGame({ game });

    state = reducer(state, makeMove('rollD6'));
    const prng = state.plugins.random.data.prngstate;

    const serialized = JSON.parse(JSON.stringify(state));
    expect(serialized.plugins.random.data.prngstate).toEqual(prng);
    expect(serialized.plugins.random.data.seed).toBe('fixed-seed-123');
  });

  test('loading saved state does not silently advance PRNG', () => {
    const reducer = CreateGameReducer({ game });
    let state = InitializeGame({ game });

    state = reducer(state, makeMove('rollD6'));
    const saved = JSON.parse(JSON.stringify(state));

    // Load and roll — should continue from where we left off
    const loadedReducer = CreateGameReducer({ game });
    let loaded = loadedReducer(saved, makeMove('rollD6'));

    let continued = reducer(state, makeMove('rollD6'));

    expect(loaded.G.lastRoll).toBe(continued.G.lastRoll);
    expect(loaded.plugins.random.data.prngstate).toEqual(
      continued.plugins.random.data.prngstate,
    );
  });

  test('player view does not expose prngstate (subsequent results)', () => {
    const reducer = CreateGameReducer({ game });
    let state = InitializeGame({ game });

    state = reducer(state, makeMove('rollD6'));
    expect(state.plugins.random.data.prngstate).toBeDefined();

    const view = PlayerView(state, { game, playerID: '0' });
    expect(view.random.data).toBeUndefined();
  });

  test('undo restores seed-only state when no prior random calls', () => {
    const reducer = CreateGameReducer({ game });
    let state = InitializeGame({ game });

    state = reducer(state, makeMove('rollD6'));
    expect(state.plugins.random.data.prngstate).toBeDefined();

    state = reducer(state, undo());
    expect(state.plugins.random.data.prngstate).toBeUndefined();
    expect(state.plugins.random.data.seed).toBe('fixed-seed-123');
  });

  test('client getState hides random data via playerView', () => {
    const client = Client({
      game: { seed: 0, moves: { roll: ({ G, random }) => { G.d = random.D6(); } } },
    });
    client.start();
    client.moves.roll();
    expect(client.getState().plugins.random.data).toBeUndefined();
  });
});
