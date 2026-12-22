// Plays whole CPU vs CPU matches to confirm the game stays balanced. Slow (about 2 minutes on 4 cores),
// so it has its own command: npm run test:balance. Seeds are fixed: a failure is a real change, not bad luck.
// The bands are wide on purpose. For exact numbers run: npm run balance
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { data } from '../data.mjs';
import { run } from '../../scripts/balance-lib.mjs';

const LADDER = [ // [weaker, stronger, least share of games the stronger one must win]
  ['easy', 'medium', 0.6],
  ['medium', 'hard', 0.6],
  ['easy', 'hard', 0.8],
];
for (const [weak, strong, least] of LADDER) {
  test(`${strong} beats ${weak} in at least ${least * 100}% of games`, async t => {
    const s = await run(24, weak, strong);
    const share = s.wins[1] / s.games;
    t.diagnostic(`${strong} won ${s.wins[1]} of ${s.games}`);
    assert.ok(share >= least, `won ${Math.round(share * 100)}%`);
  });
}

test('spells win games: a hard CPU beats the same CPU without spells', async t => {
  const s = await run(24, 'hard', 'hard', { mute: 1 });
  t.diagnostic(`the caster won ${s.wins[0]} of ${s.games}`);
  assert.ok(s.wins[0] / s.games >= 0.6);
});

test('an even match is fair, finishes, and uses every spell', async t => {
  const s = await run(48, 'hard', 'hard');
  const within = (what, v, lo, hi) => { t.diagnostic(`${what}: ${v.toFixed(2)}`); assert.ok(v >= lo && v <= hi, `${what} is ${v.toFixed(2)}, wanted ${lo}\u2013${hi}`); };
  assert.equal(s.wins[0] + s.wins[1], s.games, 'every game has a winner');
  within('share won by whoever breaks', s.breakerWins / s.games, 0.35, 0.65);
  within('shots per game', s.turns / s.games, 6, 20);
  within('turns where spells changed the pots', s.spellChanged / s.turns, 0.25, 0.75);
  for (const d of data.decks) within(`${d.name} deck wins`, s.deckWins[d.id] / s.deckGames[d.id], 0.25, 0.75);
  for (const x of data.spells) within(`${x.name} cast when held`, s.cast[x.id] / s.held[x.id], 0.05, 0.7);
});
