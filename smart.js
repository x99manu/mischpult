// Entdecken: Zeitmix, vergessene Schätze, Zeitreise nach Erscheinungsjahr, Neuerscheinungen
import { getSources, loadSources, getTop, getRecent, upsertPlaylist, replaceItems, albumsByIds, normalizeTrack, pickImg, LIKED_ID, getPlaylists } from './data.js';
import { api, paginate, pool } from './api.js';
import { h, clear, card, field, tabs, toast, showError, progress, sourcePicker, bars, shuffle, fmtLong, trackRow, cover, confirmDialog } from './ui.js';
import { runMix, DEFAULTS } from './mixer.js';
import { play, playlistUrl } from './player.js';

export function render(root) {
  tabs(root, [
    { id: 'zeit', label: '⏱️ Zeitmix', render: timeMix },
    { id: 'schaetze', label: '💎 Vergessene Schätze', render: treasures },
    { id: 'jahre', label: '📅 Zeitreise', render: timeTravel },
    { id: 'neu', label: '🆕 Neuerscheinungen', render: releases },
  ]);
}

// Ergebnis anzeigen mit Abspielen/Öffnen
function doneCard(out, name, id, tracks) {
  const url = playlistUrl(id);
  clear(out, card(
    h('h3', null, `„${name}“ ist fertig ✅`),
    h('p', null, `${tracks.length} Songs · ${fmtLong(tracks.reduce((s, t) => s + t.dur, 0))}`),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', onclick: async () => {
        try { const d = await play({ context_uri: `spotify:playlist:${id}` }, { openUrl: url }); if (d) toast(`Läuft auf ${d.name} 🎶`, 'success'); } catch (e) { showError(e); }
      } }, '▶ Abspielen'),
      h('a', { class: 'btn ghost', href: url, target: '_blank', rel: 'noopener' }, 'In Spotify öffnen')),
    h('details', { style: { marginTop: '12px' } }, h('summary', { class: 'muted small' }, 'Songs ansehen'),
      h('div', { class: 'tracklist' }, tracks.slice(0, 100).map(t => trackRow(t))))));
}

async function saveAndShow(out, name, tracks, desc) {
  const prog = progress();
  clear(out, card(prog.el));
  prog.set(`Speichere „${name}“…`, null);
  const id = await upsertPlaylist(name, desc || 'Erstellt mit Mischpult');
  await replaceItems(id, tracks.map(t => t.uri), (d, n) => prog.set(`Speichere… ${d}/${n}`, d / n));
  doneCard(out, name, id, tracks);
}

// ---------- Zeitmix ----------
async function timeMix(root) {
  const sources = await getSources();
  const saved = JSON.parse(localStorage.getItem('mp_timemix') || '[]');
  const picker = sourcePicker(sources, { selected: saved.map(id => ({ id })) });
  const minutes = h('input', { type: 'range', min: 10, max: 180, step: 5, value: localStorage.getItem('mp_timemix_min') || 45, style: { width: '100%' } });
  const label = h('div', { class: 'big-time' });
  const upd = () => { label.textContent = `${minutes.value} Min`; };
  minutes.oninput = upd;
  upd();
  const out = h('div');
  clear(root,
    card(h('p', { class: 'muted' }, 'Genau so viel Musik, wie du Zeit hast: für Workout, Arbeitsweg oder Kochen. Die Songs werden zufällig aus den gewählten Playlists gezogen.'),
      label, minutes,
      h('div', { class: 'row', style: { margin: '8px 0 14px' } }, [20, 30, 45, 60, 90].map(m =>
        h('button', { class: 'btn small', onclick: () => { minutes.value = m; upd(); } }, `${m}`))),
      picker.el,
      h('div', { class: 'row', style: { marginTop: '14px' } },
        h('button', { class: 'btn primary big', onclick: () => go(true) }, '▶ Erstellen & abspielen'),
        h('button', { class: 'btn', onclick: () => go(false) }, 'Nur erstellen'))),
    out);

  async function go(andPlay) {
    const sel = picker.get();
    if (!sel.length) return toast('Wähle mindestens eine Playlist.', 'error');
    localStorage.setItem('mp_timemix', JSON.stringify(sel.map(s => s.id)));
    localStorage.setItem('mp_timemix_min', minutes.value);
    const prog = progress();
    clear(out, card(prog.el));
    const name = '⏱️ Zeitmix';
    try {
      const existing = (await getPlaylists(true)).find(p => p.own && p.name === name)?.id;
      const res = await runMix({ cfg: { ...DEFAULTS, sources: sel, limitType: 'minutes', limit: +minutes.value }, name, playlistId: existing, description: `Zeitmix über ${minutes.value} Minuten · Mischpult` }, prog);
      doneCard(out, name, res.playlistId, res.tracks);
      if (andPlay) {
        const d = await play({ context_uri: `spotify:playlist:${res.playlistId}` }, { openUrl: playlistUrl(res.playlistId) });
        if (d) toast(`Läuft auf ${d.name} 🎶`, 'success');
      }
    } catch (e) { clear(out); showError(e); }
  }
}

