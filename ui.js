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
  toast(msg, 'error');
}

export function modal(title, body, actions = [{ label: 'OK', primary: true }]) {
  return new Promise((resolve) => {
    const close = v => { back.remove(); resolve(v); };
    const back = h('div', { class: 'modal-back', onclick: e => { if (e.target === back) close(null); } },
      h('div', { class: 'modal' },
        h('h3', null, title),
        h('div', { class: 'modal-body' }, body),
        h('div', { class: 'row end' }, actions.map(a =>
          h('button', { class: a.primary ? 'btn primary' : a.danger ? 'btn danger' : 'btn', onclick: () => close(a.value ?? a.label) }, a.label)))));
    document.body.append(back);
  });
}
export const confirmDialog = (title, text, okLabel = 'Ja', danger = false) =>
  modal(title, h('p', null, text), [{ label: 'Abbrechen', value: false }, { label: okLabel, value: true, primary: !danger, danger }])
    .then(v => v === true);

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
  const hrs = Math.floor(m / 60);
  return `${hrs} Std ${m % 60} Min`;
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

// Segment-Reiter innerhalb einer Seite
export function tabs(container, items, startId) {
  const bar = h('div', { class: 'tabs' });
  const body = h('div');
  const show = (id) => {
    for (const b of bar.children) b.classList.toggle('active', b.dataset.id === id);
    clear(body);
    const it = items.find(i => i.id === id);
    sessionStorage.setItem('tab:' + items[0].id, id);
    Promise.resolve(it.render(body)).catch(showError);
  };
  for (const it of items) bar.append(h('button', { 'data-id': it.id, onclick: () => show(it.id) }, it.label));
  clear(container, bar, body);
  show(sessionStorage.getItem('tab:' + items[0].id) || startId || items[0].id);
}

// Auswahl von Playlists, optional mit Gewichtung
export function sourcePicker(sources, { selected = [], weights = false, onChange, placeholder = 'Playlists durchsuchen…' } = {}) {
  const sel = new Map(selected.map(s => [s.id, s.w ?? 50]));
  let showWeights = weights;
  const list = h('div', { class: 'picker-list' });
  const search = h('input', { type: 'search', placeholder, oninput: () => render() });
  const count = h('span', { class: 'muted small' });
  const changed = () => { count.textContent = `${sel.size} ausgewählt`; onChange?.(); };

  function render() {
    const q = search.value.trim().toLowerCase();
    const items = sources.filter(s => !q || s.name.toLowerCase().includes(q));
    // ausgewählte zuerst
    items.sort((a, b) => (sel.has(b.id) - sel.has(a.id)));
    clear(list, items.map(s => {
      const on = sel.has(s.id);
      const cb = h('input', { type: 'checkbox', checked: on, onchange: () => {
        if (cb.checked) sel.set(s.id, 50); else sel.delete(s.id);
        render(); changed();
      } });
      const row = h('label', { class: 'pick' + (on ? ' on' : '') }, cb, cover(s.img, 32),
        h('div', { class: 'grow ellipsis' },
          h('div', { class: 'ellipsis' }, s.name),
          h('div', { class: 'muted small' }, s.total != null ? `${s.total} Songs` : '', s.own || s.liked ? '' : ` · von ${s.ownerName}`)));
      if (on && showWeights) {
        const num = h('span', { class: 'wval' }, `${sel.get(s.id)}`);
        const range = h('input', { type: 'range', min: 1, max: 100, value: sel.get(s.id), class: 'weight',
          onclick: e => e.stopPropagation(),
          oninput: () => { sel.set(s.id, +range.value); num.textContent = range.value; updatePercents(); } });
        row.append(h('div', { class: 'wbox', onclick: e => e.preventDefault() }, range, num));
      }
      return row;
    }));
    updatePercents();
  }
  function updatePercents() {
    if (!showWeights) return;
    const total = [...sel.values()].reduce((a, b) => a + b, 0) || 1;
    for (const row of list.querySelectorAll('.pick.on')) {
      const num = row.querySelector('.wval');
      const range = row.querySelector('.weight');
      if (num && range) num.textContent = `${pct(+range.value, total)} %`;
    }
  }
  const el = h('div', { class: 'picker' },
    h('div', { class: 'row' }, search, count),
    list);
  render(); changed();
  return {
    el,
    get: () => [...sel.entries()].map(([id, w]) => ({ id, w })),
    ids: () => [...sel.keys()],
    setWeights(v) { showWeights = v; render(); },
    selectAll(v) { if (v) sources.forEach(s => sel.has(s.id) || sel.set(s.id, 50)); else sel.clear(); render(); changed(); },
  };
}

export function bars(entries, { max, fmt = v => v, onClick } = {}) {
  const m = max ?? Math.max(1, ...entries.map(e => e[1]));
  return h('div', { class: 'bars' }, entries.map(([label, v]) =>
    h('div', { class: 'barrow' + (onClick ? ' click' : ''), onclick: onClick ? () => onClick(label) : null },
      h('span', { class: 'blabel' }, label),
      h('div', { class: 'btrack' }, h('div', { class: 'bfill', style: { width: `${(v / m) * 100}%` } })),
      h('span', { class: 'bval' }, fmt(v)))));
}

export const card = (...children) => h('div', { class: 'card' }, ...children);
export const field = (label, input, hint) => h('label', { class: 'field' }, h('span', null, label), input, hint ? h('small', { class: 'muted' }, hint) : null);
