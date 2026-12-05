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

// Straight up the middle into the top middle pocket (500, 0). Slow enough that spells
// (at spell_delay) go off while the object ball is still rolling.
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
  const res = runShot(ctx, LANE(), LANE_SHOT, [cast('anchor', { ballId: 1 })]);
  const at = res.snap[1];
  assert.ok(Math.hypot(at.vx, at.vy) > 50, 'ball should be moving when the spell goes off');
  assert.ok(!potted(res, 1));
});

test('levitate lets the cue pass under a ball', () => {
  const shot = { angle: 0, power: 0.5 };
  const base = runShot(ctx, setup([100, 250], [900, 250]), shot, []);
  assert.notDeepEqual([base.balls[1].x, base.balls[1].y], [900, 250], 'baseline should hit the ball');
  const res = runShot(ctx, setup([100, 250], [900, 250]), shot, [cast('levitate', { ballId: 1 })], { record: true });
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
  const small = runShot(ctx, setup([100, 250], [700, 250]), shot, [cast('shrink', { ballId: 1 })], { record: true });
  assert.ok(speedAfterHit(small) > 1.3 * speedAfterHit(base));
});

test('gust pushes a resting ball along its direction', () => {
  const res = runShot(ctx, setup([150, 450], [500, 250]), { angle: Math.PI, power: 0.05 },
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