// ---------- Vergessene Schätze ----------
async function treasures(root) {
  const sources = await getSources();
  const picker = sourcePicker(sources, { selected: [{ id: LIKED_ID }] });
  const count = h('select', null, [25, 50, 100, 200].map(n => h('option', { value: n, selected: n === 50 }, `${n} Songs`)));
  const age = h('select', null, [[0, 'egal'], [6, 'vor über 6 Monaten'], [12, 'vor über 1 Jahr'], [24, 'vor über 2 Jahren']]
    .map(([v, l]) => h('option', { value: v, selected: v === 6 }, l)));
  const out = h('div');
  clear(root,
    card(h('p', { class: 'muted' }, 'Songs aus deiner Sammlung, die du gerade nicht hörst: Sie sind weder in deinen aktuellen noch in deinen langfristigen Top-Songs und liefen auch nicht zuletzt.'),
      picker.el,
      h('div', { class: 'grid2', style: { marginTop: '14px' } }, field('Anzahl', count), field('Hinzugefügt', age)),
      h('button', { class: 'btn primary', onclick: go }, '💎 Schätze heben')),
    out);

  async function go() {
    const chosen = sources.filter(s => picker.ids().includes(s.id));
    if (!chosen.length) return toast('Wähle mindestens eine Quelle.', 'error');
    const prog = progress();
    clear(out, card(prog.el));
    try {
      prog.set('Lade deine Top-Songs…', null);
      const known = new Set();
      for (const r of ['short_term', 'medium_term', 'long_term']) (await getTop('tracks', r)).forEach(t => known.add(t.id));
      (await getRecent().catch(() => [])).forEach(r => known.add(r.track?.id));
      const { tracks } = await loadSources(chosen, (d, n, nm) => prog.set(`Lade ${nm}… (${d}/${n})`, d / n));
      const cutoff = Date.now() - (+age.value) * 30 * 86400_000;
      const seen = new Set();
      const candidates = [...tracks.values()].flat().filter(t => {
        if (seen.has(t.id) || known.has(t.id) || !t.playable) return false;
        seen.add(t.id);
        return !+age.value || (t.added && Date.parse(t.added) < cutoff);
      });
      if (!candidates.length) return clear(out, card(h('p', null, 'Keine passenden Songs gefunden. Versuch es mit mehr Quellen oder ohne Altersfilter.')));
      await saveAndShow(out, '💎 Vergessene Schätze', shuffle(candidates).slice(0, +count.value), 'Songs, die du lange nicht gehört hast · Mischpult');
    } catch (e) { clear(out); showError(e); }
  }
}

