// Der Mixer: mehrere Playlists zu einer gemischten Playlist zusammenführen
import {
  getPlaylists, getSources, loadSources, getRecent, createPlaylist, setDetails, replaceItems,
  unfollowPlaylist, songKey, MIX_TAG,
} from './data.js';
import { h, clear, card, field, toast, showError, confirmDialog, progress, shuffle, sourcePicker, fmtLong, trackRow } from './ui.js';
import { play, playlistUrl } from './player.js';

const PREFIX = '🔀 ';
const QUICK_NAME = '🔀 Schnellmix';
const LOCAL_KEY = 'mp_mixes';
const MAX_TRACKS = 9500;

export const DEFAULTS = { sources: [], custom: false, gap: true, dedupe: true, recent: 0, limitType: 'all', limit: 100, yearFrom: null, yearTo: null };

// ---------- Mix-Einstellungen in der Playlist-Beschreibung speichern (Sync über alle Geräte) ----------
export function encodeConfig(c) {
  const o = [];
  if (c.custom) o.push('c');
  if (c.gap) o.push('g');
  if (c.dedupe) o.push('d');
  if (c.recent) o.push('r' + c.recent);
  if (c.limitType === 'songs') o.push('s' + c.limit);
  if (c.limitType === 'minutes') o.push('m' + c.limit);
  if (c.yearFrom || c.yearTo) o.push('y' + (c.yearFrom || '') + '-' + (c.yearTo || ''));
  const src = c.sources.map(s => (c.custom ? `${s.id}.${s.w}` : s.id)).join(',');
  return `Mischpult-Mix · ${MIX_TAG}${o.join('_') || '-'}:${src}`;
}
export function decodeConfig(desc) {
  const m = /mixify:([\w-]*):([A-Za-z0-9.,]+)/.exec(desc || '');
  if (!m) return null;
  const c = { ...DEFAULTS, gap: false, dedupe: false };
  for (const tok of m[1].split('_')) {
    if (tok === 'c') c.custom = true;
    else if (tok === 'g') c.gap = true;
    else if (tok === 'd') c.dedupe = true;
    else if (tok[0] === 'r') c.recent = +tok.slice(1) || 0;
    else if (tok[0] === 's') { c.limitType = 'songs'; c.limit = +tok.slice(1) || 100; }
    else if (tok[0] === 'm') { c.limitType = 'minutes'; c.limit = +tok.slice(1) || 60; }
    else if (tok[0] === 'y') { const [a, b] = tok.slice(1).split('-'); c.yearFrom = +a || null; c.yearTo = +b || null; }
  }
  c.sources = m[2].split(',').filter(Boolean).map(s => { const [id, w] = s.split('.'); return { id, w: +w || 50 }; });
  return c;
}
const localMixes = () => { try { return JSON.parse(localStorage.getItem(LOCAL_KEY)) || {}; } catch { return {}; } };
const saveLocal = (id, cfg) => { const all = localMixes(); if (cfg) all[id] = cfg; else delete all[id]; localStorage.setItem(LOCAL_KEY, JSON.stringify(all)); };

function collectMixes(playlists) {
  const local = localMixes();
  return playlists
    .filter(p => p.own && p.desc.includes(MIX_TAG) && !p.desc.includes(MIX_TAG + 'quick'))
    .map(p => ({ playlistId: p.id, name: p.name.replace(PREFIX, ''), config: decodeConfig(p.desc) || local[p.id] || null, img: p.img }));
}

// ---------- Misch-Logik ----------
const sameArtist = (a, b) => !!(a && b) && a.artists.some(x => b.artists.some(y => y.id === x.id));

function spreadArtists(list) {
  const a = [...list];
  const WINDOW = 400;
  for (let i = 1; i < a.length; i++) {
    const bad = t => sameArtist(t, a[i - 1]) || (i > 1 && sameArtist(t, a[i - 2]));
    if (!bad(a[i])) continue;
    let j = i + 1;
    while (j < a.length && j < i + WINDOW && bad(a[j])) j++;
    if (j < a.length && j < i + WINDOW) { [a[i], a[j]] = [a[j], a[i]]; continue; }
    if (sameArtist(a[i], a[i - 1])) {
      let k = i + 1;
      while (k < a.length && k < i + WINDOW && sameArtist(a[k], a[i - 1])) k++;
      if (k < a.length && k < i + WINDOW) [a[i], a[k]] = [a[k], a[i]];
    }
  }
  return a;
}

