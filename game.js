// Mage Pool — browser client. Rules and physics live in src/ (pure, tested headless);
// this file is input, screens and drawing.
import { makeCtx, aimGuide, ballAt, triggerOf, FLAGS } from './src/sim.js';
import { newMatch, playTurn, canCast } from './src/rules.js';
import { newSeries, startFrame, endFrame, seriesWinner, canRemove, draft, cpuDraft } from './src/draft.js';
import { pickDeck, pickDraft } from './src/decks-ui.js';
import { lessonMatch, lessonPassed } from './src/tutorial.js';
import { Netplay } from './src/netplay.js';
import { hostRoom, joinRoom, cleanCode, CODE_LENGTH } from './src/peer-link.js';
import * as fx from './src/fx.js';
import * as sound from './src/sound.js';
import { readSettings, nameOf, after, store as storeSettings } from './src/settings.js';
import { load as recall, save as remember } from './src/store.js';
import { planShot, planReaction } from './src/cpu.js';

const load = f => fetch(`data/${f}.json`).then(r => r.json());
const FILES = ['tunables', 'spells', 'decks', 'tables', 'difficulties', 'surfaces', 'tutorial', 'sounds', 'settings'];
const data = Object.fromEntries(await Promise.all(FILES.map(async f => [f, await load(f)])));
const { tunables, spells, tables, difficulties } = data;
const tun = tunables;
const { table: T } = makeCtx(data, 'classic');
const SURFACE = Object.fromEntries(data.surfaces.map(s => [s.id, s]));
const SPELL = Object.fromEntries(spells.map(s => [s.id, s]));
const COL = { p: ['#f59e0b', '#c084fc'], cue: '#f4f1e8', felt: '#0d4632', feltEdge: '#0a3726', rail: '#3a2417', railEdge: '#24160d', pocket: '#020409', feltLit: '#13603f', pocketRim: '#5a3d26', sight: '#c9a877' };
const RAIL = 30;
const NO_AIM = new Set(['cue', 'none']); // spells with nothing to point at

const $ = id => document.getElementById(id);
const canvas = $('game'), g = canvas.getContext('2d');

// ---------------------------------------------------------------- state
const S = {
  mode: null,          // 'hotseat' | 'cpu' | 'watch' (CPU vs CPU attract mode)
  diff: null,          // difficulty row (cpu mode)
  match: null,
  series: null,        // best of 3: {frame, wins, decks, offer, order}, null for a single frame
  decks: null,         // [{name, deck}] for each mage
  phase: 'title',      // title | aim | think | cover | pick | target | play | result | over
  shot: null,          // {angle, power}
  casts: [null, null], // secret picks this turn, by player
  queue: [],           // players still to pick
  picker: null,        // who is picking now
  spell: null,         // spell id being targeted
  target: null,        // {x, y, angle, ballId}
  drag: null,          // pointer drag in world units
  lesson: 0,           // tutorial: which row of data/tutorial.json
  net: null,           // online: Netplay, whose `me` is this browser's player
  play: null,          // playback {result, next, t}
  lastResult: null,
};
const name = i => (S.mode === 'online' ? (i === S.net.me ? 'You' : 'Rival') : S.mode === 'tutorial' ? (i === 0 ? 'You' : 'Rival') : S.mode === 'cpu' ? (i === 0 ? 'You' : 'CPU') : S.mode === 'watch' ? `CPU ${i + 1}` : `P${i + 1}`);
const isCpu = i => S.mode === 'watch' || (S.mode === 'cpu' && i === 1);
const WATCH_DIFF = 'medium';
const WATCH_FIRST_DECKS = ['storm', 'ember'];
const WATCH_FIRST_SEED = 4; // first Watch after load replays a vetted opening where both CPUs cast (carousel capture)
let watchedOnce = false;
let gen = 0; // bumped on new match / back to title, so stale CPU replies and timers are dropped
const later = (ms, fn) => { const g0 = gen; setTimeout(() => gen === g0 && fn(), ms); };

// ---------------------------------------------------------------- settings and sound
const SET = readSettings(data.settings, undefined, matchMedia('(prefers-reduced-motion: reduce)').matches);
function applySettings() {
  sound.setVolume(SET.sound);
  document.documentElement.style.setProperty('--text', SET.text);
}
function change(row, value) {
  SET[row.id] = value;
  storeSettings(SET); applySettings();
  sfx('pick');
}
applySettings();
for (const type of ['pointerdown', 'keydown']) addEventListener(type, sound.wake, { capture: true });
const sfx = (id, force, pitch) => sound.play(data.sounds[id], force, pitch);
document.addEventListener('click', e => { if (e.target.closest('button')) sfx('pick'); });

/** Everything heard between two moments of a shot. `slow` lowers the pitch while time is slowed. */
function hearShot(r, from, to, slow) {
  const now = e => e.t >= from && e.t < to;
  if (from === 0) sfx('strike', 0.3 + 0.7 * S.shot.power);
  for (const k of r.knocks) if (now(k) && k.v > tun.sound_min_speed) sfx(k.type, Math.min(1, k.v / tun.sound_full_speed) ** 0.7, slow);
  for (const e of r.events) {
    if (!now(e)) continue;
    if (e.type === 'cast') sfx(SPELL[e.spell].sound);
    else if (e.type === 'fizzle') sfx('fizzle');
    else if (e.type === 'pot') { sfx('pot'); sfx(e.ballId === 0 ? 'scratch' : 'score'); }
  }
}

