import { CreateGameReducer } from '../core/reducer';
import { InitializeGame } from '../core/initialize';
import { makeMove, gameEvent, undo } from '../core/action-creators';
import type { Game } from '../types';

const INVALID_MOVE = 'INVALID_MOVE';

test('trace stateIDs through master scenario', () => {
  const game: Game = {
    seed: 0,
    setup: () => ({
      players: { '0': { cards: ['card3'] }, '1': { cards: [] } },
      cards: ['card0', 'card1', 'card2'],
      discardedCards: [] as string[],
    }),
    turn: {
      activePlayers: { currentPlayer: { stage: 'A' } },
      stages: {
        A: {
          moves: {
            Invalid: () => INVALID_MOVE as any,
            A: {
              client: false,
              move: ({ G, playerID }: any) => {
                const card = G.players[playerID].cards.shift();
                G.discardedCards.push(card);
              },
            },
            B: {
              client: false,
              ignoreStaleStateID: true,
              move: ({ G, playerID }: any) => {
                const card = G.cards.pop();
                G.players[playerID].cards.push(card);
              },
            },
          },
        },
      },
    },
  };

  const reducer = CreateGameReducer({ game });
  let state = InitializeGame({ game, numPlayers: 2 });

  function show(step: string) {
    console.log(`[${step}] sid=${state._stateID} cp=${state.ctx.currentPlayer} ap=${JSON.stringify(state.ctx.activePlayers)} undo=${state._undo.length}`);
  }

  show('init');
  
  state = reducer(state, makeMove('A', null, '0'));
  show('moveA');
  
  state = reducer(state, gameEvent('endTurn'));
  show('endTurn');
  
  // undo from player 1 (no playerID in action payload)
  let s = reducer(state, undo());
  if (!(s as any).transients?.error) { state = s; show('undo1-ok'); }
  else { console.log('undo1 FAIL:', (s as any).transients.error.type); }
  
  // undo again
  s = reducer(state, undo());
  if (!(s as any).transients?.error) { state = s; show('undo2-ok'); }
  else { console.log('undo2 FAIL:', (s as any).transients.error.type); }
  
  // setActivePlayers
  state = reducer(state, gameEvent('setActivePlayers', [{ all: 'A' }], '0'));
  show('setAP');
  
  // undo with multiple active (should fail at master level, but let's check reducer)
  s = reducer(state, undo('0'));
  if (!(s as any).transients?.error) { state = s; show('undo3-ok'); }
  else { console.log('undo3 FAIL:', (s as any).transients.error.type, (s as any).transients.error.message); }
  
  // endStage for player 1
  state = reducer(state, gameEvent('endStage', undefined, '1'));
  show('endStage');
  
  // undo from player 0 when only player 0 is active (original: "Cannot undo other players' moves")
  s = reducer(state, undo('0'));
  if (!(s as any).transients?.error) { state = s; show('undo4-ok'); }
  else { console.log('undo4 FAIL:', (s as any).transients.error.type, (s as any).transients.error.message); }

  expect(true).toBe(true);
});
