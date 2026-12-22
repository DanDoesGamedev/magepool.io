// CPU wizard. The sim is deterministic, so the CPU test-fires shots and spells
// off-screen and keeps the best. Difficulty rows (data/difficulties.json) set how
// many shots it tries, how much it fears your spell, and how shaky its hand is.
//
//   Shooting:  pick ~N candidate shots (ghost-ball pots + a few random)
//              → score each with no spells → keep the top K
//              → for each, try every cast in hand vs a few guesses at your cast
//              → also line up shots around each enchantment in hand (they pot balls a plain shot can't)
//   Reacting:  your shot is hidden → guess the shots you'd most like (`aim_guesses`),
//              then try every cast in hand against those guesses
import { runShot, makeCtx } from './sim.js';
import { rand, canCast } from './rules.js';

/** Plan the CPU's whole turn as shooter: {shot, cast}. */
export function planShot(data, m, diff) {
  const ctx = makeCtx(data, m.tableId);
  const me = m.shooter, rng = { seed: (m.seed ^ (m.turn * 7919)) | 0 };
  const shots = shotCandidates(ctx, m, me, diff.shot_samples, rng);

  const scored = shots.map(shot => ({ shot, score: score(ctx, m, me, runShot(ctx, m.balls, shot, [], { zones: m.zones })) }));
  const ranked = scored.slice().sort((a, b) => b.score - a.score).slice(0, diff.top_shots);

  let best = null;
  const consider = (shot, pick) => { if (!best || pick.score > best.score) best = { shot, ...pick }; };
  for (const { shot } of ranked) consider(shot, bestCast(ctx, m, me, shot, diff, rng));
  for (const { shot, cast } of enchantedShots(ctx, m, me, scored, diff)) consider(shot, bestCast(ctx, m, me, shot, diff, rng, [cast]));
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
    .map(shot => ({ shot, score: score(ctx, m, them, runShot(ctx, m.balls, shot, [], { zones: m.zones })) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, diff.aim_guesses);

  const hand = unique(m.players[me].hand).filter(id => canCast(ctx.spells[id], false));
  const mine = [null], seen = new Set();
  for (const { shot } of guesses) {
    for (const c of castOptions(ctx, m, hand, snapsFor(ctx, m, shot, hand), me)) {
      const key = JSON.stringify([c.spell, c.ballId, Math.round(c.x / 20), Math.round(c.y / 20), Math.round(c.angle * 4)]);
      if (!seen.has(key)) { seen.add(key); mine.push(c); }
    }
  }
  // Expect a spell from the shooter on every other guess.
  const theirs = unique(allSpells(m.players[them]));
  guesses.forEach((g, i) => {
    const pool = i % 2 && diff.opp_guesses ? castOptions(ctx, m, theirs, snapsFor(ctx, m, g.shot, theirs), them) : [];
    g.cast = pool.length ? pool[Math.floor(rand(rng) * pool.length)] : null;
  });
  return choose(mine, c => guesses.map(g => score(ctx, m, me, runShot(ctx, m.balls, g.shot, [g.cast, c], { zones: m.zones }))), diff, rng, ctx.tun.cpu_cast_margin).cast;
}

/** The best shot for each enchantment in hand, aimed with it in mind. */
function enchantedShots(ctx, m, me, scored, diff) {
  const out = [];
  const missing = scored.filter(x => x.shot.lined && x.score < 5); // lines a plain shot can't pot: these are what enchantments are for
  for (const id of unique(m.players[me].hand)) {
    const s = ctx.spells[id];
    if (s.target !== 'cue') continue;
    const from = s.effect === 'scale' || !missing.length ? scored : missing;
    const cast = { spell: id, ballId: 0, x: 0, y: 0, angle: 0, by: me };
    const tries = from.slice(0, diff.enchant_shots).map(({ shot }) => ({ shot, cast }));
    const best = tries
      .map(x => ({ ...x, score: score(ctx, m, me, runShot(ctx, m.balls, x.shot, [x.cast], { zones: m.zones })) }))
      .sort((a, b) => b.score - a.score)[0];
    if (best) out.push(best);
  }
  return out;
}

function bestCast(ctx, m, me, shot, diff, rng, only = null) {
  const them = 1 - me;
  const hand = unique(m.players[me].hand), theirs = unique(allSpells(m.players[them])).filter(id => canCast(ctx.spells[id], false));
  const snaps = snapsFor(ctx, m, shot, unique([...hand, ...theirs]));
  const mine = only || [null, ...castOptions(ctx, m, hand, snaps, me)];
  // Your hand is hidden, so guess from your whole deck.
  const theirPool = castOptions(ctx, m, theirs, snaps, them);
  const guesses = [null];
  for (let i = 0; i < diff.opp_guesses && theirPool.length; i++) {
    guesses.push(theirPool.splice(Math.floor(rand(rng) * theirPool.length), 1)[0]);
  }
  // Judge casts on slightly mis-hit shots, or the CPU picks lucky chain reactions no hand could repeat.
  const wobble = Math.max(diff.aim_noise, ctx.tun.cpu_wobble);
  const tries = guesses.map((g, i) => ({ g, shot: { ...shot, angle: shot.angle + (i ? gauss(rng) * wobble : 0) } }));
  return choose(mine, c => tries.map(t => score(ctx, m, me, runShot(ctx, m.balls, t.shot, [c, t.g], { zones: m.zones }))), diff, rng, ctx.tun.cpu_cast_margin);
}

/** Pick the option with the best mix of average and worst case; a cast must beat passing by `margin`. Low spell_skill picks at random. */
function choose(options, scoresFor, diff, rng, margin) {
  let best = { cast: null, score: -Infinity };
  for (const c of options) {
    const scores = scoresFor(c);
    const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
    const s = (1 - diff.pessimism) * mean + diff.pessimism * Math.min(...scores) - (c ? margin : 0);
    if (s > best.score) best = { cast: c, score: s };
  }
  if (rand(rng) > diff.spell_skill) best.cast = options[Math.floor(rand(rng) * options.length)];
  return best;
}

/** Where the balls are at the moment each spell would go off (missing: it would fizzle). */
const snapsFor = (ctx, m, shot, spellIds) =>
  runShot(ctx, m.balls, shot, spellIds.map(spell => ({ spell, probe: true })), { zones: m.zones }).snaps;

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
        list.push({ shot: { angle: Math.atan2(ay, ax), power: clamp(need * k, 0.1, 1), lined: true }, rank: cut - (ad + pd) / 3000 });
      }
    }
  }
  list.sort((a, b) => b.rank - a.rank);
  const out = list.slice(0, Math.ceil(n * 0.75)).map(c => c.shot);
  while (out.length < n) out.push({ angle: rand(rng) * Math.PI * 2, power: 0.4 + rand(rng) * 0.6 });
  return out;
}

