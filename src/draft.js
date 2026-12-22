// Best of 3 with drafting: frame wins carry over, and decks change between frames.
// Pure: every function returns a new series.
import { newMatch, rand } from './rules.js';

export function newSeries(data, { seed = 1, decks }) {
  const lists = decks.map(d => (Array.isArray(d) ? d.slice() : data.decks.find(x => x.id === d).spells.slice()));
  return { seed: seed | 0, frame: 1, wins: [0, 0], decks: lists, offer: null, order: null };
}

/** The next frame's match. Whoever lost the last frame breaks. */
export function startFrame(data, s) {
  const m = newMatch(data, { seed: (s.seed + s.frame * 7919) | 0, decks: s.decks });
  if (s.order) m.shooter = s.order[0];
  return m;
}

export const seriesWinner = (data, s) => {
  const need = Math.ceil(data.tunables.series_frames / 2);
  return s.wins[0] >= need ? 0 : s.wins[1] >= need ? 1 : null;
};

/** Record a frame. If the series goes on, put out one shared offer; the loser picks first. */
export function endFrame(data, s0, winner) {
  const s = structuredClone(s0);
  s.wins[winner]++;
  s.frame++;
  s.order = [1 - winner, winner];
  s.offer = seriesWinner(data, s) === null ? drawOffer(data, s) : null;
  return s;
}

/** Different spells, weighted by `rarity`. */
function drawOffer(data, s) {
  const rng = { seed: (s.seed ^ (s.frame * 104729)) | 0 };
  const pool = data.spells.slice(), out = [];
  while (out.length < data.tunables.draft_offer && pool.length) {
    const w = pool.map(x => data.tunables.draft_weights[x.rarity]);
    let roll = rand(rng) * w.reduce((a, b) => a + b, 0), i = 0;
    while (i < w.length - 1 && (roll -= w[i]) >= 0) i++;
    out.push(pool.splice(i, 1)[0].id);
  }
  return out;
}

export const canRemove = (data, s, i) => s.decks[i].length > data.tunables.deck_min;

/** Player i changes their deck: {take: id} from the offer, {remove: id} from their deck, or {} to keep it. */
export function draft(data, s0, i, { take, remove } = {}) {
  const s = structuredClone(s0);
  if (take) {
    const k = s.offer.indexOf(take);
    if (k < 0) throw new Error(`${take} is not on offer`);
    s.offer.splice(k, 1);
    s.decks[i].push(take);
  } else if (remove) {
    if (!canRemove(data, s, i)) throw new Error('deck is at its smallest');
    const k = s.decks[i].indexOf(remove);
    if (k < 0) throw new Error(`${remove} is not in the deck`);
    s.decks[i].splice(k, 1);
  }
  return s;
}

/** The CPU takes the rarest spell it doesn't have; otherwise it keeps its deck. */
export function cpuDraft(data, s, i) {
  const weight = id => data.tunables.draft_weights[data.spells.find(x => x.id === id).rarity];
  const fresh = s.offer.filter(id => !s.decks[i].includes(id)).sort((a, b) => weight(a) - weight(b));
  return fresh.length ? { take: fresh[0] } : {};
}