export function buildMix(pools, cfg, recentIds = new Set()) {
  const seenId = new Set();
  const seenKey = new Set();
  const stats = { removedRecent: 0, removedDupes: 0, removedYear: 0, limitedBy: null };
  const cleaned = shuffle(pools).map(p => ({
    ...p,
    tracks: p.tracks.filter(t => {
      if (!t.playable) return false;
      if (seenId.has(t.id)) { stats.removedDupes++; return false; }
      seenId.add(t.id);
      if (recentIds.has(t.id)) { stats.removedRecent++; return false; }
      if ((cfg.yearFrom && (!t.year || t.year < cfg.yearFrom)) || (cfg.yearTo && (!t.year || t.year > cfg.yearTo))) { stats.removedYear++; return false; }
      if (cfg.dedupe) {
        const k = songKey(t);
        if (seenKey.has(k)) { stats.removedDupes++; return false; }
        seenKey.add(k);
      }
      return true;
    }),
  }));
  const active = cleaned.filter(p => p.tracks.length && (!cfg.custom || p.w > 0));
  if (!active.length) return { tracks: [], stats };

  let seq;
  if (!cfg.custom) {
    seq = shuffle(active.flatMap(p => p.tracks));
  } else {
    const W = active.reduce((s, p) => s + p.w, 0);
    let L = Infinity;
    for (const p of active) {
      const max = Math.floor(p.tracks.length / (p.w / W));
      if (max < L) { L = max; stats.limitedBy = p.name; }
    }
    const allDur = active.flatMap(p => p.tracks).reduce((s, t) => s + t.dur, 0);
    const avg = allDur / active.reduce((s, p) => s + p.tracks.length, 0) || 210_000;
    if (cfg.limitType === 'songs' && cfg.limit < L) { L = cfg.limit; stats.limitedBy = null; }
    if (cfg.limitType === 'minutes') {
      const need = Math.ceil((cfg.limit * 60_000 / avg) * 1.3) + 2;
      if (need < L) { L = need; stats.limitedBy = null; }
    }
    L = Math.min(L, MAX_TRACKS);
    // Kontingente nach Gewicht (größter Rest)
    const raw = active.map(p => (L * p.w) / W);
    const quota = raw.map(Math.floor);
    let rest = L - quota.reduce((a, b) => a + b, 0);
    raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (rest-- > 0) quota[i]++; });
    const decks = active.map(p => shuffle(p.tracks));
    const labels = [];
    quota.forEach((n, i) => { for (let k = 0; k < Math.min(n, decks[i].length); k++) labels.push(i); });
    seq = shuffle(labels).map(i => decks[i].pop());
  }

  if (cfg.limitType === 'songs') seq = seq.slice(0, cfg.limit);
  if (cfg.limitType === 'minutes') {
    const target = cfg.limit * 60_000;
    const out = [];
    let sum = 0;
    for (const t of seq) {
      if (sum + t.dur <= target + 90_000) { out.push(t); sum += t.dur; }
      if (sum >= target - 60_000) break;
    }
    seq = out;
  }
  seq = seq.slice(0, MAX_TRACKS);
  if (cfg.gap) seq = spreadArtists(seq);
  return { tracks: seq, stats };
}

// Lädt Quellen, mischt und schreibt die Mix-Playlist. Gibt { playlistId, tracks } zurück.
export async function runMix({ cfg, name, playlistId, description }, prog) {
  const all = await getSources();
  const byId = new Map(all.map(s => [s.id, s]));
  const missing = cfg.sources.filter(s => !byId.has(s.id));
  const srcs = cfg.sources.filter(s => byId.has(s.id)).map(s => ({ ...byId.get(s.id), w: s.w }));
  if (!srcs.length) throw new Error('Keine der Playlists dieses Mixes ist noch in deiner Bibliothek.');

  prog.set('Lade Songs…', 0);
  const { tracks: loaded, failed } = await loadSources(srcs, (d, n, nm) => prog.set(`Lade Songs… ${d}/${n} (${nm})`, d / n));

  let recentIds = new Set();
  if (cfg.recent) {
    prog.set('Prüfe zuletzt gehörte Songs…', null);
    const since = Date.now() - cfg.recent * 3600_000;
    const recent = await getRecent().catch(() => []);
    recentIds = new Set(recent.filter(r => Date.parse(r.played_at) > since).map(r => r.track?.id));
  }
  prog.set('Mische…', null);
  const pools = srcs.map(s => ({ id: s.id, name: s.name, w: s.w, tracks: loaded.get(s.id) || [] }));
  const { tracks, stats } = buildMix(pools, cfg, recentIds);
  if (!tracks.length) throw new Error('Nach allen Filtern ist kein Song übrig. Prüfe Jahresfilter und Auswahl.');

  // Ziel-Playlist finden oder anlegen
  const pls = await getPlaylists(true);
  let id = playlistId && pls.some(p => p.id === playlistId) ? playlistId : null;
  if (!id) {
    id = (await createPlaylist(name, description)).id;
  }
  prog.set(`Schreibe ${tracks.length} Songs in „${name}“…`, 0);
  await replaceItems(id, tracks.map(t => t.uri), (d, n) => prog.set(`Schreibe Songs… ${d}/${n}`, d / n));
  prog.set('Fertig!', 1);
  return { playlistId: id, tracks, stats, missing: missing.length, failed };
}

