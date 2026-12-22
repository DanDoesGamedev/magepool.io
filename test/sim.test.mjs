import { test } from 'node:test';
import assert from 'node:assert/strict';
import { data } from './data.mjs';
import { runShot, makeCtx, newBalls, aimGuide } from '../src/sim.js';

const ctx = makeCtx(data, 'classic');
const R = ctx.table.ball_radius;
const UP = -Math.PI / 2;

// Cue + one object ball, everything else potted (off the table).
function setup(cue, obj) {
  const balls = newBalls(ctx.table).map(b => ({ ...b, potted: b.id > 1 }));
  Object.assign(balls[0], { x: cue[0], y: cue[1] });
  Object.assign(balls[1], { x: obj[0], y: obj[1] });
  return balls;
}
const potted = (res, id) => res.balls[id].potted;
const cast = (spell, extra) => ({ by: 0, spell, x: 0, y: 0, angle: 0, ballId: null, ...extra });

// Same table, but one spell goes off at a time the test picks (so tuning data can't break physics tests).
const timed = (id, trigger) => ({ ...ctx, spells: { ...ctx.spells, [id]: { ...ctx.spells[id], trigger } } });
const AT = delay => ({ on: 'delay', delay });

// Straight up the middle into the top middle pocket (500, 0). Slow enough that spells
// go off while the object ball is still rolling.
const LANE = () => setup([500, 450], [500, 250]);
const LANE_SHOT = { angle: UP, power: 0.3 };

test('break shot comes to rest before the time cap', () => {
  const res = runShot(ctx, newBalls(ctx.table), { angle: 0, power: 1 }, []);
  assert.ok(res.duration < data.tunables.max_shot_time, `took ${res.duration}s`);
});

test('deterministic: same shot and casts give identical results', () => {
  const casts = [cast('fireball', { x: 720, y: 250 }), cast('ice_wall', { by: 1, x: 850, y: 250, angle: 1.2 })];
  const a = runShot(ctx, newBalls(ctx.table), { angle: 0.03, power: 0.9 }, casts, { record: true });
  const b = runShot(ctx, newBalls(ctx.table), { angle: 0.03, power: 0.9 }, casts, { record: true });
  assert.deepEqual(a, b);
});

test('baseline lane shot pots the object ball', () => {
  assert.ok(potted(runShot(ctx, LANE(), LANE_SHOT, []), 1));
});

test('ice wall blocks the pot', () => {
  const res = runShot(ctx, LANE(), LANE_SHOT, [cast('ice_wall', { x: 500, y: 90, angle: 0 })]);
  assert.ok(!potted(res, 1));
});

test('fireball melts an ice wall cast at the same moment', () => {
  const res = runShot(ctx, LANE(), LANE_SHOT, [
    cast('ice_wall', { x: 300, y: 90, angle: 0 }),
    cast('fireball', { by: 1, x: 300, y: 40 }),
  ]);
  assert.ok(res.events.some(e => e.type === 'melt'));
});

test('anchor stops a rolling ball dead', () => {
  const c = timed('anchor', AT(0.4));
  const at = runShot(c, LANE(), LANE_SHOT, [{ spell: 'anchor', probe: true }]).snaps.anchor[1];
  const res = runShot(c, LANE(), LANE_SHOT, [cast('anchor', { ballId: 1 })]);
  assert.ok(Math.hypot(at.vx, at.vy) > 50, 'ball should be moving when the spell goes off');
  assert.ok(!potted(res, 1));
});

test('levitate lets the cue pass under a ball', () => {
  const shot = { angle: 0, power: 0.5 };
  const base = runShot(ctx, setup([100, 250], [900, 250]), shot, []);
  assert.notDeepEqual([base.balls[1].x, base.balls[1].y], [900, 250], 'baseline should hit the ball');
  const res = runShot(timed('levitate', AT(0.4)), setup([100, 250], [900, 250]), shot, [cast('levitate', { ballId: 1 })], { record: true });
  const lifted = res.frames.filter(f => f.b[1][3] & 2);
  assert.ok(lifted.some(f => f.b[0][0] > 900), 'cue should get past the ball while it floats');
  assert.ok(lifted.every(f => f.b[1][0] === 900 && f.b[1][1] === 250), 'floating ball is not hit');
});

test('shrunk ball is light and flies off faster', () => {
  const shot = { angle: 0, power: 0.5 };
  const speedAfterHit = res => {
    const f = res.frames;
    const i = f.findIndex(fr => fr.b[1][0] > 701);
    return (f[i + 5].b[1][0] - f[i].b[1][0]) / (f[i + 5].t - f[i].t);
  };
  const base = runShot(ctx, setup([100, 250], [700, 250]), shot, [], { record: true });
  const small = runShot(timed('shrink', AT(0.2)), setup([100, 250], [700, 250]), shot, [cast('shrink', { ballId: 1 })], { record: true });
  assert.ok(speedAfterHit(small) > 1.3 * speedAfterHit(base));
});

test('gust pushes a resting ball along its direction', () => {
  const res = runShot(timed('gust', AT(0.2)), setup([150, 450], [500, 250]), { angle: Math.PI, power: 0.05 },
    [cast('gust', { x: 500, y: 250, angle: 0 })]);
  assert.ok(res.balls[1].x > 600, `ball at ${res.balls[1].x}`);
});

test('spell on a potted ball fizzles', () => {
  const res = runShot(ctx, LANE(), LANE_SHOT, [cast('anchor', { ballId: 3 })]);
  assert.ok(res.events.some(e => e.type === 'fizzle'));
});

test('aim guide finds the first ball on the line', () => {
  const g = aimGuide(ctx.table, newBalls(ctx.table), 0, 2000);
  assert.equal(g.ballId, 1);
  assert.ok(Math.abs(g.x - (700 - 2 * R)) < 0.01);
});

test('each spell goes off at its own delay after the strike', () => {
  const c = timed('ice_wall', AT(0.25));
  const e = runShot(c, LANE(), LANE_SHOT, [cast('ice_wall', { x: 300, y: 90 })]).events.find(x => x.type === 'cast');
  assert.ok(Math.abs(e.t - 0.25) < 0.01, `went off at ${e.t}`);
});

test('contact spells wait for the cue ball to hit something', () => {
  const c = timed('fireball', { on: 'contact', delay: 0.1 });
  const res = runShot(c, LANE(), LANE_SHOT, [cast('fireball', { x: 300, y: 90 })]);
  const e = res.events.find(x => x.type === 'cast');
  assert.ok(res.contactT > 0.1);
  assert.ok(Math.abs(e.t - res.contactT - 0.1) < 0.01, `contact ${res.contactT}, cast ${e.t}`);
});

test('contact spells fizzle when the cue ball hits nothing', () => {
  const c = timed('fireball', { on: 'contact', delay: 0 });
  const res = runShot(c, setup([500, 450], [900, 60]), { angle: Math.PI, power: 0.1 }, [cast('fireball', { x: 900, y: 80 })]);
  assert.equal(res.contactT, null);
  assert.ok(res.events.some(e => e.type === 'fizzle' && e.spell === 'fireball'));
  assert.deepEqual([res.balls[1].x, res.balls[1].y], [900, 60]);
});

test('every spell has a valid trigger', () => {
  for (const s of data.spells) {
    assert.ok(['delay', 'contact'].includes(s.trigger?.on), `${s.id}: trigger.on`);
    assert.ok(s.trigger.delay >= 0, `${s.id}: trigger.delay`);
  }
});
