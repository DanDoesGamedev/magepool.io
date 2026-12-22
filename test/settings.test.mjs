import { test } from 'node:test';
import assert from 'node:assert/strict';
import { data, readData } from './data.mjs';
import { readSettings, nameOf, after } from '../src/settings.js';
import { runShot, makeCtx } from '../src/sim.js';

const rows = readData('settings'), sounds = readData('sounds');

test('settings start on their defaults and ignore saved values that no longer exist', () => {
  assert.deepEqual(readSettings(rows, {}), Object.fromEntries(rows.map(r => [r.id, r.default])));
  assert.equal(readSettings(rows, { sound: 0 }).sound, 0);
  assert.equal(readSettings(rows, { sound: 99 }).sound, 0.6);
  assert.doesNotThrow(() => readSettings(rows, null));
  assert.equal(readSettings(rows, {}, true).effects, 'calm', 'less motion asked for');
  assert.equal(readSettings(rows, { effects: 'full' }, true).effects, 'full', 'but a choice wins');
});

test('the pause menu can step through every option and back', () => {
  for (const r of rows) {
    let v = r.default;
    for (const _ of r.options) { v = after(r, v); assert.ok(nameOf(r, v)); }
    assert.equal(v, r.default);
  }
});

test('every spell has a sound, and every layer can be played', () => {
  for (const s of data.spells) assert.ok(sounds[s.sound], s.id);
  for (const [id, layers] of Object.entries(sounds)) for (const l of layers) {
    assert.ok(l.freq > 0 && l.to > 0 && l.dur > 0 && l.gain > 0 && l.gain <= 1, id);
    assert.ok(['noise', 'sine', 'triangle', 'square', 'sawtooth'].includes(l.wave), id);
  }
});

test('recording a shot reports its knocks and does not change the result', () => {
  const ctx = makeCtx(data, 'classic'), T = ctx.table;
  const balls = [{ id: 0, owner: -1, x: 250, y: 250, potted: false }, ...T.balls.map((b, i) => ({ id: i + 1, owner: b.owner, x: b.x, y: b.y, potted: false }))];
  const shot = { angle: 0, power: 0.9 };
  const a = runShot(ctx, balls, shot, []), b = runShot(ctx, balls, shot, [], { record: true });
  assert.deepEqual(a.balls, b.balls);
  assert.equal(a.knocks, null);
  assert.ok(b.knocks.some(k => k.type === 'ball') && b.knocks.some(k => k.type === 'cushion'));
  assert.ok(b.knocks.every(k => k.v >= 0));
});
