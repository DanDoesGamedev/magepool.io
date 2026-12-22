// Match rules: decks, hands, turns, scoring. Pure: every function returns a new match.
import { newBalls, runShot, makeCtx } from './sim.js';

/** mulberry32 step on m.seed. Deterministic, so a match replays from its seed. */
export function rand(holder) {
  holder.seed = (holder.seed + 0x6D2B79F5) | 0;
  let t = holder.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function shuffle(holder, arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand(holder) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function drawTo(holder, p, n) {
  while (p.hand.length < n) {
    if (!p.deck.length) {
      if (!p.discard.length) break;
      p.deck = shuffle(holder, p.discard);
      p.discard = [];
    }
    p.hand.push(p.deck.shift());
  }
}

/** `decks[i]` is player i's deck: an id from decks.json, or a list of spell ids (a built deck). */
export function newMatch(data, { seed = 1, tableId = 'classic', decks = [data.decks[0].id, data.decks[0].id] } = {}) {
  const ctx = makeCtx(data, tableId);
  const m = {
    seed: seed | 0, tableId, shooter: 0, turn: 1, winner: null,
    balls: newBalls(ctx.table),
    zones: [], // surfaces spells left on the table: {kind, x, y, r, turns}
    players: [0, 1].map(() => ({ deck: [], hand: [], discard: [], potted: 0 })),
  };
  m.players.forEach((p, i) => {
    const d = decks[i];
    p.deck = shuffle(m, Array.isArray(d) ? d : (data.decks.find(x => x.id === d) || data.decks[0]).spells);
    drawTo(m, p, data.tunables.hand_size);
  });
  return m;
}

/** Shot enchantments (`caster: "shooter"`) act on the strike, so only the shooter can use them. */
export const canCast = (spell, isShooter) => isShooter || spell.caster !== 'shooter';

export const clone = m => JSON.parse(JSON.stringify(m));

/**
 * Play a turn. `casts[i]` is player i's cast or null (pass).
 * Returns {match, result} where result is the sim result plus a summary.
 */
export function playTurn(data, m0, shot, casts, opts = {}) {
  if (m0.winner !== null) throw new Error('match is over');
  const m = clone(m0);
  const ctx = makeCtx(data, m.tableId);
  const tun = data.tunables;
  const s = m.shooter, o = 1 - s;

  casts.forEach((c, i) => {
    if (!c) return;
    if (!m.players[i].hand.includes(c.spell)) throw new Error(`P${i + 1} has no ${c.spell} in hand`);
    if (i !== s && !canCast(ctx.spells[c.spell], false)) throw new Error(`only the shooter can cast ${c.spell}`);
  });
  const ordered = [s, o].map(i => (casts[i] ? { ...casts[i], by: i } : null));
  const res = runShot(ctx, m.balls, shot, ordered, { ...opts, zones: m.zones });

  m.balls = res.balls;
  // This shot counts as a turn for surfaces that were already there.
  m.zones = res.zones.map(z => (m.zones.includes(z) ? { ...z, turns: z.turns - 1 } : z)).filter(z => z.turns > 0);
  const gained = [0, 0];
  let scratch = false;
  for (const p of res.potted) {
    if (p.owner >= 0) { m.players[p.owner].potted++; gained[p.owner]++; }
    else scratch = true;
  }
  if (scratch) {
    respawnCue(m, ctx.table);
    m.players[s].potted = Math.max(0, m.players[s].potted - (tun.scratch_penalty || 0));
  }

  casts.forEach((c, i) => {
    if (!c) return;
    const p = m.players[i];
    p.hand.splice(p.hand.indexOf(c.spell), 1);
    p.discard.push(c.spell);
    drawTo(m, p, tun.hand_size);
  });

  const [a, b] = [m.players[0].potted, m.players[1].potted];
  if (Math.max(a, b) >= tun.balls_to_win) m.winner = a === b ? s : (a > b ? 0 : 1);

  m.shooter = o;
  m.turn++;
  return { match: m, result: { ...res, gained, scratch, shooter: s, casts: ordered } };
}

function respawnCue(m, table) {
  const cue = m.balls[0], R = table.ball_radius;
  const [hx, hy] = table.head_spot;
  for (let k = 0; k < 40; k++) {
    // spiral out from the head spot until the cue ball fits
    const ang = k * 2.4, rad = k === 0 ? 0 : 2 * R * Math.sqrt(k);
    const x = Math.min(table.width - R, Math.max(R, hx + Math.cos(ang) * rad));
    const y = Math.min(table.height - R, Math.max(R, hy + Math.sin(ang) * rad));
    if (m.balls.every(b => b.id === 0 || b.potted || Math.hypot(b.x - x, b.y - y) > 2 * R + 1)) {
      Object.assign(cue, { x, y, potted: false });
      return;
    }
  }
  Object.assign(cue, { x: hx, y: hy, potted: false });
}
