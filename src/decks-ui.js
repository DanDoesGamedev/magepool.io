// Deck screens: pick one of the themed decks, or build your own 6 from every spell.
import { load, save } from './store.js';

const $ = id => document.getElementById(id);
const el = (tag, cls, html = '') => Object.assign(document.createElement(tag), { className: cls, innerHTML: html });

/** A saved deck may be older than the spell list, so check it before use. */
export function builtDeck(data) {
  const d = load('deck', null), ids = new Set(data.spells.map(s => s.id));
  const ok = Array.isArray(d) && d.length === data.tunables.deck_size && new Set(d).size === d.length && d.every(s => ids.has(s));
  return ok ? d : null;
}

/**
 * Ask one mage for a deck.
 * @param opts {data, who, colour, slot, go, when} slot: which remembered choice to start on; go: button text;
 *             when: spell → words for its timing
 * @returns a promise of {name, deck} (deck: id or spell list), or null for Back
 */
export function pickDeck({ data, who, colour, slot, go, when }) {
  const spell = Object.fromEntries(data.spells.map(s => [s.id, s]));
  const rows = data.decks.map(d => ({ ...d, deck: d.id }));
  let chosen = load(`deck_choice_${slot}`, rows[0].id);

  return new Promise(resolve => {
    const done = v => { $('decks').classList.remove('show'); resolve(v); };
    const render = () => {
      const built = builtDeck(data);
      const list = built ? [{ id: 'built', name: 'Your deck', text: 'The six you picked.', colour: 'var(--accent)', spells: built, deck: built }, ...rows] : rows;
      if (!list.some(d => d.id === chosen)) chosen = rows[0].id;
      $('decks').style.setProperty('--c', colour);
      $('decksWho').textContent = who;
      $('deckList').replaceChildren(...list.map(d => {
        const b = el('button', 'deck', `<span class="dn">${d.name}</span><span class="dt">${d.text}</span>
          <span class="ds">${d.spells.map(id => `<span style="--c:${spell[id].colour}"><i>${spell[id].glyph}</i>${spell[id].name}</span>`).join('')}</span>`);
        b.type = 'button';
        b.style.setProperty('--c', d.colour);
        b.dataset.deck = d.id;
        b.setAttribute('aria-pressed', String(d.id === chosen));
        b.onclick = () => { chosen = d.id; render(); $('deckList').querySelector('[aria-pressed=true]').focus(); };
        return b;
      }));
      $('deckBuild').textContent = built ? 'Edit your deck' : 'Build your own';
      $('deckGo').textContent = go;
      $('deckGo').onclick = () => { const d = list.find(x => x.id === chosen); save(`deck_choice_${slot}`, chosen); done({ name: d.name, deck: d.deck }); };
    };
    $('deckBack').onclick = () => done(null);
    $('deckBuild').onclick = () => buildDeck(data, when).then(saved => { if (saved) chosen = 'built'; render(); });
    render();
    $('decks').classList.add('show');
    $('decks').scrollTop = 0;
    $('deckGo').focus({ preventScroll: true });
  });
}

/** Between frames: take a spell on offer, remove one of yours, or keep the deck. Resolves to a draft() choice. */
export function pickDraft({ data, who, colour, text, offer, deck, removable, when }) {
  let choice = {};
  return new Promise(resolve => {
    const same = (a, b) => a.take === b.take && a.remove === b.remove && a.at === b.at;
    const card = (id, mine, at) => {
      const s = data.spells.find(x => x.id === id);
      const c = mine ? { remove: id, at } : { take: id };
      const b = spellButton(s, when);
      b.disabled = mine && !removable;
      b.setAttribute('aria-pressed', String(same(c, choice)));
      b.onclick = () => { choice = same(c, choice) ? {} : c; render(); };
      return b;
    };
    const render = () => {
      $('draftOffer').replaceChildren(...offer.map(id => card(id, false)));
      $('draftDeck').replaceChildren(...deck.map((id, at) => card(id, true, at)));
      const nm = id => data.spells.find(x => x.id === id).name;
      $('draftSay').textContent = choice.take ? `Take ${nm(choice.take)}` : choice.remove ? `Remove ${nm(choice.remove)}` : 'No change picked';
      $('draftGo').textContent = choice.take || choice.remove ? 'Confirm' : 'Keep my deck';
    };
    $('draft').style.setProperty('--c', colour);
    $('draftWho').textContent = who;
    $('draftText').textContent = text;
    $('draftGo').onclick = () => { $('draft').classList.remove('show'); resolve({ take: choice.take, remove: choice.remove }); };
    render();
    $('draft').classList.add('show');
    $('draft').scrollTop = 0;
  });
}

/** One spell as a pickable row: glyph, name, timing, text. */
function spellButton(s, when) {
  const b = el('button', 'pickable', `<span class="g">${s.glyph}</span><span><span class="n">${s.name}</span> <span class="w">${when(s)}</span><span class="t">${s.text}</span></span>`);
  b.type = 'button';
  b.style.setProperty('--c', s.colour);
  b.dataset.spell = s.id;
  return b;
}

function buildDeck(data, when) {
  const size = data.tunables.deck_size, picked = new Set(builtDeck(data) || []);
  return new Promise(resolve => {
    const done = v => { $('builder').classList.remove('show'); resolve(v); };
    const sync = () => {
      const left = size - picked.size;
      $('buildCount').textContent = left ? `Pick ${left} more` : 'Deck ready';
      $('buildSave').disabled = left !== 0;
      for (const b of $('buildList').children) {
        const on = picked.has(b.dataset.spell);
        b.setAttribute('aria-pressed', String(on));
        b.disabled = !on && left === 0;
      }
    };
    $('buildList').replaceChildren(...data.spells.map(s => {
      const b = spellButton(s, when);
      b.onclick = () => { if (!picked.delete(s.id)) picked.add(s.id); sync(); };
      return b;
    }));
    $('buildSave').onclick = () => { save('deck', [...picked]); done(true); };
    $('buildBack').onclick = () => done(false);
    sync();
    $('builder').classList.add('show');
    $('builder').scrollTop = 0;
  });
}
