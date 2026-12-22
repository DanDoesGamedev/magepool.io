// Loads data/*.json the same way the browser does, for headless tests.
import { readFileSync } from 'node:fs';
export const readData = f => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url)));
export const data = {
  tunables: readData('tunables'), spells: readData('spells'), decks: readData('decks'),
  tables: readData('tables'), difficulties: readData('difficulties'), surfaces: readData('surfaces'), tutorial: readData('tutorial'),
};
