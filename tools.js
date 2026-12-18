// Aufräumen: Duplikate und nicht mehr verfügbare Songs finden und entfernen
import { getSources, getTracks, forgetTracks, removeUris, addItems, songKey, artistNames, invalidatePlaylists } from './data.js';
import { h, clear, card, tabs, toast, showError, confirmDialog, progress, sourcePicker, cover } from './ui.js';

export function render(root) {
  tabs(root, [
    { id: 'dupes', label: '👯 Duplikate', render: dupes },
    { id: 'dead', label: '🚫 Nicht verfügbare Songs', render: dead },
  ]);
}

async function pickAndScan(root, intro, scan) {
  const sources = await getSources({ ownOnly: true, includeLiked: false });
  const picker = sourcePicker(sources);
  const out = h('div');
  clear(root,
    card(h('p', { class: 'muted' }, intro),
      h('div', { class: 'row', style: { marginBottom: '6px' } },
        h('button', { class: 'btn small', onclick: () => picker.selectAll(true) }, 'Alle auswählen'),
        h('button', { class: 'btn small ghost', onclick: () => picker.selectAll(false) }, 'Keine')),
      picker.el,
      h('div', { class: 'row', style: { marginTop: '12px' } },
        h('button', { class: 'btn primary', onclick: async () => {
          const ids = picker.ids();
          if (!ids.length) return toast('Wähle mindestens eine Playlist.', 'error');
          const prog = progress();
          clear(out, card(prog.el));
          try {
            const chosen = sources.filter(s => ids.includes(s.id));
            const loaded = [];
            for (const [i, s] of chosen.entries()) {
              prog.set(`Lade ${s.name}… (${i + 1}/${chosen.length})`, i / chosen.length);
              try { loaded.push({ src: s, tracks: await getTracks(s, { force: true }) }); } catch (e) { if (e.auth) throw e; }
            }
            await scan(out, loaded);
          } catch (e) { clear(out); showError(e); }
        } }, 'Durchsuchen'))),
    out);
}

// ---------- Duplikate ----------
function dupes(root) {
  return pickAndScan(root,
    'Findet Songs, die mehrfach in derselben Playlist stehen, auch in anderen Versionen (z. B. Remaster oder Single- und Albumversion). Du entscheidest, was entfernt wird.',
    (out, loaded) => {
      const results = [];
      for (const { src, tracks } of loaded) {
        const byUri = new Map();
        for (const t of tracks) (byUri.get(t.uri) || byUri.set(t.uri, []).get(t.uri)).push(t);
        const exact = [...byUri.values()].filter(g => g.length > 1);
        // gleiche Songs mit anderer ID
        const byKey = new Map();
        for (const g of byUri.values()) { const k = songKey(g[0]); (byKey.get(k) || byKey.set(k, []).get(k)).push(g[0]); }
        const similar = [...byKey.values()].filter(g => g.length > 1);
        if (exact.length || similar.length) results.push({ src, exact, similar, byUri });
      }
      if (!results.length) return clear(out, card(h('h3', null, 'Keine Duplikate gefunden 🎉')));

      const blocks = results.map(r => {
        const exactChecks = r.exact.map(g => {
          const cb = h('input', { type: 'checkbox', checked: true });
          cb._group = g;
          return { cb, row: h('label', { class: 'check' }, cb, cover(g[0].img, 32),
            h('div', { class: 'grow ellipsis' }, h('div', { class: 'ellipsis' }, g[0].name), h('div', { class: 'muted small' }, artistNames(g[0]))),
            h('span', { class: 'badge' }, `${g.length}× → 1×`)) };
        });
        const simChecks = r.similar.map(g => {
          // ältester Eintrag bleibt standardmäßig
          const sorted = [...g].sort((a, b) => (a.added || '').localeCompare(b.added || '') || a.pos - b.pos);
          return h('div', { class: 'card', style: { padding: '10px', margin: '8px 0' } },
            h('div', { class: 'muted small' }, 'Gleicher Song, verschiedene Versionen. Häkchen = entfernen:'),
            sorted.map((t, i) => {
              const cb = h('input', { type: 'checkbox', checked: i > 0 });
              cb._uri = t.uri;
              cb.className = 'sim';
              return h('label', { class: 'check' }, cb, cover(t.img, 28),
                h('div', { class: 'grow ellipsis' }, h('div', { class: 'ellipsis' }, t.name), h('div', { class: 'muted small ellipsis' }, `${t.album} · ${t.year || '?'}`)));
            }));
        });
        const btn = h('button', { class: 'btn danger', onclick: () => apply(r, exactChecks, block, btn) }, 'Ausgewählte entfernen');
        const block = card(
          h('h3', null, r.src.name),
          r.exact.length ? h('div', null, h('h4', null, 'Mehrfach vorhanden'), exactChecks.map(e => e.row)) : null,
          r.similar.length ? h('div', null, h('h4', null, 'Andere Versionen'), simChecks) : null,
          h('div', { class: 'row end' }, btn));
        return block;
      });
      clear(out, blocks);
    });
}

