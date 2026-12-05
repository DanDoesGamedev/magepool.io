// CPU vs CPU balance run. Checks the kill criterion: "one spell is always the right answer,
// or the shot is decided before spells matter".
// Run: node scripts/balance.mjs [games=40] [p1Diff=hard] [p2Diff=hard]
import { data } from '../test/data.mjs';
import { newMatch, playTurn } from '../src/rules.js';
import { planShot, planReaction } from '../src/cpu.js';

const [games = 40, d1 = 'hard', d2 = 'hard'] = process.argv.slice(2);
const diffs = [d1, d2].map(id => data.difficulties.find(d => d.id === id));

const stats = {
  wins: [0, 0], shooterWins: 0, turns: [], thinkMs: [],
  offered: {}, cast: {}, passes: 0, decisions: 0,
  spellChanged: 0, // turns where the casts changed what got potted vs no spells
};
for (const s of data.spells) { stats.offered[s.id] = 0; stats.cast[s.id] = 0; }

for (let g = 0; g < Number(games); g++) {
  let m = newMatch(data, { seed: 1000 + g });
  m.shooter = g % 2; // alternate who breaks
  while (m.winner === null && m.turn < 80) {
    const s = m.shooter, o = 1 - s;
    let t0 = performance.now();
    const plan = planShot(data, m, diffs[s]);
    const react = planReaction(data, m, plan.shot, diffs[o]);
    stats.thinkMs.push(performance.now() - t0);

    const casts = []; casts[s] = plan.cast; casts[o] = react;
    for (const i of [0, 1]) {
      stats.decisions++;
      for (const h of new Set(m.players[i].hand)) stats.offered[h]++;
      if (casts[i]) stats.cast[casts[i].spell]++; else stats.passes++;
    }
    const before = m;
    const { match, result } = playTurn(data, m, plan.shot, casts);
    const plain = playTurn(data, before, plan.shot, [null, null]).result;
    if (JSON.stringify(plain.potted.map(p => p.id)) !== JSON.stringify(result.potted.map(p => p.id))) stats.spellChanged++;
    m = match;
  }
  if (m.winner !== null) stats.wins[m.winner]++;
  stats.turns.push(m.turn - 1);
}

const n = stats.turns.length, sum = a => a.reduce((x, y) => x + y, 0);
const pct = (a, b) => `${Math.round((100 * a) / b)}%`;
const totalTurns = sum(stats.turns);
console.log(`\n## Balance: ${n} games, P1 ${d1} vs P2 ${d2}\n`);
console.log(`| Metric | Value |\n|---|---|`);
console.log(`| Wins P1 / P2 | ${stats.wins[0]} / ${stats.wins[1]} |`);
console.log(`| Avg turns per game | ${(totalTurns / n).toFixed(1)} |`);
console.log(`| Turns where spells changed what was potted | ${pct(stats.spellChanged, totalTurns)} |`);
console.log(`| Pass rate | ${pct(stats.passes, stats.decisions)} |`);
console.log(`| CPU think time (both picks) avg / max | ${(sum(stats.thinkMs) / stats.thinkMs.length).toFixed(0)} / ${Math.max(...stats.thinkMs).toFixed(0)} ms |`);
console.log(`\n| Spell | In hand | Cast | Cast when held |\n|---|---|---|---|`);
for (const s of data.spells) {
  console.log(`| ${s.name} | ${stats.offered[s.id]} | ${stats.cast[s.id]} | ${pct(stats.cast[s.id], stats.offered[s.id] || 1)} |`);
}
