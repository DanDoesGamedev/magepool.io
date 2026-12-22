// Shared by the balance report (scripts/balance.mjs) and the difficulty tests.
import { data } from '../test/data.mjs';
import { newMatch, playTurn, canCast } from '../src/rules.js';
import { planShot, planReaction } from '../src/cpu.js';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';

const SPELL = Object.fromEntries(data.spells.map(s => [s.id, s]));
const zero = () => Object.fromEntries(data.spells.map(s => [s.id, 0]));

/**
 * Play n games between two difficulties, split across CPU cores. Same input, same result (think time aside).
 * @param opts.mute  a player who never casts, to measure what spells are worth
 */
export async function run(n, d1, d2, { mute = null } = {}) {
  const cores = Math.min(n, availableParallelism());
  return merge(await Promise.all(Array.from({ length: cores }, (_, k) => new Promise((res, rej) => {
    const from = Math.floor(k * n / cores), to = Math.floor((k + 1) * n / cores);
    new Worker(new URL(import.meta.url), { workerData: { balance: { from, to, d1, d2, mute } } }).on('message', res).on('error', rej);
  }))));
}

/** Games [from, to): seeds, decks and who breaks follow the game number. */
function playGames({ from, to, d1, d2, mute }) {
  const D = data.decks.map(d => d.id);
  const diffs = [d1, d2].map(id => data.difficulties.find(d => d.id === id));
  const st = { games: 0, wins: [0, 0], breakerWins: 0, deckGames: Object.fromEntries(D.map(d => [d, 0])), deckWins: Object.fromEntries(D.map(d => [d, 0])), turns: 0, thinkMs: 0, maxThinkMs: 0, held: zero(), cast: zero(), fizzled: zero(), passes: 0, decisions: 0, spellChanged: 0 };
  for (let g = from; g < to; g++) {
    // Every deck meets every other; mirror matches are skipped (they say nothing about decks).
    const a = (g >> 1) % D.length, b = (a + 1 + (g >> 3) % (D.length - 1)) % D.length;
    const decks = [D[a], D[b]];
    let m = newMatch(data, { seed: 1000 + g, decks });
    m.shooter = g % 2; // alternate who breaks
    while (m.winner === null && m.turn < 80) {
      const s = m.shooter, o = 1 - s;
      const t0 = performance.now();
      const plan = planShot(data, m, diffs[s]);
      const react = planReaction(data, m, diffs[o]);
      const ms = performance.now() - t0;
      st.thinkMs += ms; st.maxThinkMs = Math.max(st.maxThinkMs, ms);

      const casts = []; casts[s] = plan.cast; casts[o] = react;
      if (mute !== null) casts[mute] = null;
      for (const i of [0, 1]) {
        st.decisions++;
        for (const h of new Set(m.players[i].hand)) if (canCast(SPELL[h], i === s)) st.held[h]++;
        if (casts[i]) st.cast[casts[i].spell]++; else st.passes++;
      }
      const plain = playTurn(data, m, plan.shot, [null, null]).result;
      const { match, result } = playTurn(data, m, plan.shot, casts);
      for (const e of result.events) if (e.type === 'fizzle') st.fizzled[e.spell]++;
      const ids = r => r.potted.map(p => p.id).join();
      if (ids(plain) !== ids(result)) st.spellChanged++;
      st.turns++;
      m = match;
    }
    st.games++;
    decks.forEach((d, i) => { st.deckGames[d]++; if (m.winner === i) st.deckWins[d]++; });
    if (m.winner !== null) { st.wins[m.winner]++; if (m.winner === g % 2) st.breakerWins++; }
  }
  return st;
}

function merge(parts) {
  const add = (a, b) => (typeof a === 'number' ? a + b : Object.fromEntries(Object.keys(a).map(k => [k, add(a[k], b[k])])));
  const out = parts.reduce(add);
  out.maxThinkMs = Math.max(...parts.map(p => p.maxThinkMs));
  return out;
}

const pct = (a, b) => `${Math.round((100 * a) / (b || 1))}%`;
export function report(st, title) {
  const rows = [
    `\n## Balance: ${title}\n`,
    '| Metric | Value |\n|---|---|',
    `| Wins P1 / P2 | ${st.wins[0]} / ${st.wins[1]} |`,
    `| Wins for whoever breaks | ${pct(st.breakerWins, st.games)} |`,
    `| Avg turns per game | ${(st.turns / st.games).toFixed(1)} |`,
    `| Turns where spells changed what was potted | ${pct(st.spellChanged, st.turns)} |`,
    `| Pass rate | ${pct(st.passes, st.decisions)} |`,
    `| CPU think time (both picks) avg / max | ${(st.thinkMs / st.turns).toFixed(0)} / ${st.maxThinkMs.toFixed(0)} ms |`,
    '\n| Spell | Held (castable) | Cast | Cast when held | Fizzled |\n|---|---|---|---|---|',
    ...data.spells.map(s => `| ${s.name} | ${st.held[s.id]} | ${st.cast[s.id]} | ${pct(st.cast[s.id], st.held[s.id])} | ${pct(st.fizzled[s.id], st.cast[s.id])} |`),
    '\n| Deck | Games | Won |\n|---|---|---|',
    ...data.decks.map(d => `| ${d.name} | ${st.deckGames[d.id]} | ${pct(st.deckWins[d.id], st.deckGames[d.id])} |`),
  ];
  return rows.join('\n');
}

if (!isMainThread && workerData?.balance) parentPort.postMessage(playGames(workerData.balance));
