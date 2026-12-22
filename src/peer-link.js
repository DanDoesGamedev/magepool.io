// WebRTC link between two browsers with a short room code, using PeerJS and its free public broker.
// The broker only introduces the two browsers; the game itself goes directly between them.
const PREFIX = 'ddgd-magepool-';
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I, L or O: they look like 1 and 0
export const CODE_LENGTH = 5;
export const cleanCode = s => String(s || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, CODE_LENGTH);
const newCode = () => [...crypto.getRandomValues(new Uint8Array(CODE_LENGTH))].map(b => LETTERS[b % LETTERS.length]).join('');

const WORDS = {
  'peer-unavailable': 'No room with that code. Check it with your friend.',
  'browser-incompatible': 'This browser can\'t play online.',
  network: 'Can\'t reach the room service. Check your connection.',
  'server-error': 'The room service is down. Try again in a minute.',
};
const say = e => new Error(WORDS[e.type] || 'The connection failed. Try again.');

let loading = null;
const library = () => (loading ||= new Promise((res, rej) => {
  const s = document.createElement('script');
  s.src = new URL('../vendor/peerjs.min.js', import.meta.url);
  s.onload = () => res(window.Peer);
  s.onerror = () => { loading = null; rej(new Error('Online play didn\'t load. Check your connection.')); };
  document.head.append(s);
}));

/** Tests can point at a broker on this machine with ?broker=9000. */
function options() {
  const port = Number(new URLSearchParams(location.search).get('broker'));
  return port ? { host: '127.0.0.1', port, path: '/', secure: false, config: { iceServers: [] } } : {};
}

function wrap(peer, conn) {
  const link = {
    onMessage: null, onClose: null,
    send: m => { if (conn.open) conn.send(m); },
    close: () => setTimeout(() => peer.destroy(), 300), // let a goodbye get out first
  };
  conn.on('data', m => link.onMessage?.(m));
  conn.on('close', () => link.onClose?.());
  conn.on('error', () => link.onClose?.());
  conn.on('iceStateChanged', s => { if (s === 'failed' || s === 'closed') link.onClose?.(); }); // connection lost
  addEventListener('pagehide', () => { link.send({ t: 'bye' }); peer.destroy(); }, { once: true }); // tab closed
  return link;
}

/** Open a room. `onCode` gets the code to share; `joined` resolves when a friend arrives. */
export function hostRoom(onCode) {
  let peer, stopped = false;
  const joined = (async () => {
    const Peer = await library();
    return new Promise((res, rej) => {
      const open = () => {
        if (stopped) return;
        const code = newCode();
        peer = new Peer(PREFIX + code, options());
        peer.on('open', () => onCode(code));
        peer.on('error', e => (e.type === 'unavailable-id' ? open() : rej(say(e))));
        let taken = false;
        peer.on('connection', conn => {
          if (taken) return conn.on('open', () => conn.close()); // room for two
          taken = true;
          conn.on('open', () => res(wrap(peer, conn)));
        });
      };
      open();
    });
  })();
  return { joined, cancel: () => { stopped = true; peer?.destroy(); } };
}

/** Join a friend's room by code. */
export function joinRoom(code) {
  let peer;
  const joined = (async () => {
    const Peer = await library();
    return new Promise((res, rej) => {
      peer = new Peer(options());
      peer.on('error', e => rej(say(e)));
      peer.on('open', () => {
        const conn = peer.connect(PREFIX + code, { reliable: true });
        conn.on('open', () => res(wrap(peer, conn)));
      });
      setTimeout(() => rej(new Error('No answer from that room. Some networks block direct connections.')), 20000);
    });
  })();
  return { joined, cancel: () => peer?.destroy() };
}