async function apply(r, exactChecks, block, btn) {
  const groups = exactChecks.filter(e => e.cb.checked).map(e => e.cb._group);
  const full = [...block.querySelectorAll('input.sim')].filter(c => c.checked).map(c => c._uri);
  const n = groups.reduce((s, g) => s + g.length - 1, 0) + full.reduce((s, u) => s + (r.byUri.get(u)?.length || 1), 0);
  if (!n) return toast('Nichts ausgewählt.');
  if (!await confirmDialog('Duplikate entfernen?', `${n} Einträge werden aus „${r.src.name}“ entfernt. Das kannst du in Spotify nicht automatisch rückgängig machen.`, 'Entfernen', true)) return;
  btn.disabled = true;
  btn.textContent = 'Entferne…';
  try {
    const removedPos = [];
    const fullSet = new Set(full);
    if (full.length) {
      await removeUris(r.src.id, full);
      for (const u of full) for (const t of r.byUri.get(u) || []) removedPos.push(t.pos);
    }
    // Für exakte Duplikate: alle Vorkommen entfernen und einmal an der ersten Stelle wieder einfügen
    for (const g of groups) {
      if (fullSet.has(g[0].uri)) continue;
      const first = Math.min(...g.map(t => t.pos));
      const before = removedPos.filter(p => p < first).length;
      await removeUris(r.src.id, [g[0].uri]);
      await addItems(r.src.id, [g[0].uri], first - before);
      for (const t of g) if (t.pos !== first) removedPos.push(t.pos);
    }
    forgetTracks(r.src);
    invalidatePlaylists();
    clear(block, h('h3', null, r.src.name), h('p', null, `✅ ${n} Einträge entfernt.`));
  } catch (e) {
    btn.disabled = false;
    btn.textContent = 'Ausgewählte entfernen';
    showError(e);
  }
}

// ---------- Nicht verfügbare Songs ----------
function dead(root) {
  return pickAndScan(root,
    'Findet Songs, die in deinem Land nicht mehr abspielbar sind (in Spotify ausgegraut), zum Beispiel weil sie entfernt wurden.',
    (out, loaded) => {
      const results = loaded.map(({ src, tracks }) => ({ src, dead: tracks.filter(t => !t.playable) })).filter(r => r.dead.length);
      if (!results.length) return clear(out, card(h('h3', null, 'Alle Songs sind abspielbar 🎉')));
      clear(out, results.map(r => {
        const checks = r.dead.map(t => { const cb = h('input', { type: 'checkbox', checked: true }); cb._uri = t.uri; return cb; });
        const btn = h('button', { class: 'btn danger', onclick: async () => {
          const uris = [...new Set(checks.filter(c => c.checked).map(c => c._uri))];
          if (!uris.length) return;
          if (!await confirmDialog('Songs entfernen?', `${uris.length} nicht verfügbare Songs werden aus „${r.src.name}“ entfernt.`, 'Entfernen', true)) return;
          btn.disabled = true;
          try {
            await removeUris(r.src.id, uris);
            forgetTracks(r.src);
            invalidatePlaylists();
            clear(block, h('h3', null, r.src.name), h('p', null, `✅ ${uris.length} Songs entfernt.`));
          } catch (e) { btn.disabled = false; showError(e); }
        } }, 'Ausgewählte entfernen');
        const block = card(h('h3', null, `${r.src.name} (${r.dead.length})`),
          r.dead.map((t, i) => h('label', { class: 'check' }, checks[i], cover(t.img, 32),
            h('div', { class: 'grow ellipsis' }, h('div', { class: 'ellipsis' }, t.name), h('div', { class: 'muted small' }, artistNames(t))))),
          h('div', { class: 'row end' }, btn));
        return block;
      }));
    });
}