/** Sparks and rings for the same moments. */
function seeShot(r, from, to) {
  const now = e => e.t >= from && e.t < to;
  for (const k of r.knocks) if (now(k) && k.v > tun.spark_min_speed) fx.burst(k.x, k.y, Math.min(10, Math.round(k.v / 200)), '#ffffff', k.v * 0.25, 0.3);
  for (const e of r.events) {
    if (!now(e)) continue;
    if (e.type === 'pot') { const c = e.owner < 0 ? COL.cue : COL.p[e.owner]; fx.burst(e.x, e.y, 16, c, 220); fx.pulse(e.x, e.y, 60, c); }
    else if (e.type === 'cast' && SPELL[e.spell].target !== 'none') { const c = SPELL[e.spell].colour; fx.burst(e.x, e.y, 18, c, 260, 0.6); fx.pulse(e.x, e.y, 55, c); }
    else if (e.type === 'melt') fx.burst(e.x, e.y, 20, SPELL.ice_wall.colour, 200, 0.6);
  }
}

// ---------------------------------------------------------------- CPU (worker, sync fallback)
let worker = null;
try { worker = new Worker(new URL('./src/cpu-worker.js', import.meta.url), { type: 'module' }); } catch { worker = null; }
function cpu(kind) {
  const g0 = gen;
  const started = performance.now();
  const msg = { kind, data, match: S.match, diff: S.diff };
  const work = worker
    ? new Promise(res => { worker.onmessage = e => res(e.data); worker.postMessage(msg); })
    : new Promise(res => setTimeout(() => res(kind === 'shot' ? planShot(data, S.match, S.diff) : planReaction(data, S.match, S.diff)), 30));
  return work.then(out => new Promise(res => setTimeout(() => gen === g0 && res(out), Math.max(0, S.diff.think_ms - (performance.now() - started)))));
}

// ---------------------------------------------------------------- turn flow
const randomDeck = () => { const d = data.decks[Math.floor(Math.random() * data.decks.length)]; return { name: d.name, deck: d.id }; };

/** Deck choices, then the match. Back returns to the title. */
async function chooseDecks(mode) {
  const ask = (who, i, go) => pickDeck({ data, who, colour: COL.p[i], slot: `${mode}${i}`, go, when });
  show('title', false);
  const first = await ask(mode === 'cpu' ? 'You' : 'P1', 0, mode === 'cpu' ? 'Start duel' : 'Next: P2');
  const second = first && (mode === 'cpu' ? randomDeck() : await ask('P2', 1, 'Start match'));
  if (!first || !second) return show('title', true);
  startMatch(mode, [first, second]);
}

function startMatch(mode, decks) {
  gen++;
  S.mode = mode;
  S.decks = decks;
  S.diff = mode === 'cpu' ? difficulties[+$('diff').value] : mode === 'watch' ? difficulties.find(d => d.id === WATCH_DIFF) : null;
  const fixed = mode === 'watch' && !watchedOnce;
  if (mode === 'watch') watchedOnce = true;
  const setup = { decks: decks.map(d => d.deck), seed: fixed ? WATCH_FIRST_SEED : (Date.now() % 2147483647) | 0 };
  S.series = mode !== 'watch' && $('title').querySelector('[name=format]:checked').value === 'series' ? newSeries(data, setup) : null;
  openTable(S.series ? startFrame(data, S.series) : newMatch(data, setup));
}

function openTable(match) {
  S.match = match;
  show('title', false); show('over', false);
  $('hud').classList.remove('hidden'); $('panel').classList.remove('hidden');
  beginTurn();
}

// ---------------------------------------------------------------- tutorial
function startLesson(i) {
  gen++;
  S.mode = 'tutorial'; S.lesson = i; S.series = null; S.decks = null;
  openTable(lessonMatch(data, data.tutorial[i]));
}
function endLesson(result) {
  const l = data.tutorial[S.lesson], last = S.lesson === data.tutorial.length - 1;
  S.phase = 'result';
  if (!lessonPassed(l, result)) {
    return ui(`Not this time. ${l.retry}`, [btn('Try again', () => startLesson(S.lesson), 'go'), btn('Skip lesson', nextLesson, 'quiet')]);
  }
  if (!last) return ui('<b>Done.</b>', [btn('Next lesson', nextLesson, 'go')]);
  remember('tutorial_done', true);
  ui('<b>Done.</b> That\'s everything. First to pot 4 wins.', [btn('Duel the CPU', () => { toTitle(); chooseDecks('cpu'); }, 'go'), btn('Title', toTitle, 'quiet')]);
}
function nextLesson() {
  if (S.lesson < data.tutorial.length - 1) return startLesson(S.lesson + 1);
  remember('tutorial_done', true);
  toTitle();
}

function beginTurn() {
  S.shot = null; S.casts = [null, null]; S.spell = null; S.target = null; S.play = null;
  if (S.mode === 'tutorial') {
    const { foe } = data.tutorial[S.lesson];
    if (foe) { S.shot = { ...foe.shot }; S.casts[1] = foe.cast; S.queue = []; return pick(0); }
  }
  const s = S.match.shooter;
  if (S.mode === 'online' && s !== S.net.me) return pick(S.net.me); // both choose at the same time
  if (isCpu(s)) {
    S.phase = 'think';
    ui(`<b>${name(s)}</b> is lining up a shot…`);
    cpu('shot').then(plan => {
      if (S.phase !== 'think') return;
      S.shot = plan.shot; S.casts[s] = plan.cast;
      S.queue = [1 - s];
      S.phase = 'aim-shown';
      if (isCpu(1 - s)) { ui(`<b>${name(s)}</b> has aimed and picked a spell in secret.`); later(900, nextPick); }
      else ui(`<b>CPU</b> has aimed and picked a spell, both in secret.`, [btn('Pick your spell', nextPick, 'go')]);
    });
    return;
  }
  const aim = () => { S.phase = 'aim'; aimUi(); };
  // Your aim is secret, so the other mage looks away before you line up.
  if (S.mode === 'hotseat') cover(s, `${name(1 - s)}, look away. ${name(s)} aims and picks a spell in secret.`, aim);
  else aim();
}

function aimUi() {
  const s = S.match.shooter;
  const pw = S.shot ? ` · power <b>${Math.round(S.shot.power * 100)}%</b>` : '';
  const how = S.mode === 'tutorial' ? '' : ' Drag back from anywhere, like a slingshot. Tap to point.';
  ui(`<b>${name(s)}</b> shoot.${how}${pw}`,
    [btn('Lock shot', lockShot, 'go', !S.shot)]);
}