// ---------- Zeitreise nach Erscheinungsjahr ----------
async function timeTravel(root) {
  const sources = await getSources();
  const picker = sourcePicker(sources, { selected: [{ id: LIKED_ID }] });
  const out = h('div');
  clear(root,
    card(h('p', { class: 'muted' }, 'Sortiert deine Songs nach Erscheinungsjahr. Tippe auf ein Jahrzehnt oder Jahr, um daraus eine Playlist zu machen.'),
      h('div', { class: 'row', style: { marginBottom: '6px' } },
        h('button', { class: 'btn small', onclick: () => picker.selectAll(true) }, 'Alle Quellen'),
        h('button', { class: 'btn small ghost', onclick: () => picker.selectAll(false) }, 'Keine')),
      picker.el,
      h('button', { class: 'btn primary', style: { marginTop: '12px' }, onclick: go }, 'Auswerten')),
    out);

  async function go() {
    const chosen = sources.filter(s => picker.ids().includes(s.id));
    if (!chosen.length) return toast('Wähle mindestens eine Quelle.', 'error');
    const prog = progress();
    clear(out, card(prog.el));
    try {
      const { tracks, failed } = await loadSources(chosen, (d, n, nm) => prog.set(`Lade ${nm}… (${d}/${n})`, d / n));
      const seen = new Set();
      const all = [...tracks.values()].flat().filter(t => t.year && t.playable && !seen.has(t.id) && seen.add(t.id));
      const byYear = new Map();
      for (const t of all) (byYear.get(t.year) || byYear.set(t.year, []).get(t.year)).push(t);
      const byDecade = new Map();
      for (const t of all) { const d = Math.floor(t.year / 10) * 10; (byDecade.get(d) || byDecade.set(d, []).get(d)).push(t); }
      const decades = [...byDecade.keys()].sort();
      const res = h('div');
      const yFrom = h('input', { type: 'number', placeholder: 'von', style: { width: '100px' } });
      const yTo = h('input', { type: 'number', placeholder: 'bis', style: { width: '100px' } });
      const make = async (name, list) => {
        if (!list.length) return toast('Keine Songs in diesem Zeitraum.', 'error');
        try { await saveAndShow(res, name, shuffle(list), 'Zeitreise · Mischpult'); res.scrollIntoView({ behavior: 'smooth' }); } catch (e) { showError(e); }
      };
      clear(out,
        card(h('h3', null, `Jahrzehnte (${all.length} Songs)`),
          failed.length ? h('p', { class: 'muted small' }, `Nicht lesbar: ${failed.join(', ')}`) : null,
          bars(decades.map(d => [`${d}er`, byDecade.get(d).length]), { onClick: l => make(`📅 ${l}`, byDecade.get(parseInt(l, 10))) }),
          h('div', { class: 'row', style: { marginTop: '14px' } },
            h('button', { class: 'btn', onclick: async () => {
              const ds = decades.filter(d => byDecade.get(d).length >= 5);
              if (!await confirmDialog('Jahrzehnt-Playlists erstellen?', `Es werden ${ds.length} Playlists angelegt bzw. aktualisiert: ${ds.map(d => d + 'er').join(', ')}.`, 'Erstellen')) return;
              for (const d of ds) { await upsertPlaylist(`📅 ${d}er`, 'Zeitreise · Mischpult').then(id => replaceItems(id, shuffle(byDecade.get(d)).map(t => t.uri))); }
              toast(`${ds.length} Jahrzehnt-Playlists gespeichert`, 'success');
            } }, 'Für jedes Jahrzehnt eine Playlist'))),
        card(h('h3', null, 'Einzelne Jahre'),
          h('p', { class: 'muted small' }, 'Tippe auf ein Jahr, um eine Playlist mit allen Songs aus diesem Jahr zu erstellen.'),
          bars([...byYear.keys()].sort((a, b) => b - a).map(y => [String(y), byYear.get(y).length]), { onClick: l => make(`📅 Songs aus ${l}`, byYear.get(+l)) })),
        card(h('h3', null, 'Eigener Zeitraum'),
          h('div', { class: 'row' }, yFrom, '–', yTo,
            h('button', { class: 'btn primary', onclick: () => {
              const a = +yFrom.value || 0;
              const b = +yTo.value || 9999;
              make(`📅 ${a || '…'}–${b === 9999 ? '…' : b}`, all.filter(t => t.year >= a && t.year <= b));
            } }, 'Playlist erstellen'))),
        res);
    } catch (e) { clear(out); showError(e); }
  }
}

