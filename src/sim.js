// Pure, deterministic pool + spell simulation. No DOM, no Math.random, fixed timestep.
// Same table + balls + shot + casts → same result, so the CPU can test-fire shots
// and (later) two browsers can each run the shot themselves.
//
// Spells reach the sim only through effect hooks, picked by spells.json `effect`:
//   spawn_wall · impulse · freeze · lift · scale · phase · seek · spawn_pocket · counter · surface
//
// When a spell goes off is data too, `trigger: { on, delay }`:
//   delay    `delay` seconds after the strike
//   strike   the instant the cue strikes (shot enchantments)
//   contact  `delay` seconds after the cue ball first touches another ball (never touches → fizzles)

const FLAG_POTTED = 1, FLAG_LIFTED = 2, FLAG_FROZEN = 4, FLAG_SHRUNK = 8, FLAG_HEAVY = 16, FLAG_GHOST = 32, FLAG_SEEK = 64;
export const FLAGS = { POTTED: FLAG_POTTED, LIFTED: FLAG_LIFTED, FROZEN: FLAG_FROZEN, SHRUNK: FLAG_SHRUNK, HEAVY: FLAG_HEAVY, GHOST: FLAG_GHOST, SEEK: FLAG_SEEK };

/** Ball 0 is the cue ball (owner -1). Object balls come from tables.json in order. */
export function newBalls(table) {
  const r = table.ball_radius;
  const list = [{ owner: -1, x: table.head_spot[0], y: table.head_spot[1] }].concat(table.balls);
  return list.map((b, id) => ({ id, owner: b.owner, x: b.x, y: b.y, r, potted: false }));
}

/** Context the sim needs: tunables, the table row and spells keyed by id. */
export function makeCtx(data, tableId) {
  const table = data.tables.find(t => t.id === tableId) || data.tables[0];
  const spells = Object.fromEntries(data.spells.map(s => [s.id, s]));
  const surfaces = Object.fromEntries((data.surfaces || []).map(s => [s.id, s]));
  return { tun: data.tunables, table, spells, surfaces };
}

/** A ball in motion. A class with every field set up front keeps the hot loop fast. */
class Ball {
  constructor(b, r) {
    this.id = b.id; this.owner = b.owner; this.potted = b.potted;
    this.x = b.x; this.y = b.y; this.vx = 0; this.vy = 0; this.r = r; this.mass = 1;
    this.frozenUntil = -1; this.liftedUntil = -1; this.shrunkUntil = -1; this.seekUntil = -1;
    this.pocket = 1; this.land = 1; // how much wider pockets are for this ball: always, and as it lands
    this.glide = false; this.landing = false;
    this.ghostTo = -9;  // owner whose balls it passes through
    this.seeker = null; // on the cue ball; handed to the first ball it hits as `seek`
    this.seek = null;
  }
}

/**
 * Run one shot to rest.
 * @param balls  persistent balls [{id, owner, x, y, r, potted}]
 * @param shot   {angle (radians), power (0..1)}
 * @param casts  [{by, spell, x, y, angle, ballId}] in caster order (shooter first); nulls ignored.
 *               {spell, probe: true} casts nothing: it saves the balls at that spell's moment in `snaps`
 * @param opts   {record: true} keeps frames for playback;
 *               {zones: [{kind, x, y, r, turns}]} surfaces already on the table. The result's `zones` adds this shot's
 */