function lockShot() {
  if (!S.shot) return;
  const s = S.match.shooter;
  if (S.mode === 'tutorial') { S.queue = []; return S.match.players[0].hand.length ? pick(0) : resolve(); }
  S.queue = [1 - s];
  pick(s); // still the shooter's screen: no handover until both choices are made
}

function nextPick() {
  if (!S.queue.length) return resolve();
  const i = S.queue.shift();
  if (isCpu(i)) {
    S.phase = 'think';
    ui(`<b>${name(i)}</b> is picking a spell…`);
    cpu('react').then(c => { if (S.phase !== 'think') return; S.casts[i] = c; nextPick(); });
    return;
  }
  if (S.mode === 'hotseat') cover(i, `${name(1 - i)}, look away. ${name(i)} picks a spell in secret, without seeing the aim.`, () => pick(i));
  else pick(i);
}

function cover(i, text, then) {
  S.phase = 'cover';
  $('cover').style.setProperty('--c', COL.p[i]);
  $('coverWho').textContent = name(i);
  $('coverText').textContent = text;
  $('coverGo').textContent = `I'm ${name(i)}`;
  $('coverGo').onclick = () => { show('cover', false); then(); };
  show('cover', true);
  $('coverGo').focus();
}

function pick(i) {
  S.phase = 'pick'; S.picker = i; S.spell = null; S.target = null;
  const role = i === S.match.shooter ? 'Your shot is locked.' : `${name(S.match.shooter)}'s aim is hidden.`;
  ui(`<b>${name(i)}</b>, pick a spell. ${role}`, [btn('Pass (keep hand)', () => commit(null), 'quiet')], S.match.players[i].hand);
}

function chooseSpell(id) {
  S.phase = 'target'; S.spell = id;
  S.target = NO_AIM.has(SPELL[id].target) ? { x: 0, y: 0, angle: 0, ballId: 0 } : null; // enchantments need no aiming
  targetUi();
}

function targetUi() {
  const sp = SPELL[S.spell];
  const how = NO_AIM.has(sp.target) ? '' : sp.target === 'ball' ? 'Tap a ball.' : (sp.effect === 'spawn_wall' || sp.params.mode === 'directional' ? 'Tap a spot, drag to turn it.' : 'Tap a spot.');
  ui(`<b>${sp.name}</b> (${when(sp)}): ${sp.text} ${how}`,
    [btn('Back', () => pick(S.picker), 'quiet'), btn('Cast', () => commit({ spell: S.spell, ...S.target }), 'go', !S.target)],
    S.match.players[S.picker].hand, S.spell);
}

function commit(cast) {
  S.casts[S.picker] = cast;
  S.spell = null; S.target = null;
  if (S.mode === 'online') return lockOnline(cast);
  nextPick();
}

function resolve({ match, result } = playTurn(data, S.match, S.shot, S.casts, { record: true })) {
  S.play = { result, next: match, t: 0, revealed: false };
  S.phase = 'play';
  fx.clear();
  ui('', [btn('Skip', () => { S.play.t = result.duration; S.play.skipped = true; }, 'quiet')]);
}

function finishPlay() {
  const { result, next } = S.play;
  S.match = next;
  S.lastResult = result;
  if (S.mode === 'tutorial') return endLesson(result);
  const bits = [];
  const fizzled = by => result.events.some(e => e.type === 'fizzle' && e.by === by);
  const countered = by => result.events.some(e => e.type === 'countered' && e.by === by);
  result.casts.forEach(c => c && bits.push(`${name(c.by)} cast <b>${SPELL[c.spell].name}</b>${countered(c.by) ? ' (countered)' : fizzled(c.by) ? ' (fizzled)' : ''}`));
  [0, 1].forEach(i => result.gained[i] && bits.push(`${name(i)} +${result.gained[i]}`));
  if (result.scratch) bits.push('cue ball potted, back to the spot');
  if (!bits.length) bits.push('No spells, nothing potted');
  if (next.winner !== null) return gameOver();
  S.phase = 'result';
  if (S.mode === 'watch') { ui(bits.join(' · ')); later(1400, beginTurn); return; }
  ui(bits.join(' · '), [btn(`${name(next.shooter)} to shoot`, beginTurn, 'go')]);
}

// ---------------------------------------------------------------- online turns
/** Swap locked picks with the other browser, then play the shot. The host's result is final. */
async function lockOnline(cast) {
  const g0 = gen, { net } = S, { me } = net, { turn, shooter } = S.match;
  S.phase = 'wait';
  ui('Locked in. Waiting for your rival…');
  await online(async () => {
    const theirs = await net.exchange(turn, { shot: shooter === me ? S.shot : null, cast });
    if (gen !== g0) return;
    if (shooter !== me) S.shot = theirs.shot;
    if (!S.shot) throw new Error('Your rival sent no shot.');
    S.casts[me] = cast; S.casts[1 - me] = theirs.cast;
    const played = playTurn(data, S.match, S.shot, S.casts, { record: true });
    if (net.isHost) net.sendState(turn, played.match);
    else played.match = await net.state(turn);
    if (gen === g0) resolve(played);
  });
}

/** Start a game with the other browser: the first one, or a rematch once both ask for it. */
async function startOnline(ready) {
  await online(async () => {
    const g0 = gen, { seed, decks } = await ready;
    if (gen !== g0) return;
    gen++;
    S.mode = 'online'; S.series = null; S.decks = decks.map(deck => ({ deck }));
    show('online', false);
    openTable(newMatch(data, { seed, decks }));
  });
}

/** Run a step that needs the other browser; if it fails, end the match and say why. */
async function online(step) {
  const { net } = S;
  try { await step(); } catch (e) { if (S.net === net) { net.leave(e.message); endOnline(e.message); } }
}
function endOnline(why) {
  S.net = null;
  toTitle();
  openOnline(why, true);
}

