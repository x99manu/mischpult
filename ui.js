// Kleine UI-Bausteine ohne Framework
import { artistNames } from './data.js';

// h('div', {class:'x', onclick:fn}, 'Text', child) – Texte werden immer als Text eingefügt
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}
export const clear = (el, ...children) => { el.replaceChildren(); append(el, children); return el; };

export function toast(msg, type = 'info') {
  const t = h('div', { class: `toast ${type}` }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.classList.add('out'), type === 'error' ? 6000 : 3500);
  setTimeout(() => t.remove(), type === 'error' ? 6500 : 4000);
}
export function showError(e) {
  console.error(e);
  let msg = e?.message || String(e);
  if (e?.status === 403 && /premium/i.test(msg + (e.reason || ''))) msg = 'Dafür brauchst du Spotify Premium.';
  if (e?.status === 404 && /device/i.test(msg)) msg = 'Kein aktives Spotify-Gerät. Öffne Spotify und spiel kurz etwas ab.';
  toast(msg, 'error');
}

// actions: [{label, value, primary, danger}] – Rückgabe: value der gewählten Aktion, null bei Klick daneben
export function modal(title, body, actions = [{ label: 'OK', value: true, primary: true }]) {
  return new Promise((resolve) => {
    const close = v => { back.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', onKey);
    const back = h('div', { class: 'modal-back', onclick: e => { if (e.target === back) close(null); } },
      h('div', { class: 'modal' },
        h('h3', null, title),
        h('div', { class: 'modal-body' }, body),
        h('div', { class: 'modal-actions' }, actions.map(a =>
          h('button', { class: a.primary ? 'btn primary' : a.danger ? 'btn danger' : 'btn', onclick: () => close('value' in a ? a.value : a.label) }, a.label)))));
    document.body.append(back);
  });
}
export const confirmDialog = (title, text, okLabel = 'Ja', danger = false) =>
  modal(title, h('p', null, text), [{ label: 'Abbrechen', value: false }, { label: okLabel, value: true, primary: !danger, danger }])
    .then(v => v === true);

export function prompt(title, label, value = '') {
  const input = h('input', { type: 'text', value, maxlength: 60, style: { width: '100%' } });
  setTimeout(() => input.focus(), 50);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') input.closest('.modal').querySelector('.btn.primary').click(); });
  return modal(title, h('label', { class: 'field' }, h('span', null, label), input),
    [{ label: 'Abbrechen', value: null }, { label: 'Speichern', value: 'ok', primary: true }])
    .then(v => (v === 'ok' ? input.value.trim() : null));
}

export function progress() {
  const label = h('div', { class: 'muted small' });
  const bar = h('div', { class: 'bar-fill' });
  const el = h('div', { class: 'progress' }, label, h('div', { class: 'bar' }, bar));
  return {
    el,
    set(text, frac) {
      label.textContent = text;
      bar.style.width = frac == null ? '100%' : `${Math.round(Math.min(1, frac) * 100)}%`;
      bar.classList.toggle('indet', frac == null);
    },
  };
}

export const fmtDur = ms => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export function fmtLong(ms) {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} Min`;
  return `${Math.floor(m / 60)} Std ${m % 60} Min`;
}
export const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

export function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function cover(src, size = 40) {
  return src
    ? h('img', { class: 'cover', src, width: size, height: size, loading: 'lazy', alt: '' })
    : h('div', { class: 'cover ph', style: { width: size + 'px', height: size + 'px' } }, '♪');
}

export function trackRow(t, extra) {
  return h('div', { class: 'track' },
    cover(t.img, 36),
    h('div', { class: 'grow ellipsis' },
      h('div', { class: 'ellipsis' }, t.name),
      h('div', { class: 'muted small ellipsis' }, artistNames(t), t.year ? ` · ${t.year}` : '')),
    extra || h('span', { class: 'muted small' }, fmtDur(t.dur)));
}

// Segmentierte Auswahl: [{value,label,sub}] → {el, get, set}
export function segmented(options, value, onChange) {
  let current = value;
  const el = h('div', { class: 'seg' });
  const draw = () => clear(el, options.map(o => h('button', {
    type: 'button',
    class: o.value === current ? 'on' : '',
    disabled: !!o.disabled,
    onclick: () => { current = o.value; draw(); onChange?.(current); },
  }, h('span', null, o.label), o.sub ? h('small', null, o.sub) : null)));
  draw();
  return { el, get: () => current, set: v => { current = v; draw(); } };
}

// Playlist-Auswahl: Liste bleibt stabil (springt nicht), Auswahl oben als Chips, optional Gewichtung
export function sourcePicker(sources, { selected = [], weights = false, onChange } = {}) {
  const sel = new Map(selected.filter(s => sources.some(x => x.id === s.id)).map(s => [s.id, s.w ?? 50]));
  let showWeights = weights;
  const byId = new Map(sources.map(s => [s.id, s]));
  const chips = h('div', { class: 'chips' });
  const list = h('div', { class: 'picker-list' });
  const search = h('input', { type: 'search', placeholder: '🔍 Playlist suchen…', oninput: () => drawList() });

  const changed = () => { drawChips(); onChange?.(); };
  const toggle = (id, on) => { if (on) sel.set(id, sel.get(id) ?? 50); else sel.delete(id); };

  function drawChips() {
    if (!sel.size) return clear(chips, h('span', { class: 'muted small' }, 'Noch nichts ausgewählt. Tippe unten auf Playlists.'));
    const total = [...sel.values()].reduce((a, b) => a + b, 0) || 1;
    clear(chips,
      [...sel.keys()].map(id => h('span', { class: 'chip' },
        byId.get(id)?.name || '?',
        showWeights ? h('b', null, ` ${pct(sel.get(id), total)} %`) : null,
        h('button', { type: 'button', title: 'Entfernen', onclick: () => { sel.delete(id); drawList(); changed(); } }, '✕'))),
      h('button', { type: 'button', class: 'chip-clear', onclick: () => { sel.clear(); drawList(); changed(); } }, 'Alle abwählen'));
  }

  function drawList() {
    const q = search.value.trim().toLowerCase();
    const items = sources.filter(s => !q || s.name.toLowerCase().includes(q));
    if (!items.length) return clear(list, h('div', { class: 'muted pad small' }, 'Keine Playlist gefunden.'));
    clear(list, items.map(s => {
      const on = sel.has(s.id);
      const row = h('div', { class: 'pick' + (on ? ' on' : ''), role: 'checkbox', 'aria-checked': String(on), tabindex: 0 },
        h('span', { class: 'tick' }, on ? '✓' : ''),
        cover(s.img, 36),
        h('div', { class: 'grow ellipsis' },
          h('div', { class: 'ellipsis' }, s.name),
          h('div', { class: 'muted small' }, s.total != null ? `${s.total} Songs` : (s.hint || ''))));
      const flip = () => { toggle(s.id, !sel.has(s.id)); drawList(); changed(); };
      row.addEventListener('click', e => { if (!e.target.closest('.wbox')) flip(); });
      row.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(); } });
      if (on && showWeights) {
        const range = h('input', { type: 'range', min: 1, max: 100, value: sel.get(s.id),
          oninput: () => { sel.set(s.id, +range.value); drawChips(); } });
        row.append(h('div', { class: 'wbox' }, h('span', { class: 'muted small' }, 'Anteil'), range));
      }
      return row;
    }));
  }

  const el = h('div', { class: 'picker' }, chips, search, list);
  drawList();
  drawChips();
  return {
    el,
    get: () => [...sel.entries()].map(([id, w]) => ({ id, w })),
    ids: () => [...sel.keys()],
    set(items) { sel.clear(); items.forEach(s => byId.has(s.id) && sel.set(s.id, s.w ?? 50)); search.value = ''; drawList(); drawChips(); },
    setWeights(v) { showWeights = v; drawList(); drawChips(); },
  };
}

export const card = (...children) => h('div', { class: 'card' }, ...children);
export const field = (label, input, hint) => h('label', { class: 'field' }, h('span', null, label), input, hint ? h('small', { class: 'muted' }, hint) : null);