// ---------- Seite ----------
let rootEl;
export async function render(root) {
  rootEl = root;
  const pls = await getPlaylists();
  const sources = await getSources();
  const names = new Map(sources.map(s => [s.id, s.name]));
  const mixes = collectMixes(pls);
  const status = h('div');

  const list = mixes.map(m => {
    const c = m.config;
    const badges = [];
    if (c) {
      if (c.custom) badges.push('Gewichtet');
      if (c.gap) badges.push('Künstler verteilt');
      if (c.recent) badges.push(`ohne letzte ${c.recent} Std`);
      if (c.limitType === 'songs') badges.push(`${c.limit} Songs`);
      if (c.limitType === 'minutes') badges.push(`${c.limit} Min`);
      if (c.yearFrom || c.yearTo) badges.push(`${c.yearFrom || '…'}–${c.yearTo || '…'}`);
    }
    const srcText = c
      ? c.sources.map(s => (names.get(s.id) || '(entfernt)') + (c.custom ? ` ${s.w}` : '')).join(' · ')
      : 'Einstellungen nicht lesbar. Bitte einmal bearbeiten und speichern.';
    return card(h('div', { class: 'mixcard' },
      h('div', { class: 'row nowrap' },
        h('div', { class: 'grow' }, h('div', { class: 'title' }, PREFIX + m.name), h('div', { class: 'muted small' }, srcText))),
      badges.length ? h('div', null, badges.map(b => h('span', { class: 'badge' }, b))) : null,
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary', disabled: !c, onclick: () => go(m, true, status) }, '▶ Neu mischen & abspielen'),
        h('button', { class: 'btn', disabled: !c, onclick: () => go(m, false, status) }, '🔀 Nur neu mischen'),
        h('button', { class: 'btn', onclick: () => editor(m, sources) }, '✏️ Bearbeiten'),
        h('a', { class: 'btn ghost', href: playlistUrl(m.playlistId), target: '_blank', rel: 'noopener' }, 'In Spotify'))));
  });

  clear(root,
    h('div', { class: 'row', style: { marginBottom: '14px' } },
      h('h2', { class: 'grow', style: { margin: 0 } }, 'Deine Mixe'),
      h('button', { class: 'btn', onclick: () => editor(null, sources, true) }, '⚡ Schnellmix'),
      h('button', { class: 'btn primary', onclick: () => editor(null, sources) }, '+ Neuer Mix')),
    status,
    mixes.length ? list : card(
      h('h3', null, 'Noch keine Mixe'),
      h('p', { class: 'muted' }, 'Ein Mix ist eine Auswahl deiner Playlists, zum Beispiel „Gym“ oder „Autofahrt“. Jeder Mix wird als eigene private Playlist in Spotify gespeichert. Mit „Neu mischen“ wird sie jedes Mal frisch gemischt, auf dem Handy genauso wie am Mac.'),
      h('button', { class: 'btn primary', onclick: () => editor(null, sources) }, 'Ersten Mix anlegen')),
    h('p', { class: 'muted small' }, 'Tipp: Die Mix-Einstellungen stehen in der Beschreibung der jeweiligen Playlist. Dadurch sind sie auf allen Geräten gleich, auf denen du dich hier anmeldest.'));
  return status;
}

async function go(m, andPlay, status) {
  const prog = progress();
  clear(status, card(h('h3', null, PREFIX + m.name), prog.el));
  status.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  try {
    const res = await runMix({ cfg: m.config, name: PREFIX + m.name, playlistId: m.playlistId, description: encodeConfig(m.config) }, prog);
    resultCard(status, PREFIX + m.name, res, andPlay);
  } catch (e) {
    clear(status);
    showError(e);
  }
}