let room = null, onlineDeck = null;
function say(text, bad = false) { $('netSay').textContent = text; $('netSay').classList.toggle('bad', bad); }
function openOnline(text = '', bad = false) {
  show('title', false); show('online', true);
  $('netStart').classList.remove('hidden'); $('netRoom').classList.add('hidden');
  say(text, bad);
}
function closeRoom() { room?.cancel(); room = null; }

async function chooseOnline() {
  show('title', false);
  const d = await pickDeck({ data, who: 'You', colour: COL.p[0], slot: 'online', go: 'Next: room', when });
  if (!d) return show('title', true);
  onlineDeck = d.deck;
  openOnline();
}

/** Wait for the other browser on `r`, swap decks and start. */
async function meet(r, isHost) {
  room = r;
  try {
    const link = await r.joined;
    if (room !== r) return link.close();
    say('Connected. Setting up the table…');
    const net = S.net = new Netplay(link, isHost);
    net.onDrop = why => { if (S.net === net) { room = null; endOnline(why); } };
    startOnline(net.handshake(data, onlineDeck));
  } catch (e) { if (room === r) { closeRoom(); openOnline(e.message, true); } }
}

$('playOnline').onclick = chooseOnline;
$('netBack').onclick = () => { closeRoom(); S.net?.leave(); S.net = null; show('online', false); show('title', true); };
$('netHost').onclick = () => {
  if (!onlineDeck) onlineDeck = data.decks[0].id;
  say('Opening a room…');
  $('netStart').classList.add('hidden');
  meet(hostRoom(code => {
    $('netShow').textContent = code;
    $('netRoom').classList.remove('hidden');
    say('Waiting for your friend. They join with this code or your link.');
    $('netCopy').onclick = async () => {
      const u = new URL(location.href); u.searchParams.set('room', code); u.hash = '';
      try { await navigator.clipboard.writeText(u.href); $('netCopy').textContent = 'Link copied'; } catch { $('netCopy').textContent = 'Copying is blocked: share the code'; }
      setTimeout(() => { $('netCopy').textContent = 'Copy invite link'; }, 2500);
    };
  }), true);
};
$('netJoin').onsubmit = e => {
  e.preventDefault();
  const code = cleanCode($('netCode').value);
  if (code.length !== CODE_LENGTH) return say(`Room codes are ${CODE_LENGTH} letters.`, true);
  say('Joining…');
  $('netStart').classList.add('hidden');
  meet(joinRoom(code), false);
};

function gameOver() {
  S.phase = 'over';
  const w = S.match.winner;
  if (S.series) S.series = endFrame(data, S.series, w);
  const more = S.series && seriesWinner(data, S.series) === null;
  const s = name(w) === 'You' ? '' : 's';
  $('overVerb').textContent = !S.series ? `win${s}` : more ? `take${s} frame ${S.series.frame - 1}` : `win${s} the match`;
  $('nextFrame').classList.toggle('hidden', !more);
  $('rematch').classList.toggle('hidden', !!more);
  $('over').style.setProperty('--c', COL.p[w]);
  $('overWho').textContent = name(w);
  const frames = S.series ? ` Frames: ${S.series.wins[0]}–${S.series.wins[1]}.` : '';
  $('overText').textContent = `${S.match.players[0].potted}–${S.match.players[1].potted} after ${S.match.turn - 1} shot${S.match.turn === 2 ? '' : 's'}.${frames}`;
  sfx(name(w) === 'CPU' || name(w) === 'Rival' ? 'lose' : 'win');
  show('over', true);
  $(more ? 'nextFrame' : 'rematch').focus();
}

/** Between frames: the loser changes their deck first, from one shared offer. Then the next frame. */
async function draftRound() {
  const g0 = gen;
  show('over', false);
  S.phase = 'draft';
  for (const [turn, i] of S.series.order.entries()) {
    const choice = isCpu(i) ? cpuDraft(data, S.series, i) : await pickDraft({
      data, when, who: name(i), colour: COL.p[i], offer: S.series.offer, deck: S.series.decks[i], removable: canRemove(data, S.series, i),
      text: turn === 0 ? 'You lost the frame, so you choose first.' : S.series.offer.length < tun.draft_offer ? `${name(1 - i)} chose first and took a spell.` : `${name(1 - i)} chose first.`,
    });
    if (gen !== g0) return;
    S.series = draft(data, S.series, i, choice);
  }
  openTable(startFrame(data, S.series));
}

// ---------------------------------------------------------------- DOM helpers
function show(id, on) { $(id).classList.toggle('show', on); }
/** When a spell goes off, in words. */
function when(sp) {
  const { on, delay } = triggerOf(tun, sp);
  if (on === 'strike') return 'on the strike';
  if (on === 'contact') return delay ? `${delay}s after first hit` : 'on first hit';
  return `${delay}s after strike`;
}
function btn(label, fn, kind = '', disabled = false) { return { label, fn, kind, disabled }; }
function ui(prompt, actions = [], hand = null, selected = null) {
  if (S.mode === 'watch') actions = [...actions, btn('Stop watching', toTitle, 'quiet')];
  const lesson = S.mode === 'tutorial' && S.phase !== 'result' && S.phase !== 'play' ? data.tutorial[S.lesson] : null;
  $('coach').classList.toggle('hidden', !lesson);
  if (lesson) $('coach').innerHTML = `<b>${lesson.title}</b> ${lesson.text}`;
  $('prompt').innerHTML = prompt;
  const handEl = $('hand');
  handEl.replaceChildren(...(hand || []).map(id => {
    const sp = SPELL[id], el = document.createElement('button');
    el.className = 'card'; el.style.setProperty('--c', sp.colour);
    el.setAttribute('aria-pressed', String(id === selected));
    el.innerHTML = `<span class="g">${sp.glyph}</span><span class="n">${sp.name}</span><span class="w">${when(sp)}</span><span class="t">${sp.text}</span>`;
    el.disabled = !canCast(sp, S.picker === S.match.shooter);
    if (el.disabled) el.querySelector('.w').textContent = 'only on your shot';
    el.onclick = () => chooseSpell(id);
    return el;
  }));
  $('actions').replaceChildren(...actions.map(a => {
    const el = document.createElement('button');
    el.className = `btn ${a.kind}`; el.textContent = a.label; el.disabled = a.disabled; el.onclick = a.fn;
    return el;
  }));
  hud();
}

