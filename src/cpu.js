// CPU wizard. The sim is deterministic, so the CPU test-fires shots and spells
// off-screen and keeps the best. Difficulty rows (data/difficulties.json) set how
// many shots it tries, how much it fears your spell, and how shaky its hand is.
//
//   Shooting:  pick ~N candidate shots (ghost-ball pots + a few random)
//              → score each with no spells → keep the top K
//              → for each, try every cast in hand vs a few guesses at your cast
//   Reacting:  your shot is hidden → guess the shots you'd most like (`aim_guesses`),
//              then try every cast in hand against those guesses
import { runShot, makeCtx } from './sim.js';
import { rand } from './rules.js';

/** Plan the CPU's whole turn as shooter: {shot, cast}. */
export function planShot(data, m, diff) {
  const ctx = makeCtx(data, m.tableId);
  const me = m.shooter, rng = { seed: (m.seed ^ (m.turn * 7919)) | 0 };
  const shots = shotCandidates(ctx, m, me, diff.shot_samples, rng);

  const ranked = shots
    .map(shot => ({ shot, score: score(ctx, m, me, runShot(ctx, m.balls, shot, [])) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, diff.top_shots);

  let best = null;
  for (const { shot } of ranked) {
    const pick = bestCast(ctx, m, me, shot, diff, rng);
    if (!best || pick.score > best.score) best = { shot, ...pick };
  }
  const shot = {
    angle: best.shot.angle + gauss(rng) * diff.aim_noise,
    power: clamp(best.shot.power * (1 + gauss(rng) * diff.power_noise), 0.05, 1),
  };
  return { shot, cast: best.cast };
}

/** CPU isn't shooting: your shot is hidden, so it plans against the shots it thinks you'd pick. */
export function planReaction(data, m, diff) {
  const ctx = makeCtx(data, m.tableId);
  const them = m.shooter, me = 1 - them, rng = { seed: (m.seed ^ (m.turn * 104729)) | 0 };
  const guesses = shotCandidates(ctx, m, them, Math.max(6, diff.shot_samples >> 1), rng)
    .map(shot => ({ shot, score: score(ctx, m, them, runShot(ctx, m.balls, shot, [])) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, diff.aim_guesses);

  const hand = unique(m.players[me].hand);
  const mine = [null], seen = new Set();
  for (const { shot } of guesses) {
    for (const c of castOptions(ctx, m, hand, snapsFor(ctx, m, shot, hand), me)) {
      const key = JSON.stringify([c.spell, c.ballId, Math.round(c.x / 20), Math.round(c.y / 20), Math.round(c.angle * 4)]);
      if (!seen.has(key)) { seen.add(key); mine.push(c); }
    }
  }
  return choose(mine, c => guesses.map(g => score(ctx, m, me, runShot(ctx, m.balls, g.shot, [null, c]))), diff, rng).cast;
}

function bestCast(ctx, m, me, shot, diff, rng) {
  const them = 1 - me;
  const hand = unique(m.players[me].hand), theirs = unique(allSpells(m.players[them]));
  const snaps = snapsFor(ctx, m, shot, unique([...hand, ...theirs]));
  const mine = [null, ...castOptions(ctx, m, hand, snaps, me)];
  // Your hand is hidden, so guess from your whole deck.
  const theirPool = castOptions(ctx, m, theirs, snaps, them);
  const guesses = [null];
  for (let i = 0; i < diff.opp_guesses && theirPool.length; i++) {
    guesses.push(theirPool.splice(Math.floor(rand(rng) * theirPool.length), 1)[0]);
  }
  return choose(mine, c => guesses.map(g => score(ctx, m, me, runShot(ctx, m.balls, shot, [c, g]))), diff, rng);
}

/** Pick the option with the best mix of average and worst case; low spell_skill picks at random. */
function choose(options, scoresFor, diff, rng) {
  let best = { cast: null, score: -Infinity };
  for (const c of options) {
    const scores = scoresFor(c);
    const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
    const s = (1 - diff.pessimism) * mean + diff.pessimism * Math.min(...scores);
    if (s > best.score) best = { cast: c, score: s };
  }
  if (rand(rng) > diff.spell_skill) best.cast = options[Math.floor(rand(rng) * options.length)];
  return best;
}

/** Where the balls are at the moment each spell would go off (missing: it would fizzle). */
const snapsFor = (ctx, m, shot, spellIds) =>
  runShot(ctx, m.balls, shot, spellIds.map(spell => ({ spell, probe: true }))).snaps;

/** How good a shot result is for player `me`. Wins dominate, then balls, then leave. */
function score(ctx, m, me, res) {
  const them = 1 - me, win = ctx.tun.balls_to_win;
  let mine = 0, theirs = 0, scratch = false;
  for (const p of res.potted) {
    if (p.owner === me) mine++; else if (p.owner === them) theirs++; else scratch = true;
  }
  const a = m.players[me].potted + mine, b = m.players[them].potted + theirs;
  if (a >= win && a > b) return 1000;
  if (b >= win && b > a) return -1000;
  if (a >= win && a === b) return m.shooter === me ? 1000 : -1000;
  // Leave: balls close to a pocket are good for their owner next turn.
  let leave = 0;
  for (const ball of res.balls) {
    if (ball.potted || ball.owner < 0) continue;
    const d = Math.min(...ctx.table.pockets.map(p => Math.hypot(p.x - ball.x, p.y - ball.y)));
    leave += (ball.owner === me ? 1 : -1) / (1 + d / 100);
  }
  return 10 * (mine - theirs) - (scratch ? 3 : 0) + leave;
}

function shotCandidates(ctx, m, me, n, rng) {
  const { table } = ctx, R = table.ball_radius, cue = m.balls[0];
  const list = [];
  for (const b of m.balls) {
    if (b.potted || b.owner !== me) continue;
    for (const p of table.pockets) {
      const px = p.x - b.x, py = p.y - b.y, pd = Math.hypot(px, py);
      const ux = px / pd, uy = py / pd;
      const gx = b.x - ux * 2 * R, gy = b.y - uy * 2 * R; // ghost ball
      const ax = gx - cue.x, ay = gy - cue.y, ad = Math.hypot(ax, ay);
      const cut = (ax * ux + ay * uy) / ad; // 1 = dead straight
      if (cut < 0.3) continue;
      const need = clamp((ad + pd) / 1400 / cut, 0.15, 1);
      for (const k of [0.8, 1.15, 1.6]) {
        list.push({ shot: { angle: Math.atan2(ay, ax), power: clamp(need * k, 0.1, 1) }, rank: cut - (ad + pd) / 3000 });
      }
    }
  }
  list.sort((a, b) => b.rank - a.rank);
  const out = list.slice(0, Math.ceil(n * 0.75)).map(c => c.shot);
  while (out.length < n) out.push({ angle: rand(rng) * Math.PI * 2, power: 0.4 + rand(rng) * 0.6 });
  return out;
}

/** Sensible targets for each spell, read from where balls are when spells go off. */
function castOptions(ctx, m, spellIds, snaps, by) {
  const { table, spells } = ctx;
  const out = [];
  for (const id of spellIds) {
    if (!snaps[id]) continue;
    const s = spells[id];
    const live = snaps[id].filter(b => !b.potted);
    const speed = b => Math.hypot(b.vx, b.vy);
    const moving = live.filter(b => speed(b) > 30).sort((a, b) => speed(b) - speed(a)).slice(0, 2);
    const nearPocket = live
      .map(b => ({ b, p: nearest(table.pockets, b) }))
      .filter(({ b, p }) => b.owner >= 0 && Math.hypot(p.x - b.x, p.y - b.y) < 140);
    if (s.target === 'ball') {
      const keyBalls = unique([...moving.map(b => b.id), ...nearPocket.map(x => x.b.id)]).slice(0, 4);
      for (const ballId of keyBalls) out.push({ spell: id, ballId, x: 0, y: 0, angle: 0 });
      continue;
    }
    for (const b of moving) {
      const a = Math.atan2(b.vy, b.vx);
      const ahead = { x: clamp(b.x + b.vx * 0.12, 0, table.width), y: clamp(b.y + b.vy * 0.12, 0, table.height) };
      if (s.effect === 'spawn_wall') out.push({ spell: id, ...ahead, angle: a + Math.PI / 2 });
      else if (s.params.mode === 'radial') out.push({ spell: id, x: b.x + b.vx * 0.05, y: b.y + b.vy * 0.05, angle: 0 });
      else { out.push({ spell: id, x: b.x, y: b.y, angle: a + Math.PI / 2 }); out.push({ spell: id, x: b.x, y: b.y, angle: a - Math.PI / 2 }); }
    }
    for (const { b, p } of nearPocket.slice(0, 2)) {
      const toPocket = Math.atan2(p.y - b.y, p.x - b.x);
      if (s.effect === 'spawn_wall') out.push({ spell: id, x: (b.x + p.x) / 2, y: (b.y + p.y) / 2, angle: toPocket + Math.PI / 2 });
      else if (s.params.mode === 'radial') out.push({ spell: id, x: b.x - Math.cos(toPocket) * 40, y: b.y - Math.sin(toPocket) * 40, angle: 0 });
      else out.push({ spell: id, x: b.x, y: b.y, angle: b.owner === by ? toPocket : toPocket + Math.PI });
    }
  }
  return out.map(c => ({ ...c, by }));
}

const allSpells = p => [...p.hand, ...p.deck, ...p.discard];
const unique = a => [...new Set(a)];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const nearest = (pockets, b) => pockets.reduce((a, p) => (Math.hypot(p.x - b.x, p.y - b.y) < Math.hypot(a.x - b.x, a.y - b.y) ? p : a));
function gauss(rng) { // Box–Muller on the seeded RNG
  const u = Math.max(1e-9, rand(rng)), v = rand(rng);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
