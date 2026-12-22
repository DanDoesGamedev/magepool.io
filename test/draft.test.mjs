import { test } from 'node:test';
import assert from 'node:assert/strict';
import { data } from './data.mjs';
import { newSeries, startFrame, endFrame, seriesWinner, draft, cpuDraft, canRemove } from '../src/draft.js';

const series = () => newSeries(data, { seed: 11, decks: ['frost', 'storm'] });
const cards = p => [...p.hand, ...p.deck, ...p.discard].sort();

test('deck changes carry into the next frame', () => {
  let s = endFrame(data, series(), 0);
  assert.deepEqual(s.order, [1, 0], 'loser first');
  const take = s.offer[0];
  s = draft(data, s, 1, { take });
  s = draft(data, s, 0, { remove: 'shrink' });
  const m = startFrame(data, s);
  assert.equal(m.shooter, 1, 'loser breaks');
  assert.equal(cards(m.players[1]).length, 7);
  assert.ok(cards(m.players[1]).includes(take));
  assert.equal(cards(m.players[0]).length, 5);
  assert.ok(!cards(m.players[0]).includes('shrink'));
});

test('one shared offer: a taken spell is gone for the winner', () => {
  const s = endFrame(data, series(), 0);
  assert.equal(new Set(s.offer).size, data.tunables.draft_offer);
  const take = s.offer[1], next = draft(data, s, 1, { take });
  assert.ok(!next.offer.includes(take));
  assert.throws(() => draft(data, next, 0, { take }), /not on offer/);
});

test('first to two frames wins, and there is no offer after that', () => {
  let s = endFrame(data, series(), 1);
  assert.equal(seriesWinner(data, s), null);
  s = endFrame(data, s, 1);
  assert.equal(seriesWinner(data, s), 1);
  assert.equal(s.offer, null);
});

test('a deck cannot shrink below deck_min', () => {
  let s = endFrame(data, series(), 0);
  while (canRemove(data, s, 0)) s = draft(data, s, 0, { remove: s.decks[0][0] });
  assert.equal(s.decks[0].length, data.tunables.deck_min);
  assert.throws(() => draft(data, s, 0, { remove: s.decks[0][0] }), /smallest/);
});

test('offers follow rarity: commons turn up more than rares', () => {
  const seen = { common: 0, uncommon: 0, rare: 0 };
  for (let seed = 0; seed < 300; seed++) {
    for (const id of endFrame(data, newSeries(data, { seed, decks: ['frost', 'storm'] }), 0).offer) seen[data.spells.find(x => x.id === id).rarity]++;
  }
  const n = r => data.spells.filter(x => x.rarity === r).length;
  assert.ok(seen.common / n('common') > 1.5 * seen.rare / n('rare'), JSON.stringify(seen));
  assert.ok(data.spells.every(x => data.tunables.draft_weights[x.rarity]));
});

test('the CPU drafts something legal', () => {
  const s = endFrame(data, series(), 0);
  assert.doesNotThrow(() => draft(data, s, 1, cpuDraft(data, s, 1)));
});