const HAT = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1 L15 14 H5 Z M2 15 H18 V17 H2 Z" fill="currentColor"/></svg>';
function hud() {
  if (!S.match) return;
  [0, 1].forEach(i => {
    const p = S.match.players[i];
    const pips = Array.from({ length: tun.balls_to_win }, (_, k) => `<span class="pip ${k < p.potted ? 'on' : ''}"></span>`).join('');
    const el = $(`chip${i}`);
    el.classList.toggle('turn', S.match.shooter === i && S.phase !== 'play');
    el.innerHTML = i === 0 ? `${HAT}<span class="name">${name(i)}</span><span class="pips">${pips}</span>`
      : `<span class="pips">${pips}</span><span class="name">${name(i)}</span>${HAT}`;
  });
  const frame = S.series ? `Frame ${S.series.frame} (${S.series.wins.join('–')}) · ` : '';
  $('status').textContent = frame + (S.mode === 'cpu' ? `${S.diff.name} · ${S.decks[1].name}` : S.mode === 'tutorial' ? `Lesson ${S.lesson + 1} of ${data.tutorial.length}` : S.mode === 'online' ? `Online · shot ${S.match.turn}` : S.mode === 'watch' ? `Watching · ${S.diff.name}` : `Shot ${S.match.turn}`);
}

// ---------------------------------------------------------------- view transform
// Landscape screens show the table as is; portrait screens turn it 90° so it fills the phone.
let view = new DOMMatrix(), inv = new DOMMatrix(), dpr = 1, eased = null;
function layout(dt) {
  dpr = devicePixelRatio || 1;
  canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr;
  const top = S.phase === 'title' ? 0 : 56;
  const bottom = $('panel').classList.contains('hidden') ? 0 : $('panel').getBoundingClientRect().height;
  const aw = innerWidth - 16, ah = innerHeight - top - bottom - 8;
  const portrait = ah > aw;
  const ow = T.width + RAIL * 2, oh = T.height + RAIL * 2;
  const s = portrait ? Math.min(aw / oh, ah / ow) : Math.min(aw / ow, ah / oh);
  // The panel changes height between steps, so glide to the new size instead of jumping.
  const y = top + 4 + ah / 2, key = `${innerWidth} ${innerHeight} ${portrait} ${S.phase === 'title'}`;
  if (!eased || eased.key !== key || SET.effects === 'calm') eased = { key, y, s };
  const k = 1 - Math.exp(-tun.view_ease * dt);
  eased.y += (y - eased.y) * k; eased.s += (s - eased.s) * k;
  view = new DOMMatrix().translate(innerWidth / 2, eased.y).rotate(portrait ? 90 : 0).scale(eased.s).translate(-T.width / 2, -T.height / 2);
  inv = view.inverse();
}
const toWorld = e => { const p = inv.transformPoint(new DOMPoint(e.clientX, e.clientY)); return { x: p.x, y: p.y }; };

// ---------------------------------------------------------------- input
canvas.addEventListener('pointerdown', e => {
  const w = toWorld(e);
  if (S.phase === 'aim') { S.drag = { start: w, moved: false }; canvas.setPointerCapture(e.pointerId); }
  else if (S.phase === 'target') {
    const sp = SPELL[S.spell];
    if (NO_AIM.has(sp.target)) return;
    if (sp.target === 'ball') {
      const id = ballAt(S.match.balls, w.x, w.y, tun.target_snap);
      if (id !== null) { const b = S.match.balls[id]; S.target = { ballId: id, x: b.x, y: b.y, angle: 0 }; targetUi(); }
    } else {
      // Default along the shot, or along the cue-to-tap line for the mage who can't see it.
      const cue = S.match.balls[0];
      const dir = S.picker === S.match.shooter ? S.shot.angle : Math.atan2(w.y - cue.y, w.x - cue.x);
      const def = sp.effect === 'spawn_wall' ? dir + Math.PI / 2 : dir;
      S.target = { x: clamp(w.x, 0, T.width), y: clamp(w.y, 0, T.height), angle: def, ballId: null };
      S.drag = { start: w, moved: false }; canvas.setPointerCapture(e.pointerId);
      targetUi();
    }
  }
});
canvas.addEventListener('pointermove', e => {
  if (!S.drag) return;
  const w = toWorld(e), dx = S.drag.start.x - w.x, dy = S.drag.start.y - w.y, d = Math.hypot(dx, dy);
  if (d > 10) S.drag.moved = true;
  if (!S.drag.moved) return;
  if (S.phase === 'aim') { S.shot = { angle: Math.atan2(dy, dx), power: clamp(d / tun.aim_pull_full, 0.02, 1) }; aimUi(); }
  else if (S.phase === 'target' && S.target) S.target.angle = Math.atan2(-dy, -dx);
});
canvas.addEventListener('pointerup', e => {
  if (!S.drag) return;
  if (S.phase === 'aim' && !S.drag.moved) {
    const w = toWorld(e), cue = S.match.balls[0];
    S.shot = { angle: Math.atan2(w.y - cue.y, w.x - cue.x), power: S.shot ? S.shot.power : 0.5 };
    aimUi();
  }
  S.drag = null;
});
addEventListener('keydown', e => {
  if (S.phase !== 'aim') return;
  const sh = S.shot || { angle: 0, power: 0.5 };
  const step = e.shiftKey ? 0.002 : 0.01;
  const k = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, 0.02], ArrowDown: [0, -0.02] }[e.key];
  if (k) { S.shot = { angle: sh.angle + k[0], power: clamp(sh.power + k[1], 0.02, 1) }; aimUi(); e.preventDefault(); }
  if (e.key === 'Enter' && S.shot) lockShot();
});

