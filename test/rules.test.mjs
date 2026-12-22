import { test } from 'node:test';
import assert from 'node:assert/strict';
import { data } from './data.mjs';
import { newMatch, playTurn } from '../src/rules.js';
import { planReaction } from '../src/cpu.js';

const HAND = data.tunables.hand_size;

test('new match deals a hand to each player from their deck', () => {
  const m = newMatch(data, { seed: 7 });
  for (const p of m.players) {
    assert.equal(p.hand.length, HAND);
    assert.equal(p.hand.length + p.deck.length, data.decks[0].spells.length);
  }
});

test('casting discards the spell and draws back to a full hand; shooter swaps', () => {
  const m = newMatch(data, { seed: 7 });
  const spell = m.players[0].hand[0];
  const { match } = playTurn(data, m, { angle: 0, power: 0.8 },
    [{ spell, x: 500, y: 250, angle: 0, ballId: 1 }, null]);
  assert.equal(match.players[0].hand.length, HAND);
  assert.deepEqual(match.players[0].discard, [spell]);
  assert.deepEqual(match.players[1].hand, m.players[1].hand, 'passing keeps your hand');
  assert.equal(match.shooter, 1);
});

test('casting a spell not in hand is refused', () => {
  const m = newMatch(data, { seed: 7 });
  const missing = data.decks[0].spells.find(s => !m.players[0].hand.includes(s));
  assert.throws(() => playTurn(data, m, { angle: 0, power: 0.5 }, [{ spell: missing, x: 0, y: 0, angle: 0 }, null]));
});

test('deck reshuffles from the discard pile when empty', () => {
  let m = newMatch(data, { seed: 3 });
  const size = data.decks[0].spells.length;
  for (let i = 0; i < size; i++) {
    m.shooter = 0;
    const spell = m.players[0].hand[0];
    m = playTurn(data, m, { angle: Math.PI, power: 0.02 }, [{ spell, x: 50, y: 50, angle: 0, ballId: 0 }, null]).match;
    m.winner = null;
  }
  const p = m.players[0];
  assert.equal(p.hand.length, HAND);
  assert.equal(p.hand.length + p.deck.length + p.discard.length, size);
});

test('potted balls count for their owner, even off the other player\'s shot', () => {
  const m = newMatch(data, { seed: 1 });
  // Clear the table to one P2 ball in front of the top middle pocket.
  m.balls.forEach(b => { if (b.id > 0) b.potted = true; });
  Object.assign(m.balls[0], { x: 500, y: 450 });
  const p2ball = m.balls.find(b => b.owner === 1);
  Object.assign(p2ball, { x: 500, y: 250, potted: false });
  const { match, result } = playTurn(data, m, { angle: -Math.PI / 2, power: 0.3 }, [null, null]);
  assert.deepEqual(result.gained, [0, 1]);
  assert.equal(match.players[1].potted, 1);
});

test('first to balls_to_win wins', () => {
  const m = newMatch(data, { seed: 1 });
  m.players[1].potted = data.tunables.balls_to_win - 1;
  m.balls.forEach(b => { if (b.id > 0) b.potted = true; });
  Object.assign(m.balls[0], { x: 500, y: 450 });
  Object.assign(m.balls.find(b => b.owner === 1), { x: 500, y: 250, potted: false });
  const { match } = playTurn(data, m, { angle: -Math.PI / 2, power: 0.3 }, [null, null]);
  assert.equal(match.winner, 1);
});

test('scratched cue ball comes back on the table', () => {
  const m = newMatch(data, { seed: 1 });
  Object.assign(m.balls[0], { x: 500, y: 200 });
  const { match, result } = playTurn(data, m, { angle: -Math.PI / 2, power: 0.5 }, [null, null]);
  assert.ok(result.scratch);
  assert.equal(match.balls[0].potted, false);
});

test('a match replays identically from its seed', () => {
  const play = () => {
    let m = newMatch(data, { seed: 99 });
    for (let i = 0; i < 4; i++) {
      const c = m.players[m.shooter].hand[0];
      m = playTurn(data, m, { angle: 0.1 * i, power: 0.7 }, m.shooter === 0
        ? [{ spell: c, x: 600, y: 200, angle: 1, ballId: 2 }, null]
        : [null, { spell: c, x: 600, y: 200, angle: 1, ballId: 2 }]).match;
      if (m.winner !== null) break;
    }
    return m;
  };
  assert.deepEqual(play(), play());
});

test('the CPU picks its reaction without being given the shot', () => {
  const m = newMatch(data, { seed: 5 });
  const cast = planReaction(data, m, data.difficulties[0]);
  assert.ok(cast === null || m.players[1].hand.includes(cast.spell));
  assert.deepEqual(planReaction(data, m, data.difficulties[0]), cast, 'same match, same pick');
});

test('only the shooter can cast a shot enchantment', () => {
  const m = newMatch(data, { seed: 7 });
  m.players[1].hand = ['seeker', 'gust', 'anchor'];
  const seeker = { spell: 'seeker', ballId: 0 };
  assert.throws(() => playTurn(data, m, { angle: 0, power: 0.5 }, [null, seeker]), /only the shooter/);
  m.shooter = 1;
  assert.ok(playTurn(data, m, { angle: 0, power: 0.5 }, [null, seeker]).result.events.some(e => e.spell === 'seeker'));
});

test('surfaces last surface_turns turns, then fade', () => {
  let m = newMatch(data, { seed: 1 });
  m.players[0].hand[0] = 'ice_wall';
  const quiet = { angle: Math.PI, power: 0.02 };
  m = playTurn(data, m, quiet, [{ spell: 'ice_wall', x: 500, y: 60, angle: 0 }, null]).match;
  assert.equal(m.zones.length, 1);
  for (let i = 0; i < data.tunables.surface_turns; i++) {
    assert.equal(m.zones.length, 1, `still there after ${i} turns`);
    m = playTurn(data, m, quiet, [null, null]).match;
  }
  assert.equal(m.zones.length, 0);
});

test('every surface a spell leaves exists in surfaces.json', () => {
  for (const s of data.spells) if (s.surface) assert.ok(data.surfaces.some(x => x.id === s.surface.kind), s.id);
});

test('there are 15 spells, and every deck is 6 different real ones', () => {
  assert.equal(data.spells.length, 15);
  const ids = new Set(data.spells.map(s => s.id));
  for (const d of data.decks) {
    assert.equal(new Set(d.spells).size, data.tunables.deck_size, d.id);
    assert.ok(d.spells.every(s => ids.has(s)), d.id);
  }
  const used = new Set(data.decks.flatMap(d => d.spells));
  assert.deepEqual([...ids].filter(i => !used.has(i)), [], 'every spell is in some deck');
});

test('a match can use a built deck', () => {
  const built = ['gust', 'fireball', 'rift', 'beckon', 'phase', 'magnet'];
  const p = newMatch(data, { decks: ['frost', built] }).players[1];
  assert.deepEqual([...p.hand, ...p.deck].sort(), built.slice().sort());
});
