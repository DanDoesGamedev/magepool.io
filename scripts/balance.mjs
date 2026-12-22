// CPU vs CPU balance run. Checks the kill criterion: "one spell is always the right answer,
// or the shot is decided before spells matter". Games are split across CPU cores.
// Run: node scripts/balance.mjs [games=40] [p1Diff=hard] [p2Diff=hard]
import { playGames, merge, report } from './balance-lib.mjs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';

if (!isMainThread) {
  parentPort.postMessage(playGames(workerData));
} else {
  const [games = 40, d1 = 'hard', d2 = 'hard'] = process.argv.slice(2);
  const n = Number(games), cores = Math.min(n, Math.max(1, availableParallelism()));
  const parts = await Promise.all(Array.from({ length: cores }, (_, k) => new Promise((res, rej) => {
    const from = Math.floor(k * n / cores), to = Math.floor((k + 1) * n / cores);
    new Worker(new URL(import.meta.url), { workerData: { from, to, d1, d2 } }).on('message', res).on('error', rej);
  })));
  console.log(report(merge(parts), `${n} games, P1 ${d1} vs P2 ${d2}`));
}