export function runShot(ctx, balls0, shot, casts, opts = {}) {
  const { tun, table, spells } = ctx;
  const dt = 1 / tun.sim_hz;
  const friction = Math.pow(tun.table_friction, 120 * dt);
  const decel = tun.rolling_decel * dt;
  // Surfaces scale the drag: slick below 1, sticky above.
  const drag = Object.fromEntries(Object.values(ctx.surfaces).map(s => [s.id, { friction: Math.pow(friction, s.drag), decel: decel * s.drag }]));
  let zones = opts.zones || [];
  const R = table.ball_radius;
  const halfWall = tun.wall_thickness / 2;

  const balls = balls0.map(b => new Ball(b, R));
  const cue = balls[0];
  const speed = Math.max(0, Math.min(1, shot.power)) * tun.max_power;
  if (!cue.potted) { cue.vx = Math.cos(shot.angle) * speed; cue.vy = Math.sin(shot.angle) * speed; }

  const walls = [];
  const rifts = []; // pockets that spells open for a while
  const events = [];
  const potted = [];
  const frames = opts.record ? [] : null;
  const knocks = opts.record ? [] : null; // what hit what and how fast, for sound and sparks
  const order = (casts || [])
    .map((c, i) => (c ? { c, i, s: spells[c.spell] } : null))
    .filter(Boolean)
    .sort((a, b) => a.s.order - b.s.order || a.i - b.i);

  // Each cast waits for its own moment: `at` is set now for timers, at first contact for the rest.
  const pot = (b, t) => {
    b.potted = true; b.vx = 0; b.vy = 0; b.frozenUntil = -1;
    potted.push({ id: b.id, owner: b.owner, t });
    events.push({ t, type: 'pot', ballId: b.id, owner: b.owner, x: b.x, y: b.y });
  };
  const pending = order.map(o => {
    const trig = triggerOf(tun, o.s);
    return { ...o, wait: trig.delay, at: trig.on === 'contact' ? null : trig.delay };
  });
  const snaps = {};
  let contactT = null;
  let effectsEnd = 0;
  let t = 0;
  const maxSteps = Math.ceil(tun.max_shot_time / dt);
  // Balls at rest don't need checking against each other, except just after a spell or its end moves things.
  let settle = 0;

  for (let step = 0; step <= maxSteps; step++) {
    // 1. Spells whose moment has come, in data `order`, shooter first on ties.
    for (let i = 0; i < pending.length; i++) {
      const { c, s, at } = pending[i];
      if (at === null || t < at) continue;
      pending.splice(i--, 1);
      settle = 20;
      if (s.effect === 'counter' && !c.probe) { counter(c, s, pending, t, events); continue; }
      if (c.probe) { snaps[c.spell] = balls.map(b => ({ id: b.id, owner: b.owner, x: b.x, y: b.y, vx: b.vx, vy: b.vy, potted: b.potted })); continue; }
      effectsEnd = Math.max(effectsEnd, applySpell(c, s, balls, walls, rifts, table.pockets, t, R, events));
      zones = applySurface(c, s, zones, tun, events);
    }

    // 2. Effects running out.
    for (const b of balls) {
      if (b.frozenUntil >= 0 && t >= b.frozenUntil) { b.frozenUntil = -1; settle = 20; }
      if (b.liftedUntil >= 0 && t >= b.liftedUntil) { b.liftedUntil = -1; b.glide = false; b.landing = true; settle = 20; }
      if (b.shrunkUntil >= 0 && t >= b.shrunkUntil) { b.shrunkUntil = -1; b.r = R; b.mass = 1; b.pocket = 1; settle = 20; }
      if (b.seekUntil >= 0 && t >= b.seekUntil) b.seekUntil = -1;
    }
    const all = settle > 0;
    if (all) settle--;
    for (const list of [walls, rifts]) for (let i = list.length - 1; i >= 0; i--) if (t >= list[i].until) list.splice(i, 1);

    if (frames && step % tun.record_every === 0) frames.push(frame(t, balls, walls, R, zones, rifts));

    // 3. Move + slow down.
    for (const b of balls) {
      if (b.potted || b.frozenUntil >= 0 || (b.vx === 0 && b.vy === 0)) continue;
      if (b.seekUntil >= 0) steer(b, b.seek.pocket, b.seek.turn * dt);
      b.x += b.vx * dt; b.y += b.vy * dt;
      if (b.glide) continue;
      let fr = friction, dc = decel;
      for (let i = 0; i < zones.length; i++) {
        const z = zones[i];
        if (dist2(z, b) < z.r * z.r) { const d = drag[z.kind]; fr = d.friction; dc = d.decel; } // newest on top
      }
      b.vx *= fr; b.vy *= fr;
      const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (sp < tun.rest_speed) { b.vx = 0; b.vy = 0; }
      else { const k = Math.max(0, sp - dc) / sp; b.vx *= k; b.vy *= k; }
    }

    // 4. Pockets (lifted balls float over them).
    for (const b of balls) {
      if (b.potted || b.liftedUntil >= 0 || (!all && b.vx === 0 && b.vy === 0)) continue;
      const wide = b.landing ? b.land : b.pocket;
      b.landing = false;
      for (const p of table.pockets) {
        const dx = b.x - p.x, dy = b.y - p.y, r = p.r * wide;
        if (dx * dx + dy * dy < r * r) {
          pot(b, t);
          break;
        }
      }
      // Rifts only take rolling balls, so opening one under a ball at rest isn't a free pot.
      if (rifts.length && !b.potted && (b.vx !== 0 || b.vy !== 0) && wide > 0) {
        for (const p of rifts) if (dist2(p, b) < p.r * p.r) { pot(b, t); break; }
      }
    }

    // 5. Cushions.
    for (const b of balls) {
      if (b.potted || (!all && b.vx === 0 && b.vy === 0)) continue;
      const vx0 = b.vx, vy0 = b.vy;
      if (b.x < b.r) { b.x = b.r; if (b.vx < 0) b.vx = -b.vx * tun.cushion_bounce; }
      if (b.x > table.width - b.r) { b.x = table.width - b.r; if (b.vx > 0) b.vx = -b.vx * tun.cushion_bounce; }
      if (b.y < b.r) { b.y = b.r; if (b.vy < 0) b.vy = -b.vy * tun.cushion_bounce; }
      if (b.y > table.height - b.r) { b.y = table.height - b.r; if (b.vy > 0) b.vy = -b.vy * tun.cushion_bounce; }
      if (knocks && (vx0 !== b.vx || vy0 !== b.vy)) knocks.push({ t, type: 'cushion', x: b.x, y: b.y, v: Math.max(vx0 !== b.vx ? Math.abs(vx0) : 0, vy0 !== b.vy ? Math.abs(vy0) : 0) });
    }

    // 6. Ice walls (lifted balls float over them).
    for (const w of walls) {
      for (const b of balls) {
        if (b.potted || b.liftedUntil >= 0 || b.frozenUntil >= 0) continue;
        const [cx, cy] = closestOnSegment(w, b.x, b.y);
        let nx = b.x - cx, ny = b.y - cy;
        const d = Math.sqrt(nx * nx + ny * ny), lim = b.r + halfWall;
        if (d >= lim) continue;
        if (d === 0) { nx = -(w.y2 - w.y1); ny = w.x2 - w.x1; } // dead centre: push off the face
        const n = Math.sqrt(nx * nx + ny * ny); nx /= n; ny /= n;
        b.x = cx + nx * lim; b.y = cy + ny * lim;
        const vn = b.vx * nx + b.vy * ny;
        if (vn < 0) {
          b.vx -= (1 + w.bounce) * vn * nx; b.vy -= (1 + w.bounce) * vn * ny;
          if (knocks) knocks.push({ t, type: 'wall', x: cx, y: cy, v: -vn });
        }
      }
    }

    // 7. Ball–ball (lifted balls pass over; frozen balls have infinite mass).
    for (let i = 0; i < balls.length; i++) {
      const a = balls[i];
      if (a.potted || a.liftedUntil >= 0) continue;
      const aStill = a.vx === 0 && a.vy === 0;
      for (let j = i + 1; j < balls.length; j++) {
        const b = balls[j];
        if (b.potted || b.liftedUntil >= 0 || (!all && aStill && b.vx === 0 && b.vy === 0)) continue;
        let dx = b.x - a.x, dy = b.y - a.y;
        const rr = a.r + b.r, d2 = dx * dx + dy * dy;
        if (d2 >= rr * rr) continue;
        if (a.ghostTo === b.owner) continue;
        if (i === 0 && contactT === null) {
          contactT = t;
          events.push({ t, type: 'contact', ballId: b.id, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
          for (const p of pending) if (p.at === null) p.at = t + p.wait;
          a.ghostTo = -9;
        }
        const ia = a.frozenUntil >= 0 ? 0 : 1 / a.mass, ib = b.frozenUntil >= 0 ? 0 : 1 / b.mass;
        if (ia + ib === 0) continue;
        let d = Math.sqrt(d2);
        if (d === 0) { dx = 1; dy = 0; d = 1; }
        const nx = dx / d, ny = dy / d, overlap = rr - d;
        a.x -= nx * overlap * ia / (ia + ib); a.y -= ny * overlap * ia / (ia + ib);
        b.x += nx * overlap * ib / (ia + ib); b.y += ny * overlap * ib / (ia + ib);
        const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (vn >= 0) continue;
        if (knocks) knocks.push({ t, type: 'ball', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, v: -vn });
        const jmp = -(1 + tun.ball_bounce) * vn / (ia + ib);
        a.vx -= jmp * ia * nx; a.vy -= jmp * ia * ny;
        b.vx += jmp * ib * nx; b.vy += jmp * ib * ny;
        if (a.seeker) {
          b.seek = { pocket: pocketAhead(table.pockets, b), turn: a.seeker.turn };
          b.seekUntil = t + a.seeker.time;
          a.seeker = null;
        }
      }
    }

    t += dt;
    if (settle > 0) continue;
    let moving = false;
    for (let i = 0; i < balls.length && !moving; i++) moving = !balls[i].potted && (balls[i].vx !== 0 || balls[i].vy !== 0);
    if (!moving && !pending.some(p => p.at !== null)) {
      if (t >= effectsEnd) break;
      // Nothing left moving: running effects end now rather than keep everyone waiting.
      effectsEnd = t;
      for (const b of balls) for (const k of ['frozenUntil', 'liftedUntil', 'shrunkUntil']) if (b[k] > t) b[k] = t;
      for (const w of [...walls, ...rifts]) if (w.until > t) w.until = t;
      settle = 20;
    }
  }
  // The cue ball never touched anything: contact spells have nothing to go off on.
  for (const { c, s } of pending) {
    if (!c.probe) events.push({ t, type: 'fizzle', by: c.by, spell: s.id, x: c.x, y: c.y, angle: c.angle, ballId: c.ballId });
  }
  if (frames) frames.push(frame(t, balls, walls, R, zones, rifts));

  return {
    balls: balls.map(b => ({ id: b.id, owner: b.owner, x: b.x, y: b.y, r: R, potted: b.potted })),
    potted, events, frames, knocks, snaps, zones, contactT, duration: t,
  };
}

/** When a spell goes off: its own `trigger`, else spell_delay after the strike. */
export function triggerOf(tun, s) {
  const on = s.trigger?.on ?? 'delay';
  return { on, delay: on === 'strike' ? 0 : s.trigger?.delay ?? (on === 'contact' ? 0 : tun.spell_delay) };
}

/** Cancel the other mage's spell if it hasn't gone off yet. The timing is what lets shot enchantments through. */
function counter(c, s, pending, t, events) {
  const i = pending.findIndex(p => p.c.by !== c.by && !p.c.probe);
  const ev = { t, by: c.by, spell: s.id };
  if (i < 0) { events.push({ ...ev, type: 'fizzle' }); return; }
  const [hit] = pending.splice(i, 1);
  events.push({ ...ev, type: 'cast' }, { t, type: 'countered', by: hit.c.by, spell: hit.s.id });
}

function applySpell(c, s, balls, walls, rifts, pockets, t, R, events) {
  const P = s.params || {};
  const until = t + (s.duration || 0);
  const ev = { t, type: 'cast', by: c.by, spell: s.id, x: c.x, y: c.y, angle: c.angle, ballId: c.ballId };

  if (s.target === 'ball' || s.target === 'cue') {
    const b = balls[s.target === 'cue' ? 0 : c.ballId];
    if (!b || b.potted) { events.push({ ...ev, type: 'fizzle' }); return t; }
    ev.x = b.x; ev.y = b.y;
    if (s.effect === 'freeze') { b.vx = 0; b.vy = 0; b.frozenUntil = until; }
    else if (s.effect === 'lift') { b.liftedUntil = until; b.glide = !!P.glide; b.land = P.land || 1; }
    else if (s.effect === 'scale') {
      const k = P.factor || 1;
      b.r = R * k; b.mass = P.mass ?? k * k; b.pocket = P.pocket || 1; b.shrunkUntil = until;
    }
    else if (s.effect === 'seek') { b.seeker = { turn: P.turn, time: P.time }; }
    else if (s.effect === 'phase') { b.ghostTo = 1 - c.by; b.mass = P.mass || 1; b.pocket = P.pocket ?? 1; }
    events.push(ev);
    return until;
  }

  if (s.effect === 'spawn_wall') {
    const h = P.length / 2, ca = Math.cos(c.angle), sa = Math.sin(c.angle);
    walls.push({ x1: c.x - ca * h, y1: c.y - sa * h, x2: c.x + ca * h, y2: c.y + sa * h, bounce: P.bounce, until, spell: s.id });
  } else if (s.effect === 'spawn_pocket') {
    rifts.push({ x: c.x, y: c.y, r: P.radius, until });
  } else if (s.effect === 'impulse') {
    for (const b of balls) {
      if (b.potted || b.frozenUntil >= 0) continue;
      const dx = b.x - c.x, dy = b.y - c.y, d = Math.sqrt(dx * dx + dy * dy);
      if (d > P.radius) continue;
      let ux, uy, mag;
      if (P.mode === 'radial') {
        ux = d === 0 ? 1 : dx / d; uy = d === 0 ? 0 : dy / d;
        mag = P.force * (1 - d / P.radius);
      } else if (P.mode === 'home') { // each ball toward its own closest pocket
        const p = nearestPocket(pockets, b), px = p.x - b.x, py = p.y - b.y, pd = Math.sqrt(px * px + py * py) || 1;
        ux = px / pd; uy = py / pd; mag = P.force;
      } else {
        ux = Math.cos(c.angle); uy = Math.sin(c.angle);
        mag = P.force;
      }
      b.vx += ux * mag / b.mass; b.vy += uy * mag / b.mass;
    }
    if (P.melts) {
      for (let i = walls.length - 1; i >= 0; i--) {
        const [cx, cy] = closestOnSegment(walls[i], c.x, c.y);
        if (Math.hypot(cx - c.x, cy - c.y) <= P.radius) { events.push({ t, type: 'melt', x: cx, y: cy }); walls.splice(i, 1); }
      }
    }
  }
  events.push(ev);
  return until;
}

const nearestPocket = (pockets, b) => pockets.reduce((a, p) => (dist2(p, b) < dist2(a, b) ? p : a));

/** The pocket closest to dead ahead of a rolling ball. */
function pocketAhead(pockets, b) {
  let best = null, top = -Infinity;
  for (const p of pockets) {
    const dx = p.x - b.x, dy = p.y - b.y, k = (dx * b.vx + dy * b.vy) / Math.sqrt(dx * dx + dy * dy || 1);
    if (k > top) { top = k; best = p; }
  }
  return best;
}

/** Turn a ball's path toward a point by at most `max` radians, keeping its speed. */
function steer(b, p, max) {
  const dx = p.x - b.x, dy = p.y - b.y, sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy), d = Math.sqrt(dx * dx + dy * dy);
  if (sp === 0 || d === 0) return;
  const off = (b.vx * dy - b.vy * dx) / (sp * d); // sine of the angle still to turn
  const a = Math.max(-max, Math.min(max, off));
  const vx = b.vx - b.vy * a, vy = b.vy + b.vx * a, k = sp / Math.sqrt(vx * vx + vy * vy);
  b.vx = vx * k; b.vy = vy * k;
}

/** Surfaces a spell leaves (`surface`) or burns off (`melts`). Returns a new list, so frames can share the old one. */
function applySurface(c, s, zones, tun, events) {
  if (events[events.length - 1].type === 'fizzle') return zones;
  const reach = s.params?.radius || 0;
  const kept = s.params?.melts ? zones.filter(z => z.kind !== 'slick' || dist2(z, c) > reach * reach) : zones;
  if (!s.surface) return kept;
  return [...kept, { kind: s.surface.kind, x: c.x, y: c.y, r: s.surface.radius, turns: s.surface.turns ?? tun.surface_turns }];
}
const dist2 = (a, b) => (a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y);

function closestOnSegment(w, px, py) {
  const ex = w.x2 - w.x1, ey = w.y2 - w.y1;
  const L = ex * ex + ey * ey;
  const k = L === 0 ? 0 : Math.max(0, Math.min(1, ((px - w.x1) * ex + (py - w.y1) * ey) / L));
  return [w.x1 + ex * k, w.y1 + ey * k];
}

function frame(t, balls, walls, R, zones, rifts) {
  return {
    t,
    b: balls.map(b => [b.x, b.y, b.r,
      (b.potted ? FLAG_POTTED : 0) | (b.liftedUntil >= 0 ? FLAG_LIFTED : 0) |
      (b.frozenUntil >= 0 ? FLAG_FROZEN : 0) | (b.shrunkUntil >= 0 ? (b.r < R ? FLAG_SHRUNK : FLAG_HEAVY) : 0) |
      (b.ghostTo !== -9 ? FLAG_GHOST : 0) | (b.seeker || b.seekUntil >= 0 ? FLAG_SEEK : 0)]),
    w: walls.map(w => [w.x1, w.y1, w.x2, w.y2, w.spell]),
    z: zones,
    p: rifts.map(p => [p.x, p.y, p.r]),
  };
}

/** Aim guide: where the cue ball first touches a ball or cushion along `angle`. `through`: owner whose balls it passes. */
export function aimGuide(table, balls, angle, maxLen, through = null) {
  const cue = balls[0], R = table.ball_radius;
  const ux = Math.cos(angle), uy = Math.sin(angle);
  let best = maxLen, hit = null;
  for (const b of balls) {
    if (b.id === 0 || b.potted || b.owner === through) continue;
    // ray vs circle of radius 2R around b
    const ox = cue.x - b.x, oy = cue.y - b.y;
    const B = ox * ux + oy * uy, C = ox * ox + oy * oy - 4 * R * R;
    const disc = B * B - C;
    if (disc < 0) continue;
    const s = -B - Math.sqrt(disc);
    if (s > 0 && s < best) { best = s; hit = b.id; }
  }
  // cushions
  const lim = [];
  if (ux > 0) lim.push((table.width - R - cue.x) / ux); if (ux < 0) lim.push((R - cue.x) / ux);
  if (uy > 0) lim.push((table.height - R - cue.y) / uy); if (uy < 0) lim.push((R - cue.y) / uy);
  for (const s of lim) if (s >= 0 && s < best) { best = s; hit = null; }
  return { x: cue.x + ux * best, y: cue.y + uy * best, ballId: hit };
}

/** Nearest unpotted ball to a point, within `snap`. */
export function ballAt(balls, x, y, snap) {
  let best = null, bd = snap;
  for (const b of balls) {
    if (b.potted) continue;
    const d = Math.hypot(b.x - x, b.y - y);
    if (d <= bd) { bd = d; best = b.id; }
  }
  return best;
}