// ---------------------------------------------------------------- drawing
function draw(now) {
  const dt = Math.min(0.05, (now - (draw.last || now)) / 1000); draw.last = now;
  layout(dt);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = tun.background; g.fillRect(0, 0, canvas.width, canvas.height);
  g.setTransform(new DOMMatrix().scale(dpr).multiply(view));

  drawTable();
  let balls = S.match ? S.match.balls.map(b => [b.x, b.y, b.r, b.potted ? FLAGS.POTTED : 0]) : titleBalls();
  let trails = null, strike = null;
  let walls = [], rifts = [], zones = S.match ? S.match.zones : [];

  if (S.phase === 'play') {
    const P = S.play, r = P.result;
    const from = P.t, k = playSpeed(r, P.t);
    P.t += dt * k * SET.speed;
    if (!P.skipped) hearShot(r, from, P.t, 0.6 + 0.4 * k);
    const at = Math.min(r.frames.length - 1, Math.floor(P.t * tun.sim_hz / tun.record_every));
    const f = r.frames[at];
    if (SET.effects === 'full') {
      if (!P.skipped) seeShot(r, from, P.t);
      trails = r.frames.slice(Math.max(0, at - tun.trail_frames), at);
      fx.step(dt * k);
    }
    if (P.t < 0.12) strike = P.t / 0.12;
    balls = f.b; walls = f.w; zones = f.z; rifts = f.p;
    if (P.t >= r.duration) { P.t = r.duration; finishPlay(); }
  }

  zones.forEach(drawZone);
  for (const [x, y, r] of rifts) { g.fillStyle = COL.pocket; circle(x, y, r); g.fill(); ring(x, y, r + 2, SPELL.rift.colour, 4); }
  for (const w of walls) {
    g.strokeStyle = SPELL[w[4]].colour; g.lineCap = 'round';
    g.lineWidth = tun.wall_thickness + 6; g.globalAlpha = 0.25; line(w[0], w[1], w[2], w[3]);
    g.lineWidth = tun.wall_thickness; g.globalAlpha = 1; line(w[0], w[1], w[2], w[3]);
  }
  if (S.match && showAim()) drawAim();
  if (strike !== null) drawStick(S.match.balls[0], S.shot.angle, (20 + S.shot.power * 120) * (1 - strike));
  if (trails) drawTrails(trails, balls);
  balls.forEach(b => drawShadow(b));
  balls.forEach((b, i) => drawBall(i, b));
  if (S.phase === 'play') fx.draw(g);
  if (S.phase === 'play') drawReveal(S.play.result, S.play.t);
  if (S.phase === 'target' && S.target) drawTarget(SPELL[S.spell], S.target);

  requestAnimationFrame(draw);
}
/** Time runs slow around each spell, then ramps back up. */
function playSpeed(r, t) {
  let k = 1;
  for (const e of r.events) {
    if (e.type !== 'cast' || t < e.t - tun.slowmo_lead) continue;
    k = Math.min(k, clamp((t - e.t - tun.slowmo_hold) / tun.slowmo_ramp, 0, 1));
  }
  return tun.slowmo_scale + (1 - tun.slowmo_scale) * k;
}
/** The aim is secret: only the shooter sees it, or everyone when just watching. */
function showAim() {
  if (!S.shot || !['aim', 'aim-shown', 'pick', 'target', 'think'].includes(S.phase)) return false;
  if (S.mode === 'watch' || S.phase === 'aim') return true;
  return (S.phase === 'pick' || S.phase === 'target') && S.picker === S.match.shooter;
}

const shade = (x0, y0, r0, x1, y1, r1, stops) => { const f = g.createRadialGradient(x0, y0, r0, x1, y1, r1); stops.forEach(([at, c]) => f.addColorStop(at, c)); return f; };
const FELT = shade(T.width / 2, T.height / 2, 60, T.width / 2, T.height / 2, T.width * 0.6, [[0, COL.feltLit], [1, COL.felt]]);

function drawTable() {
  roundRect(-RAIL, -RAIL, T.width + RAIL * 2, T.height + RAIL * 2, 18); g.fillStyle = COL.rail; g.fill();
  g.lineWidth = 3; g.strokeStyle = COL.railEdge; g.stroke();
  // sights: three between each pair of pockets along the long rails, three on the short ones
  g.fillStyle = COL.sight;
  for (const f of [1, 2, 3, 5, 6, 7]) for (const y of [-RAIL / 2, T.height + RAIL / 2]) { circle(T.width * f / 8, y, 3); g.fill(); }
  for (const f of [1, 2, 3]) for (const x of [-RAIL / 2, T.width + RAIL / 2]) { circle(x, T.height * f / 4, 3); g.fill(); }
  g.fillStyle = FELT; g.fillRect(0, 0, T.width, T.height);
  g.strokeStyle = COL.feltEdge; g.lineWidth = 8; g.strokeRect(4, 4, T.width - 8, T.height - 8); // cushions
  g.strokeStyle = '#ffffff14'; g.lineWidth = 2; line(T.head_spot[0], 8, T.head_spot[0], T.height - 8);
  for (const p of T.pockets) { g.fillStyle = COL.pocket; circle(p.x, p.y, p.r); g.fill(); ring(p.x, p.y, p.r, COL.pocketRim, 3); }
}

/** A patch of slick or sticky table. Fainter on its last turn; the dots count the turns left. */
function drawZone(z) {
  const col = SURFACE[z.kind].colour, last = z.turns === 1;
  g.save(); g.beginPath(); g.rect(0, 0, T.width, T.height); g.clip();
  g.fillStyle = col; g.globalAlpha = last ? 0.1 : 0.2; circle(z.x, z.y, z.r); g.fill();
  g.globalAlpha = last ? 0.35 : 0.7; g.setLineDash(z.kind === 'sticky' ? [3, 7] : []); ring(z.x, z.y, z.r, col, 2); g.setLineDash([]);
  g.fillStyle = col;
  for (let i = 0; i < z.turns; i++) { circle(z.x + (i - (z.turns - 1) / 2) * 10, z.y, 2.5); g.fill(); }
  g.restore();
}

