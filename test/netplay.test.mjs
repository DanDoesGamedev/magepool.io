import { test } from 'node:test';
import assert from 'node:assert/strict';
import { data } from './data.mjs';
import { Netplay, digest, cleanSecret } from '../src/netplay.js';
import { newMatch, playTurn } from '../src/rules.js';

/** Two links wired together. `log` records everything that crosses the network. */
function pair() {
  const log = [], a = { close() {} }, b = { close() {} };
  const wire = (from, to, who) => { from.send = m => { const x = JSON.parse(JSON.stringify(m)); log.push({ who, ...x }); queueMicrotask(() => to.onMessage(x)); }; };
  wire(a, b, 'host'); wire(b, a, 'guest');
  return { log, host: new Netplay(a, true), guest: new Netplay(b, false) };
}
const settle = () => new Promise(r => setTimeout(r, 20));

test('both sides agree on seed and decks', async () => {
  const { host, guest } = pair();
  const [h, g] = await Promise.all([host.handshake(data, 'frost'), guest.handshake(data, 'storm')]);
  assert.deepEqual(h, g);
  assert.deepEqual(h.decks, ['frost', 'storm']);
});

test('a waiting player sees only a hash: the pick is sent after both have locked in', async () => {
  const { host, guest, log } = pair();
  const secret = { shot: { angle: 1, power: 0.5 }, cast: { spell: 'gust', x: 1, y: 2, angle: 0, ballId: null } };
  const h = host.exchange(1, secret);
  await settle();
  assert.deepEqual(log.map(m => m.t), ['commit'], 'only the hash has left the host');
  assert.ok(!JSON.stringify(log).includes('gust'));
  const g = guest.exchange(1, { cast: null });
  assert.deepEqual(await g, secret);
  assert.deepEqual(await h, { shot: null, cast: null });
});

test('changing the pick after locking in is caught', async () => {
  const { host, guest } = pair();
  const real = guest.link.send;
  guest.link.send = m => real(m.t === 'reveal' ? { ...m, secret: JSON.stringify({ cast: { spell: 'anchor' } }) } : m);
  const g = guest.exchange(1, { cast: null });
  await assert.rejects(host.exchange(1, { cast: null }), /changed their pick/);
  await g;
});

test('copying the other side\'s hash does not work', async () => {
  const { host, guest } = pair();
  let hash, reveal;
  const got = guest.link.onMessage;
  guest.link.onMessage = m => { if (m.t === 'commit') { hash = m.hash; guest.link.send({ t: 'commit', key: m.key, hash }); } else if (m.t === 'reveal') { reveal = m; guest.link.send(reveal); } else got(m); };
  await assert.rejects(host.exchange(1, { cast: null }), /changed their pick/);
});

test('a full online frame stays in step, with the host\'s result final', async () => {
  const { host, guest } = pair();
  const [{ seed, decks }] = await Promise.all([host.handshake(data, 'frost'), guest.handshake(data, 'ember')]);
  let a = newMatch(data, { seed, decks }), b = newMatch(data, { seed, decks });
  for (let turn = 1; turn <= 4 && a.winner === null; turn++) {
    const mine = [0, 1].map(i => ({ shot: a.shooter === i ? { angle: turn, power: 0.8 } : null, cast: null }));
    const [fromGuest, fromHost] = await Promise.all([host.exchange(turn, mine[0]), guest.exchange(turn, mine[1])]);
    a = playTurn(data, a, mine[0].shot || fromGuest.shot, [null, null]).match;
    host.sendState(turn, a);
    b = playTurn(data, b, mine[1].shot || fromHost.shot, [null, null]).match;
    assert.deepEqual(b, await guest.state(turn));
  }
});

test('leaving tells the other side', async () => {
  const { host, guest } = pair();
  let why = null;
  host.onDrop = w => { why = w; };
  guest.leave();
  await settle();
  assert.match(why, /left/);
  await assert.rejects(host.exchange(1, {}));
});

test('different game data is refused, and odd input is cleaned', async () => {
  const { host, guest } = pair();
  const other = { ...data, tunables: { ...data.tunables, max_power: 1 } };
  await assert.rejects(Promise.all([host.handshake(data, 'frost'), guest.handshake(other, 'frost')]), /different versions/);
  assert.deepEqual(cleanSecret({ shot: { angle: 'x', power: 99 }, cast: { spell: 'gust', x: null, y: 1e9, angle: NaN, ballId: 'a', evil: 1 } }),
    { shot: { angle: 0, power: 1 }, cast: { spell: 'gust', x: 0, y: 2000, angle: 0, ballId: null } });
  assert.equal((await digest('a')).length, 64);
});
