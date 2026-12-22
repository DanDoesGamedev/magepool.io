// Every sound is made on the fly from rows in data/sounds.json: no audio files.
// A layer slides from `freq` to `to` over `dur` seconds, starting at `at`.
let ctx = null, master = null, noise = null, volume = 0;

export function setVolume(v) { volume = v; if (master) master.gain.value = v; }

/** Browsers only allow sound after a tap or key press. */
export function wake() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = volume;
    master.connect(ctx.createDynamicsCompressor()).connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
}

/** @param force 0–1, how hard; @param pitch multiplies every frequency */
export function play(layers, force = 1, pitch = 1) {
  if (!ctx || !volume || !layers || ctx.state !== 'running') return;
  for (const l of layers) {
    const t = ctx.currentTime + (l.at || 0), gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.max(0.0001, l.gain * force), t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + l.dur);
    gain.connect(master);
    const slide = p => { p.setValueAtTime(l.freq * pitch, t); p.exponentialRampToValueAtTime(l.to * pitch, t + l.dur); };
    let src;
    if (l.wave === 'noise') {
      src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 0.8; slide(f.frequency);
      src.connect(f).connect(gain);
    } else {
      src = ctx.createOscillator(); src.type = l.wave; slide(src.frequency);
      src.connect(gain);
    }
    src.start(t); src.stop(t + l.dur + 0.02);
  }
}