function drawShadow([x, y, r, fl]) {
  if (fl & FLAGS.POTTED) return;
  const up = fl & FLAGS.LIFTED ? 9 : 3;
  g.fillStyle = '#0005'; circle(x + up, y + up, r); g.fill();
}

/** Fading streaks behind fast balls, read back from the recording. */
function drawTrails(frames, balls) {
  balls.forEach(([, , r, fl], i) => {
    if (fl & FLAGS.POTTED || !frames.length) return;
    const step = tun.record_every / tun.sim_hz;
    g.fillStyle = ballColour(i);
    frames.forEach((f, n) => {
      const [x, y] = f.b[i], [px, py] = (frames[n - 1] || f).b[i];
      if (Math.hypot(x - px, y - py) / step < tun.trail_min_speed) return;
      g.globalAlpha = 0.16 * (n / frames.length); circle(x, y, r * (0.4 + 0.5 * n / frames.length)); g.fill();
    });
  });
  g.globalAlpha = 1;
}

const ownerOf = i => (S.match ? S.match.balls[i].owner : i === 0 ? -1 : T.balls[i - 1].owner);
const ballColour = i => (ownerOf(i) < 0 ? COL.cue : COL.p[ownerOf(i)]);

function drawBall(i, [x, y, r, fl]) {
  if (fl & FLAGS.POTTED) return;
  const lifted = fl & FLAGS.LIFTED;
  const lx = lifted ? x - 4 : x, ly = lifted ? y - 6 : y;
  g.fillStyle = ballColour(i); circle(lx, ly, r); g.fill();
  // P2's balls are striped, so the two sides differ by more than colour.
  if (ownerOf(i) === 1) { g.save(); g.clip(); g.fillStyle = COL.cue; g.fillRect(lx - r, ly - r * 0.36, r * 2, r * 0.72); g.restore(); }
  g.fillStyle = shade(lx - r * 0.35, ly - r * 0.4, r * 0.1, lx, ly, r, [[0, '#ffffffb0'], [0.3, '#ffffff20'], [0.65, '#00000000'], [1, '#00000070']]);
  circle(lx, ly, r); g.fill();
  if (fl & FLAGS.FROZEN) ring(lx, ly, r + 4, SPELL.anchor.colour, 3);
  if (fl & FLAGS.SHRUNK) ring(lx, ly, r + 4, SPELL.shrink.colour, 2);
  if (fl & FLAGS.HEAVY) ring(lx, ly, r + 3, SPELL.heavy_cue.colour, 4);
  if (fl & FLAGS.GHOST) ring(lx, ly, r + 5, SPELL.phase.colour, 2);
  if (fl & FLAGS.SEEK) ring(lx, ly, r + 4, SPELL.seeker.colour, 2);
  if (lifted) ring(lx, ly, r + 5, SPELL.levitate.colour, 2);
}

function drawAim() {
  const cue = S.match.balls[0], { angle, power } = S.shot;
  const sc = S.match.shooter;
  const phased = S.phase === 'target' && SPELL[S.spell].effect === 'phase';
  const guide = aimGuide(T, S.match.balls, angle, tun.aim_guide_length, phased ? 1 - sc : null);
  const col = COL.p[sc];
  g.setLineDash([8, 8]); g.strokeStyle = col; g.lineWidth = 2; g.globalAlpha = 0.8;
  line(cue.x, cue.y, guide.x, guide.y); g.setLineDash([]);
  ring(guide.x, guide.y, T.ball_radius, col, 1.5); g.globalAlpha = 1;
  // the cue stick, pulled back by power
  drawStick(cue, angle, 20 + power * 120);
}

function drawStick(cue, angle, back) {
  const ux = Math.cos(angle), uy = Math.sin(angle), from = back + T.ball_radius, at = d => [cue.x - ux * d, cue.y - uy * d];
  g.save(); roundRect(-RAIL, -RAIL, T.width + RAIL * 2, T.height + RAIL * 2, 18); g.clip(); // keep the stick on the table
  g.lineCap = 'butt';
  for (const [a, b, w, c] of [[0, 5, 6, '#5fa8d3'], [5, 14, 6.5, '#f4f1e8'], [14, 150, 7, '#d6b98c'], [150, 240, 9, '#5b2f1a']]) {
    g.strokeStyle = c; g.lineWidth = w; line(...at(from + a), ...at(from + b));
  }
  g.restore();
}

function drawTarget(sp, t) {
  g.strokeStyle = sp.colour; g.fillStyle = sp.colour; g.lineWidth = 3;
  if (sp.target === 'none') return;
  if (sp.target === 'cue') { const c = S.match.balls[0]; ring(c.x, c.y, T.ball_radius + 7, sp.colour, 3); return; }
  if (sp.target === 'ball') { ring(t.x, t.y, T.ball_radius + 8, sp.colour, 3); return; }
  if (sp.effect === 'spawn_wall') {
    const h = sp.params.length / 2, ca = Math.cos(t.angle), sa = Math.sin(t.angle);
    g.globalAlpha = 0.7; g.lineWidth = tun.wall_thickness; g.lineCap = 'round';
    line(t.x - ca * h, t.y - sa * h, t.x + ca * h, t.y + sa * h); g.globalAlpha = 1; return;
  }
  const reach = sp.params.radius || sp.surface.radius;
  g.globalAlpha = 0.15; circle(t.x, t.y, reach); g.fill(); g.globalAlpha = 1;
  ring(t.x, t.y, reach, sp.colour, 2);
  if (sp.params.mode === 'directional') arrow(t.x, t.y, t.angle, 90);
}

