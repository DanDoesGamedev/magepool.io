// Sparks and rings that decorate a shot. No effect on play.
const bits = [];

export const clear = () => { bits.length = 0; };
/** Throw `n` sparks out from a point. */
export function burst(x, y, n, colour, speed, life = 0.5) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = speed * (0.3 + 0.7 * Math.random());
    bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 1.5 + Math.random() * 2, colour, life, left: life });
  }
}
/** A ring that grows to `r` and fades. */
export function pulse(x, y, r, colour, life = 0.45) { bits.push({ x, y, grow: r, colour, life, left: life }); }

export function step(dt) {
  for (let i = bits.length - 1; i >= 0; i--) {
    const b = bits[i];
    b.left -= dt;
    if (b.left <= 0) { bits.splice(i, 1); continue; }
    if (b.grow) continue;
    b.x += b.vx * dt; b.y += b.vy * dt;
    b.vx *= 1 - 3 * dt; b.vy *= 1 - 3 * dt;
  }
}
export function draw(g) {
  for (const b of bits) {
    const k = b.left / b.life;
    g.globalAlpha = k;
    g.beginPath();
    g.arc(b.x, b.y, b.grow ? b.grow * (1 - k * k) : b.r, 0, Math.PI * 2);
    if (b.grow) { g.strokeStyle = b.colour; g.lineWidth = 4 * k; g.stroke(); } else { g.fillStyle = b.colour; g.fill(); }
  }
  g.globalAlpha = 1;
}