/**
 * Sensible targets for each spell, read from where balls are when it goes off.
 * Every spell gets at most OPTIONS targets, so none looks strong just because it was tried more.
 */
const OPTIONS = 4;
function castOptions(ctx, m, spellIds, snaps, by) {
  const { table, spells } = ctx;
  const out = [];
  for (const id of spellIds) {
    if (!snaps[id]) continue;
    const s = spells[id];
    const at = (x, y, angle, extra) => ({ spell: id, by, ballId: null, x: clamp(x, 0, table.width), y: clamp(y, 0, table.height), angle, ...extra });
    if (s.target === 'cue' || s.target === 'none') {
      out.push(at(0, 0, 0, { ballId: 0 }));
      continue;
    }
    const live = snaps[id].filter(b => !b.potted);
    const speed = b => Math.hypot(b.vx, b.vy);
    const moving = live.filter(b => speed(b) > 30).sort((a, b) => speed(b) - speed(a)).slice(0, 2);
    const nearPocket = live
      .map(b => { const p = nearest(table.pockets, b); return { b, p, d: Math.hypot(p.x - b.x, p.y - b.y) }; })
      .filter(({ b, d }) => b.owner >= 0 && d < 160)
      .sort((a, b) => a.d - b.d);
    const picks = [
      ...moving.map(b => ({ b, p: nearest(table.pockets, b), rolling: true })),
      ...nearPocket.filter(n => !moving.includes(n.b)),
    ].slice(0, OPTIONS);
    for (const { b, p, rolling } of picks) {
      if (s.target === 'ball') { out.push(at(b.x, b.y, 0, { ballId: b.id })); continue; }
      const roll = Math.atan2(b.vy, b.vx), toPocket = Math.atan2(p.y - b.y, p.x - b.x);
      if (s.effect === 'spawn_wall') {
        if (rolling) out.push(at(b.x + b.vx * 0.12, b.y + b.vy * 0.12, roll + Math.PI / 2));
        else out.push(at((b.x + p.x) / 2, (b.y + p.y) / 2, toPocket + Math.PI / 2));
      } else if (s.effect === 'spawn_pocket') {
        // Open it where one of yours will roll, or under the cue ball on their shot.
        const t = b.owner === by ? 0.2 : 0.35;
        if (b.owner !== 1 - by) out.push(at(b.x + b.vx * t, b.y + b.vy * t, 0));
      } else if (s.effect === 'surface') {
        if (b.owner !== by) out.push(at(b.x + b.vx * 0.15, b.y + b.vy * 0.15, 0)); // bog theirs down
      } else {
        const dir = b.owner === by ? toPocket : toPocket + Math.PI; // yours in, theirs (and the cue) away
        const off = s.params.force < 0 ? 50 : -40; // pull from in front, push from behind
        if (s.params.mode === 'radial') out.push(at(b.x + Math.cos(dir) * off, b.y + Math.sin(dir) * off, 0));
        else if (s.params.mode === 'home') { if (b.owner === by) out.push(at(b.x, b.y, 0)); }
        else out.push(at(b.x, b.y, dir));
      }
    }
  }
  return out;
}

const allSpells = p => [...p.hand, ...p.deck, ...p.discard];
const unique = a => [...new Set(a)];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const nearest = (pockets, b) => pockets.reduce((a, p) => (Math.hypot(p.x - b.x, p.y - b.y) < Math.hypot(a.x - b.x, a.y - b.y) ? p : a));
function gauss(rng) { // Box–Muller on the seeded RNG
  const u = Math.max(1e-9, rand(rng)), v = rand(rng);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