function drawReveal(r, t) {
  const placed = []; // labels already drawn, so the next one keeps clear
  for (const e of r.events) {
    const since = t - e.t;
    if ((e.type !== 'cast' && e.type !== 'fizzle') || since < 0 || since > 1.6) continue;
    g.globalAlpha = since < 1.2 ? 1 : 1 - (since - 1.2) / 0.4;
    const sp = SPELL[e.spell];
    if (sp.target === 'point' && sp.effect === 'impulse') {
      ring(e.x, e.y, sp.params.radius * Math.min(1, since * 4), sp.colour, 3);
      if (sp.params.mode === 'directional') { g.strokeStyle = sp.colour; arrow(e.x, e.y, e.angle, 90); }
    }
    // Spells with no spot of their own are named beside the cue ball's side of the table.
    const [lx, ly] = sp.target === 'none' ? [T.width / 2, e.by === 0 ? T.height - 40 : 40] : [e.x, e.y];
    label(placed, lx, ly, `${sp.glyph} ${sp.name}${e.type === 'fizzle' ? ' (fizzled)' : ''}`, COL.p[e.by]);
  }
  g.globalAlpha = 1;
}

/** Upright text above a spot on the table, kept on screen and clear of labels already placed. */
function label(placed, x, y, text, col) {
  const p = view.transformPoint(new DOMPoint(x, y));
  g.save(); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.font = '650 14px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const w = g.measureText(text).width + 16;
  p.x = clamp(p.x, w / 2 + 6, innerWidth - w / 2 - 6);
  p.y = Math.max(p.y - 34, 72);
  while (placed.some(o => Math.abs(o.y - p.y) < 28 && Math.abs(o.x - p.x) < (o.w + w) / 2 + 4)) p.y += 30;
  placed.push({ x: p.x, y: p.y, w });
  g.fillStyle = '#070b18e6'; g.fillRect(p.x - w / 2, p.y - 13, w, 26);
  g.strokeStyle = col; g.lineWidth = 1.5; g.strokeRect(p.x - w / 2, p.y - 13, w, 26);
  g.fillStyle = '#e6ecff'; g.fillText(text, p.x, p.y);
  g.restore();
}

function titleBalls() {
  return [[T.head_spot[0], T.head_spot[1], T.ball_radius, 0], ...T.balls.map(b => [b.x, b.y, T.ball_radius, 0])];
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function circle(x, y, r) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); }
function ring(x, y, r, col, w) { g.strokeStyle = col; g.lineWidth = w; circle(x, y, r); g.stroke(); }
function line(x1, y1, x2, y2) { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); }
function arrow(x, y, a, len) {
  const ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len;
  g.lineWidth = 4; line(x, y, ex, ey);
  line(ex, ey, ex - Math.cos(a - 0.5) * 22, ey - Math.sin(a - 0.5) * 22);
  line(ex, ey, ex - Math.cos(a + 0.5) * 22, ey - Math.sin(a + 0.5) * 22);
}
function roundRect(x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }

// ---------------------------------------------------------------- title screen wiring
const diffInput = $('diff');
$('diffTicks').innerHTML = difficulties.map(d => `<span>${d.name}</span>`).join('');
const syncDiff = () => { $('diffName').textContent = difficulties[+diffInput.value].name; };
diffInput.max = String(difficulties.length - 1);
diffInput.addEventListener('input', syncDiff); syncDiff();
$('playHotseat').onclick = () => chooseDecks('hotseat');
$('playCpu').onclick = () => chooseDecks('cpu');
$('nextFrame').onclick = draftRound;
const formats = [...document.querySelectorAll('[name=format]')];
formats.forEach(f => { f.checked = f.value === recall('format', 'single'); f.onchange = () => remember('format', f.value); });
$('rematch').onclick = () => {
  if (S.mode !== 'online') return startMatch(S.mode, S.decks);
  $('overText').textContent = 'Waiting for your rival to accept a rematch…';
  $('rematch').classList.add('hidden');
  startOnline(S.net.nextGame());
};
$('watch').onclick = () => startMatch('watch', watchedOnce ? [randomDeck(), randomDeck()] : WATCH_FIRST_DECKS.map(d => ({ name: d, deck: d })));
$('toTitle').onclick = toTitle;
$('learnGo').onclick = $('openTutorial').onclick = () => startLesson(0);
function syncLearn() { $('learn').classList.toggle('hidden', !!recall('tutorial_done', false)); }
syncLearn();
function toTitle() {
  gen++;
  syncLearn();
  S.net?.leave(); S.net = null; closeRoom();
  S.phase = 'title'; S.match = null; S.mode = null;
  ['over', 'draft', 'cover', 'online'].forEach(id => show(id, false)); show('title', true);
  $('hud').classList.add('hidden'); $('panel').classList.add('hidden');
}
$('openRules').onclick = () => $('rules').showModal();
$('openSettings').onclick = () => {
  $('setList').replaceChildren(...data.settings.map(row => {
    const label = document.createElement('label'), pick = document.createElement('select');
    pick.append(...row.options.map(o => new Option(o.name, o.value, false, o.value === SET[row.id])));
    pick.onchange = () => change(row, row.options[pick.selectedIndex].value);
    label.append(row.label, pick);
    return label;
  }));
  $('settings').showModal();
};
$('openAbout').onclick = () => $('about').showModal();
document.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => b.closest('dialog').close(); });

// test hook: lets the headless browser check read the state (no gameplay effect)
window.__magepool = S;

// An invite link goes straight to picking a deck, with the code filled in.
const invite = cleanCode(new URLSearchParams(location.search).get('room'));
if (invite) { $('netCode').value = invite; chooseOnline(); }

requestAnimationFrame(draw);

window.DDGDMenu?.setup({
  playing: () => S.phase !== 'title',
  toTitle,
  settings: data.settings.map(row => ({ label: () => `${row.label}: ${nameOf(row, SET[row.id])}`, click: () => change(row, after(row, SET[row.id])) })),
});
