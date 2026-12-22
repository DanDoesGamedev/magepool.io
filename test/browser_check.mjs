// Headless browser check (not run in CI): plays a turn vs the CPU at desktop and phone sizes.
// Needs Playwright. Run from the repo root:  node test/browser_check.mjs [outdir]
// Saves screenshots to outdir, prints the state it reached and any console errors.
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, extname, normalize } from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');

const OUT = process.argv[2] || 'shots';
await mkdir(OUT, { recursive: true });
const HUB = 'https://dandoesgamedev.github.io';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg' };

/** Serve the repo, with the hub's shared scripts at / like on the real site. */
export async function serve(port = 0) {
  const hub = {};
  for (const f of ['ddgd-menu.js', 'ddgd-version.js']) hub[f] = await fetch(`${HUB}/${f}`).then(r => (r.ok ? r.text() : ''), () => '');
  const srv = http.createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^\/+/, '') || 'index.html';
    try {
      const body = hub[path] ?? await readFile(join(process.cwd(), path));
      res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(r => srv.listen(port, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}/index.html`, close: () => srv.close() };
}

export async function open(browser, url, viewport, touch) {
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(url);
  await page.waitForFunction(() => window.__magepool);
  return { page, errors };
}
export const phase = (page, p, timeout = 30000) => page.waitForFunction(x => window.__magepool.phase === x, p, { timeout });

/** Slingshot along the table's long axis (horizontal on desktop, vertical in portrait). */
export async function aim(page) {
  const [w, h] = await page.evaluate(() => [innerWidth, innerHeight]);
  const [a, b] = w > h ? [[w * 0.55, h * 0.4], [w * 0.35, h * 0.4]] : [[w * 0.5, h * 0.5], [w * 0.5, h * 0.3]];
  await page.mouse.move(...a); await page.mouse.down();
  await page.mouse.move(...b, { steps: 8 }); await page.mouse.up();
}

async function run(browser, url, label, viewport, touch) {
  const { page, errors } = await open(browser, url, viewport, touch);
  const shot = n => page.screenshot({ path: `${OUT}/${label}-${n}.png` });
  await shot('1-title');
  await page.fill('#diff', '0');
  await page.click('#playCpu');
  await shot('1b-decks');
  await page.click('#deckGo');
  await phase(page, 'aim');
  await aim(page);
  await shot('2-aim');
  await page.getByRole('button', { name: 'Lock shot' }).click();
  await phase(page, 'pick');
  await shot('3-pick');
  await page.getByRole('button', { name: 'Pass (keep hand)' }).click();
  await phase(page, 'play');
  await page.waitForTimeout(900);
  await shot('4-play');
  await phase(page, 'result');
  await shot('5-result');
  await page.locator('#actions .btn.go').click();
  await phase(page, 'aim-shown');
  await page.locator('#actions .btn.go').click();
  await phase(page, 'pick');
  await page.locator('.card:enabled').first().click();
  await phase(page, 'target');
  const [w, h] = [viewport.width, viewport.height];
  await page.mouse.click(...(w > h ? [w * 0.66, h * 0.42] : [w * 0.5, h * 0.5]));
  await shot('6-react-target');
  const state = await page.evaluate(() => ({
    phase: window.__magepool.phase, prompt: document.getElementById('prompt').textContent,
    sideScroll: document.documentElement.scrollWidth - innerWidth,
    smallestTap: Math.min(...[...document.querySelectorAll('#panel button')].map(b => b.getBoundingClientRect().height)),
  }));
  console.log(label, state, 'errors:', errors.length ? errors : 'none');
}

if (process.argv[1].endsWith('browser_check.mjs')) {
  const srv = await serve(), browser = await chromium.launch();
  await Promise.all([
    run(browser, srv.url, 'desktop', { width: 1280, height: 720 }, false),
    run(browser, srv.url, 'phone', { width: 390, height: 844 }, true),
  ]);
  await browser.close(); srv.close();
}
