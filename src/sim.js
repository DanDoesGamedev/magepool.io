// Pure, deterministic pool + spell simulation. No DOM, no Math.random, fixed timestep.
// Same table + balls + shot + casts → same result, so the CPU can test-fire shots
// and (later) two browsers can each run the shot themselves.
//
// Spells reach the sim only through five effect hooks, picked by spells.json `effect`:
//   spawn_wall · impulse · freeze · lift · scale
//
// When a spell goes off is data too, `trigger: { on, delay }`:
//   delay    `delay` seconds after the strike
//   contact  `delay` seconds after the cue ball first touches another ball (never touches → fizzles)

const FLAG_POTTED = 1, FLAG_LIFTED = 2, FLAG_FROZEN = 4, FLAG_SHRUNK = 8;
export const FLAGS = { POTTED: FLAG_POTTED, LIFTED: FLAG_LIFTED, FROZEN: FLAG_FROZEN, SHRUNK: FLAG_SHRUNK };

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
  return { tun: data.tunables, table, spells };
}

/**
 * Run one shot to rest.
 * @param balls  persistent balls [{id, owner, x, y, r, potted}]
 * @param shot   {angle (radians), power (0..1)}
 * @param casts  [{by, spell, x, y, angle, ballId}] in caster order (shooter first); nulls ignored.
 *               {spell, probe: true} casts nothing: it saves the balls at that spell's moment in `snaps`
 * @param opts   {record: true} keeps frames for playback
 */
