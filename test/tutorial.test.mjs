import { test } from 'node:test';
import assert from 'node:assert/strict';
import { data } from './data.mjs';
import { playTurn } from '../src/rules.js';
import { lessonMatch, lessonPassed } from '../src/tutorial.js';

const play = (l, { shot, cast }, nudge = 0) => {
  const s = shot || l.foe.shot;
  return lessonPassed(l, playTurn(data, lessonMatch(data, l), { ...s, angle: s.angle + (shot ? nudge : 0) }, [cast, l.foe?.cast ?? null]).result);
};

for (const l of data.tutorial) {
  test(`lesson "${l.title}" can be passed, with room for a shaky hand`, () => {
    for (const nudge of [0, -0.015, 0.015]) assert.ok(play(l, l.solution, nudge), `nudge ${nudge}`);
    assert.ok(l.hand.every(id => data.spells.some(s => s.id === id)));
  });
  if (l.hand.length) test(`lesson "${l.title}" needs its spell`, () => assert.ok(!play(l, { ...l.solution, cast: null })));
}

test('defending works with any spell in the hand', () => {
  const l = data.tutorial.find(x => x.id === 'defend');
  assert.ok(play(l, { shot: null, cast: { spell: 'ice_wall', x: 940, y: 36, angle: 1.03, ballId: null } }), 'ice wall');
});
