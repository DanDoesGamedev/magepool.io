// Entry point. Convention: content lives in data/*.json, logic lives here (or in modules beside it).
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const tunables = await fetch('data/tunables.json').then(r => r.json());

function resize() {
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
}
addEventListener('resize', resize);
resize();

function frame() {
  ctx.fillStyle = tunables.background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = tunables.accent;
  ctx.font = `${32 * devicePixelRatio}px system-ui`;
  ctx.textAlign = 'center';
  ctx.fillText('New DDGD game', canvas.width / 2, canvas.height / 2);
  requestAnimationFrame(frame);
}
frame();