export function runShot(ctx, balls0, shot, casts, opts = {}) {
  const { tun, table, spells } = ctx;
  const dt = 1 / tun.sim_hz;
  const friction = Math.pow(tun.table_friction, 120 * dt);
  const decel = tun.rolling_decel * dt;
  const R = table.ball_radius;
  const halfWall = tun.wall_thickness / 2;

  const balls = balls0.map(b => ({
    id: b.id, owner: b.owner, x: b.x, y: b.y, r: R, potted: b.potted,
    vx: 0, vy: 0, mass: 1, frozenUntil: -1, liftedUntil: -1, shrunkUntil: -1,
  }));
  const cue = balls[0];
  const speed = Math.max(0, Math.min(1, shot.power)) * tun.max_power;
  if (!cue.potted) { cue.vx = Math.cos(shot.angle) * speed; cue.vy = Math.sin(shot.angle) * speed; }

  const walls = [];
  const events = [];
  const potted = [];
  const frames = opts.record ? [] : null;
  const order = (casts || [])
    .map((c, i) => (c ? { c, i, s: spells[c.spell] } : null))
    .filter(Boolean)
    .sort((a, b) => a.s.order - b.s.order || a.i - b.i);

  // Each cast waits for its own moment: `at` is set now for timers, at first contact for the rest.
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
  const still = b => b.vx === 0 && b.vy === 0;

  for (let step = 0; step <= maxSteps; step++) {
    // 1. Spells whose moment has come, in data `order`, shooter first on ties.
    for (let i = 0; i < pending.length; i++) {
      const { c, s, at } = pending[i];
      if (at === null || t < at) continue;
      pending.splice(i--, 1);
      settle = 20;
      if (c.probe) { snaps[c.spell] = balls.map(b => ({ id: b.id, owner: b.owner, x: b.x, y: b.y, vx: b.vx, vy: b.vy, potted: b.potted })); continue; }
      effectsEnd = Math.max(effectsEnd, applySpell(c, s, balls, walls, t, R, events));
    }

    // 2. Effects running out.
    for (const b of balls) {
      if (b.frozenUntil >= 0 && t >= b.frozenUntil) { b.frozenUntil = -1; settle = 20; }
      if (b.liftedUntil >= 0 && t >= b.liftedUntil) { b.liftedUntil = -1; settle = 20; }
      if (b.shrunkUntil >= 0 && t >= b.shrunkUntil) { b.shrunkUntil = -1; b.r = R; b.mass = 1; settle = 20; }
    }
    const all = settle > 0;
    if (all) settle--;
    for (let i = walls.length - 1; i >= 0; i--) if (t >= walls[i].until) walls.splice(i, 1);

    if (frames && step % tun.record_every === 0) frames.push(frame(t, balls, walls));

    // 3. Move + slow down.
    for (const b of balls) {
      if (b.potted || b.frozenUntil >= 0 || (b.vx === 0 && b.vy === 0)) continue;
      b.x += b.vx * dt; b.y += b.vy * dt;
      b.vx *= friction; b.vy *= friction;
      const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (sp < tun.rest_speed) { b.vx = 0; b.vy = 0; }
      else { const k = Math.max(0, sp - decel) / sp; b.vx *= k; b.vy *= k; }
    }

    // 4. Pockets (lifted balls float over them).
    for (const b of balls) {
      if (b.potted || b.liftedUntil >= 0 || (!all && still(b))) continue;
      for (const p of table.pockets) {
        if ((b.x - p.x) ** 2 + (b.y - p.y) ** 2 < p.r * p.r) {
          b.potted = true; b.vx = 0; b.vy = 0; b.frozenUntil = -1;
          potted.push({ id: b.id, owner: b.owner, t });
          events.push({ t, type: 'pot', ballId: b.id, owner: b.owner });
          break;
        }
      }
    }

    // 5. Cushions.
    for (const b of balls) {
      if (b.potted || (!all && still(b))) continue;
      if (b.x < b.r) { b.x = b.r; if (b.vx < 0) b.vx = -b.vx * tun.cushion_bounce; }
      if (b.x > table.width - b.r) { b.x = table.width - b.r; if (b.vx > 0) b.vx = -b.vx * tun.cushion_bounce; }
      if (b.y < b.r) { b.y = b.r; if (b.vy < 0) b.vy = -b.vy * tun.cushion_bounce; }
      if (b.y > table.height - b.r) { b.y = table.height - b.r; if (b.vy > 0) b.vy = -b.vy * tun.cushion_bounce; }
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
        if (vn < 0) { b.vx -= (1 + w.bounce) * vn * nx; b.vy -= (1 + w.bounce) * vn * ny; }
      }
    }

    // 7. Ball–ball (lifted balls pass over; frozen balls have infinite mass).
    for (let i = 0; i < balls.length; i++) {
      const a = balls[i];
      if (a.potted || a.liftedUntil >= 0) continue;
      for (let j = i + 1; j < balls.length; j++) {
        const b = balls[j];
        if (b.potted || b.liftedUntil >= 0 || (!all && still(a) && still(b))) continue;
        let dx = b.x - a.x, dy = b.y - a.y;
        const rr = a.r + b.r, d2 = dx * dx + dy * dy;
        if (d2 >= rr * rr) continue;
        if (i === 0 && contactT === null) {
          contactT = t;
          events.push({ t, type: 'contact', ballId: b.id, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
          for (const p of pending) if (p.at === null) p.at = t + p.wait;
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
        const jmp = -(1 + tun.ball_bounce) * vn / (ia + ib);
        a.vx -= jmp * ia * nx; a.vy -= jmp * ia * ny;
        b.vx += jmp * ib * nx; b.vy += jmp * ib * ny;
      }
    }

    t += dt;
    if (t >= effectsEnd && !pending.some(p => p.at !== null) && balls.every(b => b.potted || (b.vx === 0 && b.vy === 0))) break;
  }
  // The cue ball never touched anything: contact spells have nothing to go off on.
  for (const { c, s } of pending) {
    if (!c.probe) events.push({ t, type: 'fizzle', by: c.by, spell: s.id, x: c.x, y: c.y, angle: c.angle, ballId: c.ballId });
  }
  if (frames) frames.push(frame(t, balls, walls));

  return {
    balls: balls.map(b => ({ id: b.id, owner: b.owner, x: b.x, y: b.y, r: R, potted: b.potted })),
    potted, events, frames, snaps, contactT, duration: t,
  };
}

/** When a spell goes off: its own `trigger`, else spell_delay after the strike. */
export function triggerOf(tun, s) {
  return { on: s.trigger?.on ?? 'delay', delay: s.trigger?.delay ?? (s.trigger?.on === 'contact' ? 0 : tun.spell_delay) };
}

function applySpell(c, s, balls, walls, t, R, events) {
  const P = s.params || {};
  const until = t + (s.duration || 0);
  const ev = { t, type: 'cast', by: c.by, spell: s.id, x: c.x, y: c.y, angle: c.angle, ballId: c.ballId };

  if (s.target === 'ball') {
    const b = balls[c.ballId];
    if (!b || b.potted) { events.push({ ...ev, type: 'fizzle' }); return t; }
    ev.x = b.x; ev.y = b.y;
    if (s.effect === 'freeze') { b.vx = 0; b.vy = 0; b.frozenUntil = until; }
    else if (s.effect === 'lift') { b.liftedUntil = until; }
    else if (s.effect === 'scale') { b.r = R * P.factor; b.mass = P.factor * P.factor; b.shrunkUntil = until; }
    events.push(ev);
    return until;
  }

  if (s.effect === 'spawn_wall') {
    const h = P.length / 2, ca = Math.cos(c.angle), sa = Math.sin(c.angle);
    walls.push({ x1: c.x - ca * h, y1: c.y - sa * h, x2: c.x + ca * h, y2: c.y + sa * h, bounce: P.bounce, until, by: c.by });
  } else if (s.effect === 'impulse') {
    for (const b of balls) {
      if (b.potted || b.frozenUntil >= 0) continue;
      const dx = b.x - c.x, dy = b.y - c.y, d = Math.sqrt(dx * dx + dy * dy);
      if (d > P.radius) continue;
      let ux, uy, mag;
      if (P.mode === 'radial') {
        ux = d === 0 ? 1 : dx / d; uy = d === 0 ? 0 : dy / d;
        mag = P.force * (1 - d / P.radius);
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

function closestOnSegment(w, px, py) {
  const ex = w.x2 - w.x1, ey = w.y2 - w.y1;
  const L = ex * ex + ey * ey;
  const k = L === 0 ? 0 : Math.max(0, Math.min(1, ((px - w.x1) * ex + (py - w.y1) * ey) / L));
  return [w.x1 + ex * k, w.y1 + ey * k];
}

function frame(t, balls, walls) {
  return {
    t,
    b: balls.map(b => [b.x, b.y, b.r,
      (b.potted ? FLAG_POTTED : 0) | (b.liftedUntil >= 0 ? FLAG_LIFTED : 0) |
      (b.frozenUntil >= 0 ? FLAG_FROZEN : 0) | (b.shrunkUntil >= 0 ? FLAG_SHRUNK : 0)]),
    w: walls.map(w => [w.x1, w.y1, w.x2, w.y2]),
  };
}

/** Aim guide: where the cue ball first touches a ball or cushion along `angle`. */
export function aimGuide(table, balls, angle, maxLen) {
  const cue = balls[0], R = table.ball_radius;
  const ux = Math.cos(angle), uy = Math.sin(angle);
  let best = maxLen, hit = null;
  for (const b of balls) {
    if (b.id === 0 || b.potted) continue;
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