async function resultCard(status, name, res, andPlay) {
  const dur = res.tracks.reduce((s, t) => s + t.dur, 0);
  const notes = [];
  if (res.stats.removedDupes) notes.push(`${res.stats.removedDupes} doppelte Songs übersprungen`);
  if (res.stats.removedRecent) notes.push(`${res.stats.removedRecent} kürzlich gehörte ausgelassen`);
  if (res.stats.limitedBy) notes.push(`Länge begrenzt durch „${res.stats.limitedBy}“, damit die Gewichtung stimmt`);
  if (res.missing) notes.push(`${res.missing} Playlist(s) nicht mehr in deiner Bibliothek`);
  if (res.failed.length) notes.push(`Nicht lesbar: ${res.failed.join(', ')}`);
  const url = playlistUrl(res.playlistId);
  const playBtn = h('button', { class: 'btn primary', onclick: () => doPlay(false) }, '▶ Abspielen');
  const devBtn = h('button', { class: 'btn', onclick: () => doPlay(true) }, '📱 Gerät wählen');
  async function doPlay(ask) {
    try {
      const { chooseDevice } = await import('./player.js');
      const dev = ask ? await chooseDevice({ ask: true, openUrl: url }) : null;
      if (ask && !dev) return;
      const d = await play({ context_uri: `spotify:playlist:${res.playlistId}` }, { device: dev, openUrl: url });
      if (d) toast(`Läuft auf ${d.name} 🎶`, 'success');
    } catch (e) { showError(e); }
  }
  clear(status, card(
    h('h3', null, `${name} ist frisch gemischt ✅`),
    h('p', null, `${res.tracks.length} Songs · ${fmtLong(dur)}`),
    notes.length ? h('p', { class: 'muted small' }, notes.join(' · ')) : null,
    h('div', { class: 'row' }, playBtn, devBtn, h('a', { class: 'btn ghost', href: url, target: '_blank', rel: 'noopener' }, 'In Spotify öffnen')),
    h('details', { style: { marginTop: '12px' } }, h('summary', { class: 'muted small' }, 'Die ersten 30 Songs ansehen'),
      h('div', { class: 'tracklist' }, res.tracks.slice(0, 30).map(t => trackRow(t))))));
  if (andPlay) await doPlay(false);
}

