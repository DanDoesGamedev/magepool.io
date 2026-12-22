// Player settings: rows in data/settings.json, saved on this device. Shown on the title and in the pause menu.
import { load, save } from './store.js';

/** Saved values over defaults. Unknown saved values are ignored. `reduced` is a row's default for people who ask for less motion. */
export function readSettings(rows, saved = load('settings', {}), lessMotion = false) {
  return Object.fromEntries(rows.map(r => {
    const v = saved?.[r.id], known = r.options.some(o => o.value === v);
    return [r.id, known ? v : lessMotion && 'reduced' in r ? r.reduced : r.default];
  }));
}
export const nameOf = (row, value) => row.options.find(o => o.value === value).name;
export const after = (row, value) => row.options[(row.options.findIndex(o => o.value === value) + 1) % row.options.length].value;
export const store = values => save('settings', values);
