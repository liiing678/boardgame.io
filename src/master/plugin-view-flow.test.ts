import { getFilterPlayerView } from './filter-player-view';
import { Master } from './master';
import { InMemory } from '../server/db/inmemory';
import * as ActionCreators from '../core/action-creators';
import type { Game, Plugin, SyncInfo } from '../types';

function TransportAPI(send = jest.fn(), sendAll = jest.fn()) {
  return { send, sendAll };
}

describe('plugin-view-flow', () => {
  // Plugin that stores per-player secret goals + public scores.
  const safePlugin: Plugin = {
    name: 'safePlugin',
    setup: () => ({
      secretGoals: {
        '0': 'goal-a',
        '1': 'goal-b',
      } as Record<string, string>,
      publicScores: {
        '0': 0,
        '1': 0,
      } as Record<string, number>,
    }),
    playerView: ({ data, playerID }: any) => {
      const secretGoals: Record<string, string> = {};
      if (playerID) {
        secretGoals[playerID] = data.secretGoals[playerID];
      }
      return {
        publicScores: { ...data.publicScores },
        secretGoals,
      };
    },
  };

  const game: Game = {
    seed: 0,
    deltaState: true,
    plugins: [safePlugin],
    moves: {
      simple: ({ G }: any) => {
        G.marker = (G.marker || 0) + 1;
      },
    },
    turn: { moveLimit: 10 },
  };

  function getSyncState(filtered: any) {
    return (filtered.args[1] as SyncInfo).state;
  }

  // Single end-to-end flow that tests the complete sequence:
  // player0 → patch → reconnect-player1 → spectator → diff
  test('full flow: player0;patch;reconnect-player1;spectator;diff', async () => {
    const send = jest.fn();
    const sendAll = jest.fn();
    const db = new InMemory();
    const master = new Master(game, db, TransportAPI(send, sendAll));
    const filterPlayerView = getFilterPlayerView(game);

    // Bootstrap
    await master.onSync('matchID', '0', undefined, 2);

    // ----- player0 sync -----
    {
      await master.onSync('matchID', '0', undefined, 2);
      const payload = send.mock.calls.at(-1)[0];
      const filtered = filterPlayerView('0', payload);
      const state = getSyncState(filtered);
      const data: any = state.plugins.safePlugin.data;
      expect(data.secretGoals).toEqual({ '0': 'goal-a' });
      expect(data.publicScores).toEqual({ '0': 0, '1': 0 });
    }

    // ----- patch (stateID 0→1) -----
    {
      sendAll.mockClear();
      const action = ActionCreators.makeMove('simple', null, '0');
      await master.onUpdate(action, 0, 'matchID', '0');

      const payload = sendAll.mock.calls.at(-1)[0];
      expect(payload.type).toBe('patch');

      // Simulate pubSub broadcast: filter for each player on same payload
      const patch0 = filterPlayerView('0', payload);
      const patch1 = filterPlayerView('1', payload);
      const patchSpec = filterPlayerView(null, payload);

      for (const op of patch0.args[3] as any[]) {
        expect(op.path).not.toContain('secretGoals/1');
      }
      for (const op of patch1.args[3] as any[]) {
        expect(op.path).not.toContain('secretGoals/0');
      }
      for (const op of patchSpec.args[3] as any[]) {
        expect(op.path).not.toContain('secretGoals');
      }
    }

    // ----- reconnect player1 -----
    {
      send.mockClear();
      await master.onSync('matchID', '1', undefined, 2);
      const payload = send.mock.calls.at(-1)[0];
      const filtered = filterPlayerView('1', payload);
      const state = getSyncState(filtered);
      const data: any = state.plugins.safePlugin.data;
      expect(data.secretGoals).toEqual({ '1': 'goal-b' });
      expect(data.publicScores).toEqual({ '0': 0, '1': 0 });
    }

    // ----- patch after reconnect (stateID 1→2) -----
    {
      sendAll.mockClear();
      const action = ActionCreators.makeMove('simple', null, '0');
      await master.onUpdate(action, 1, 'matchID', '0');

      const payload = sendAll.mock.calls.at(-1)[0];
      expect(payload.type).toBe('patch');

      const patch1 = filterPlayerView('1', payload);
      for (const op of patch1.args[3] as any[]) {
        expect(op.path).not.toContain('secretGoals/0');
      }
    }

    // ----- spectator sync -----
    {
      send.mockClear();
      await master.onSync('matchID', null, undefined, 2);
      const payload = send.mock.calls.at(-1)[0];
      const filtered = filterPlayerView(null, payload);
      const state = getSyncState(filtered);
      const data: any = state.plugins.safePlugin.data;
      // Spectator sees no secret goals
      expect(data.secretGoals).toEqual({});
      // But sees all public scores
      expect(data.publicScores).toEqual({ '0': 0, '1': 0 });
    }

    // ----- diff: cross-player consistency -----
    {
      sendAll.mockClear();
      const action = ActionCreators.makeMove('simple', null, '0');
      await master.onUpdate(action, 2, 'matchID', '0');

      const payload = sendAll.mock.calls.at(-1)[0];

      // Full pubSub broadcast: filter for all in sequence
      const patch0 = filterPlayerView('0', payload);
      const patch1 = filterPlayerView('1', payload);
      const patchSpec = filterPlayerView(null, payload);

      const ops0 = (patch0.args[3] as any[]).map((o: any) => o.path);
      const ops1 = (patch1.args[3] as any[]).map((o: any) => o.path);
      const opsSpec = (patchSpec.args[3] as any[]).map((o: any) => o.path);

      // No secret goal paths in any view
      for (const path of ops0) expect(path).not.toContain('secretGoals/1');
      for (const path of ops1) expect(path).not.toContain('secretGoals/0');
      for (const path of opsSpec) {
        expect(path).not.toContain('secretGoals/0');
        expect(path).not.toContain('secretGoals/1');
      }
    }
  });
});
