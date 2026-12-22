// Small saved values (settings, your deck). Never throws: private windows just forget.
const KEY = slot => `magepool.v1.${slot}`;

export function load(slot, fallback) {
  try {
    const raw = localStorage.getItem(KEY(slot));
    return raw === null ? fallback : JSON.parse(raw);
  } catch { return fallback; }
}

export function save(slot, value) {
  try { localStorage.setItem(KEY(slot), JSON.stringify(value)); } catch { /* storage blocked */ }
}
