// CPU vs CPU balance run. Checks the kill criterion: "one spell is always the right answer,
// or the shot is decided before spells matter".
// Run: node scripts/balance.mjs [games=40] [p1Diff=hard] [p2Diff=hard]
import { run, report } from './balance-lib.mjs';

const [games = 40, d1 = 'hard', d2 = 'hard'] = process.argv.slice(2);
console.log(report(await run(Number(games), d1, d2), `${games} games, P1 ${d1} vs P2 ${d2}`));