// ---------- Neuerscheinungen deiner Künstler ----------
async function releases(root) {
  const days = h('select', null, [[14, 'letzte 2 Wochen'], [30, 'letzter Monat'], [60, 'letzte 2 Monate'], [90, 'letzte 3 Monate']]
    .map(([v, l]) => h('option', { value: v, selected: v === 30 }, l)));
  const withTop = h('input', { type: 'checkbox', checked: true });
  const out = h('div');
  clear(root,
    card(h('p', { class: 'muted' }, 'Sucht neue Alben und Singles von Künstlern, denen du folgst, und auf Wunsch auch von deinen meistgehörten Künstlern.'),
      h('div', { class: 'grid2' }, field('Zeitraum', days),
        h('label', { class: 'check' }, withTop, 'Auch meine Top-Künstler einbeziehen')),
      h('button', { class: 'btn primary', onclick: go }, '🔍 Suchen')),
    out);

  async function go() {
    const prog = progress();
    clear(out, card(prog.el));
    try {
      prog.set('Lade Künstler…', null);
      const artists = new Map();
      (await paginate('/me/following', { type: 'artist', limit: 50 })).forEach(a => artists.set(a.id, a));
      if (withTop.checked) for (const r of ['short_term', 'medium_term']) (await getTop('artists', r)).forEach(a => artists.set(a.id, a));
      if (!artists.size) return clear(out, card(h('p', null, 'Du folgst noch keinen Künstlern.')));
      const since = new Date(Date.now() - (+days.value) * 86400_000).toISOString().slice(0, 10);
      const found = new Map();
      let done = 0;
      const list = [...artists.values()];
      await pool(list, 4, async (a) => {
        try {
          const albums = await api(`/artists/${a.id}/albums`, { query: { include_groups: 'album,single', limit: 10, market: 'from_token' } });
          for (const al of albums?.items || []) {
            const d = al.release_date || '';
            if (d.length >= 7 && d >= since && !found.has(al.id)) found.set(al.id, al);
          }
        } catch (e) { if (e.auth) throw e; }
        prog.set(`Prüfe Künstler… ${++done}/${list.length}`, done / list.length);
      });
      // Gleiche Veröffentlichung (z. B. Single + Album) nur einmal
      const rel = [...found.values()].sort((a, b) => b.release_date.localeCompare(a.release_date));
      if (!rel.length) return clear(out, card(h('p', null, 'Keine Neuerscheinungen in diesem Zeitraum.')));
      const checks = rel.map(() => h('input', { type: 'checkbox', checked: true }));
      const res = h('div');
      clear(out,
        card(h('div', { class: 'row' }, h('h3', { class: 'grow', style: { margin: 0 } }, `${rel.length} Neuerscheinungen`),
          h('button', { class: 'btn primary', onclick: async () => {
            const ids = rel.filter((_, i) => checks[i].checked).map(a => a.id);
            if (!ids.length) return toast('Nichts ausgewählt.');
            try {
              const tracks = [];
              for (let i = 0; i < ids.length; i += 20) {
                for (const al of await albumsByIds(ids.slice(i, i + 20))) {
                  for (const t of al?.tracks?.items || []) {
                    const n = normalizeTrack({ ...t, album: { name: al.name, release_date: al.release_date, images: al.images } });
                    if (n) tracks.push(n);
                  }
                }
              }
              await saveAndShow(res, '🆕 Neuerscheinungen', tracks, 'Neue Songs deiner Künstler · Mischpult');
            } catch (e) { showError(e); }
          } }, 'Als Playlist speichern')),
          h('div', { style: { marginTop: '10px' } }, rel.map((al, i) => h('label', { class: 'check' }, checks[i], cover(pickImg(al.images), 44),
            h('div', { class: 'grow ellipsis' },
              h('div', { class: 'ellipsis' }, al.name),
              h('div', { class: 'muted small ellipsis' }, `${al.artists.map(a => a.name).join(', ')} · ${al.album_type === 'single' ? 'Single' : 'Album'} · ${al.release_date}`)))))),
        res);
    } catch (e) { clear(out); showError(e); }
  }
}
