// Online turns between two browsers, over any link with send() and onMessage. No DOM, no PeerJS.
//
// Each turn is commit–reveal: both sides send a hash of their secret choice, and only once both hashes
// are in does either side send the choice itself. Waiting to peek gets you nothing but a hash.
// The host's result is final: browsers can differ in the last decimal of cos/sin.

export const PROTOCOL = 1;

export async function digest(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const salt = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');

/** Both sides must run the same rules, so compare a hash of the game data on joining. */
export const fingerprint = data => digest(JSON.stringify([PROTOCOL, data.spells, data.tunables, data.tables, data.surfaces]));

/** A value that may arrive before or after someone asks for it, by key. */
class Mailbox {
  slots = new Map();
  slot(key) {
    if (!this.slots.has(key)) { const s = {}; s.promise = new Promise((res, rej) => { s.res = res; s.rej = rej; }); s.promise.catch(() => {}); this.slots.set(key, s); }
    return this.slots.get(key);
  }
  put(key, v) { this.slot(key).res(v); }
  get(key) { return this.slot(key).promise; }
  fail(err) { this.dead = err; for (const s of this.slots.values()) s.rej(err); }
}

export class Netplay {
  /** @param link {send(msg), onMessage, onClose, close()}; @param isHost host is player 0 */
  constructor(link, isHost) {
    this.link = link; this.isHost = isHost; this.me = isHost ? 0 : 1;
    this.box = new Mailbox();
    this.game = 0;
    this.onDrop = null;
    link.onMessage = m => this.receive(m);
    link.onClose = () => this.drop('The other mage left.');
  }

  receive(m) {
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
    if (m.t === 'bye') return this.drop(typeof m.why === 'string' ? m.why.slice(0, 80) : 'The other mage left.');
    this.box.put(`${m.t}:${m.key ?? ''}`, m);
  }

  drop(why) {
    if (this.closed) return;
    this.closed = true;
    this.box.fail(new Error(why));
    this.link.close();
    this.onDrop?.(why);
  }

  leave(why) {
    if (this.closed) return;
    this.onDrop = null;
    this.link.send({ t: 'bye', why });
    this.drop('');
  }

  send(t, key, body) { if (!this.closed) this.link.send({ t, key, ...body }); }
  wait(t, key) { return this.closed ? Promise.reject(new Error('closed')) : this.box.get(`${t}:${key ?? ''}`); }

  /** Swap decks and agree a seed. Resolves to {seed, decks} on both sides. */
  async handshake(data, deck) {
    const print = await fingerprint(data);
    this.send('hello', '', { print, deck });
    const them = await this.wait('hello');
    if (them.print !== print) throw new Error('You two have different versions of the game. Both refresh, then try again.');
    if (!legalDeck(data, them.deck)) throw new Error('The other mage sent a deck this game does not know.');
    this.decks = this.isHost ? [deck, them.deck] : [them.deck, deck];
    return this.nextGame();
  }

  /** Both sides call this for the first game and for each rematch; the host picks the seed. */
  async nextGame() {
    const n = ++this.game;
    this.send('ready', n);
    await this.wait('ready', n);
    if (this.isHost) {
      const seed = crypto.getRandomValues(new Int32Array(1))[0];
      this.send('seed', n, { seed });
      return { seed, decks: this.decks };
    }
    const { seed } = await this.wait('seed', n);
    return { seed: seed | 0, decks: this.decks };
  }

  /** Lock in my secret for a turn and get theirs. Mine leaves this browser only after their hash arrives. */
  async exchange(turn, secret) {
    const key = `${this.game}.${turn}`, mine = { secret: JSON.stringify(secret), salt: salt() };
    this.send('commit', key, { hash: await this.seal(this.me, key, mine) });
    const { hash } = await this.wait('commit', key);
    this.send('reveal', key, mine);
    const theirs = await this.wait('reveal', key);
    if (typeof theirs.secret !== 'string' || await this.seal(1 - this.me, key, theirs) !== hash) throw new Error('The other mage changed their pick after locking it in.');
    return cleanSecret(JSON.parse(theirs.secret));
  }
  // Who and when are part of the hash, so a hash can't be copied from the other side or an earlier turn.
  seal(who, key, { secret, salt: s }) { return digest(`${who}|${key}|${s}|${secret}`); }

  sendState(turn, match) { this.send('state', `${this.game}.${turn}`, { match }); }
  async state(turn) { return (await this.wait('state', `${this.game}.${turn}`)).match; }
}

function legalDeck(data, d) {
  if (typeof d === 'string') return data.decks.some(x => x.id === d);
  return Array.isArray(d) && d.length === data.tunables.deck_size && new Set(d).size === d.length && d.every(id => data.spells.some(s => s.id === id));
}

const num = (v, lo, hi) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : 0);
/** Keep only the fields the sim uses, in range. Whether the spell is in hand is checked by playTurn. */
export function cleanSecret(s) {
  const shot = s?.shot ? { angle: num(s.shot.angle, -10, 10), power: num(s.shot.power, 0, 1) } : null;
  const c = s?.cast;
  const cast = c && typeof c.spell === 'string'
    ? { spell: c.spell, x: num(c.x, -100, 2000), y: num(c.y, -100, 2000), angle: num(c.angle, -10, 10), ballId: Number.isInteger(c.ballId) ? c.ballId : null }
    : null;
  return { shot, cast };
}