// ---------- Editor ----------
function editor(mix, sources, quick = false) {
  const cfg = { ...DEFAULTS, ...(mix?.config || {}) };
  const root = rootEl;
  const nameIn = h('input', { type: 'text', value: mix?.name || '', placeholder: 'z. B. Gym, Autofahrt, Abendessen', maxlength: 60 });
  const picker = sourcePicker(sources, { selected: cfg.sources, weights: cfg.custom });

  const modeSel = h('select', { onchange: () => picker.setWeights(modeSel.value === 'custom') },
    h('option', { value: 'natural', selected: !cfg.custom }, 'Alle Songs gleich wahrscheinlich'),
    h('option', { value: 'custom', selected: cfg.custom }, 'Eigene Gewichtung je Playlist'));
  const gap = h('input', { type: 'checkbox', checked: cfg.gap });
  const dedupe = h('input', { type: 'checkbox', checked: cfg.dedupe });
  const recent = h('select', null, [[0, 'Nein'], [3, 'Ja, letzte 3 Stunden'], [12, 'Ja, letzte 12 Stunden'], [24, 'Ja, letzte 24 Stunden']]
    .map(([v, l]) => h('option', { value: v, selected: cfg.recent === v }, l)));
  const limitNum = h('input', { type: 'number', min: 1, max: 9500, value: cfg.limit, style: { width: '100px' } });
  const limitType = h('select', { onchange: () => upd() },
    h('option', { value: 'all', selected: cfg.limitType === 'all' }, 'Alle Songs'),
    h('option', { value: 'songs', selected: cfg.limitType === 'songs' }, 'Anzahl Songs'),
    h('option', { value: 'minutes', selected: cfg.limitType === 'minutes' }, 'Dauer in Minuten'));
  const upd = () => { limitNum.classList.toggle('hidden', limitType.value === 'all'); };
  upd();
  const yFrom = h('input', { type: 'number', placeholder: 'von', min: 1900, max: 2100, value: cfg.yearFrom || '', style: { width: '100px' } });
  const yTo = h('input', { type: 'number', placeholder: 'bis', min: 1900, max: 2100, value: cfg.yearTo || '', style: { width: '100px' } });

  const status = h('div');
  const read = () => ({
    sources: picker.get(),
    custom: modeSel.value === 'custom',
    gap: gap.checked,
    dedupe: dedupe.checked,
    recent: +recent.value,
    limitType: limitType.value,
    limit: Math.max(1, Math.min(9500, +limitNum.value || 100)),
    yearFrom: +yFrom.value || null,
    yearTo: +yTo.value || null,
  });

  async function save(andRun, andPlay) {
    const c = read();
    if (!c.sources.length) return toast('Wähle mindestens eine Playlist aus.', 'error');
    const prog = progress();
    try {
      if (quick) {
        clear(status, card(prog.el));
        const existing = (await getPlaylists()).find(p => p.own && p.name === QUICK_NAME)?.id;
        const res = await runMix({ cfg: c, name: QUICK_NAME, playlistId: existing || localStorage.getItem('mp_quick'), description: `Mischpult-Schnellmix · ${MIX_TAG}quick` }, prog);
        localStorage.setItem('mp_quick', res.playlistId);
        return resultCard(status, QUICK_NAME, res, andPlay);
      }
      const name = nameIn.value.trim();
      if (!name) return toast('Gib dem Mix einen Namen.', 'error');
      let desc = encodeConfig(c);
      let local = false;
      if (desc.length > 300) { desc = `Mischpult-Mix · ${MIX_TAG}local`; local = true; }
      let id = mix?.playlistId;
      if (id) await setDetails(id, { name: PREFIX + name, description: desc });
      else id = (await createPlaylist(PREFIX + name, desc)).id;
      saveLocal(id, local ? c : null);
      if (local) toast('Sehr viele Playlists: Die Einstellungen werden nur auf diesem Gerät gespeichert.', 'info');
      const m = { playlistId: id, name, config: c };
      if (andRun) {
        clear(status, card(prog.el));
        const res = await runMix({ cfg: c, name: PREFIX + name, playlistId: id, description: desc }, prog);
        const st = await render(root);
        return resultCard(st, PREFIX + name, res, andPlay);
      }
      toast('Mix gespeichert', 'success');
      render(root);
      return m;
    } catch (e) { clear(status); showError(e); }
  }

  async function del() {
    if (!await confirmDialog('Mix löschen?', `„${PREFIX}${mix.name}“ wird aus deiner Spotify-Bibliothek entfernt. Deine anderen Playlists bleiben unverändert.`, 'Löschen', true)) return;
    try {
      await unfollowPlaylist(mix.playlistId);
      saveLocal(mix.playlistId, null);
      toast('Mix gelöscht');
      render(root);
    } catch (e) {
      showError(new Error('Löschen hat nicht geklappt. Du kannst die Playlist in der Spotify-App entfernen.'));
    }
  }

  clear(root,
    h('div', { class: 'row', style: { marginBottom: '14px' } },
      h('button', { class: 'btn ghost', onclick: () => render(root) }, '← Zurück'),
      h('h2', { class: 'grow', style: { margin: 0 } }, quick ? 'Schnellmix' : mix ? 'Mix bearbeiten' : 'Neuer Mix')),
    quick ? h('p', { class: 'muted' }, `Einmal mischen, ohne zu speichern. Das Ergebnis landet in der Playlist „${QUICK_NAME}“ und wird beim nächsten Schnellmix überschrieben.`) : null,
    card(
      quick ? null : field('Name', nameIn),
      h('div', { class: 'field' }, h('span', null, 'Welche Playlists sollen rein?'), picker.el)),
    card(
      h('h3', null, 'Optionen'),
      h('div', { class: 'grid2' },
        field('Mischart', modeSel, 'Bei eigener Gewichtung bestimmst du mit den Reglern, wie viel Prozent aus jeder Playlist kommen.'),
        field('Kürzlich gehörte Songs auslassen?', recent, 'Spotify liefert dafür nur deine letzten 50 Songs.'),
        h('div', { class: 'field' }, h('span', null, 'Länge'), h('div', { class: 'row' }, limitType, limitNum)),
        h('div', { class: 'field' }, h('span', null, 'Erscheinungsjahr (optional)'), h('div', { class: 'row' }, yFrom, '–', yTo))),
      h('label', { class: 'check' }, gap, 'Denselben Künstler nicht direkt hintereinander'),
      h('label', { class: 'check' }, dedupe, 'Gleiche Songs in anderen Versionen nur einmal (z. B. Remaster)')),
    status,
    h('div', { class: 'row' },
      quick
        ? h('button', { class: 'btn primary big', onclick: () => save(true, true) }, '▶ Mischen & abspielen')
        : [h('button', { class: 'btn primary big', onclick: () => save(true, true) }, '▶ Speichern & abspielen'),
          h('button', { class: 'btn', onclick: () => save(false) }, 'Nur speichern')],
      quick ? h('button', { class: 'btn', onclick: () => save(true, false) }, 'Nur mischen') : null,
      mix ? h('button', { class: 'btn danger', onclick: del }, 'Mix löschen') : null));
}
