// Loads data/*.json the same way the browser does, for headless tests.
import { readFileSync } from 'node:fs';
const read = f => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url)));
export const data = {
  tunables: read('tunables'), spells: read('spells'), decks: read('decks'),
  tables: read('tables'), difficulties: read('difficulties'), surfaces: read('surfaces'), tutorial: read('tutorial'),
};
