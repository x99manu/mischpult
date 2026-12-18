// Statistiken: Top-Listen, Hör-Persönlichkeit, Jahre, Playlist-Analyse
import { getTop, getRecent, getTracks, getSources, normalizeTrack, pickImg, LIKED_ID, upsertPlaylist, replaceItems } from './data.js';
import { h, clear, card, tabs, toast, showError, progress, sourcePicker, bars, pct, fmtDur, fmtLong, cover, trackRow } from './ui.js';

const RANGES = [
  { id: 'short_term', label: 'Letzte 4 Wochen', short: '4 Wochen' },
  { id: 'medium_term', label: 'Letzte 6 Monate', short: '6 Monate' },
  { id: 'long_term', label: 'Letztes Jahr+', short: 'Langfristig' },
];
const NOW = new Date().getFullYear();

let tops = null;
async function loadTops() {
  if (tops) return tops;
  const t = {};
  await Promise.all(RANGES.flatMap(r => [
    getTop('tracks', r.id).then(x => { t['tracks_' + r.id] = x.map(tr => normalizeTrack(tr)).filter(Boolean); }),
    getTop('artists', r.id).then(x => { t['artists_' + r.id] = x; }),
  ]));
  t.recent = await getRecent().catch(() => []);
  tops = t;
  return t;
}

export function render(root) {
  tabs(root, [
    { id: 'persona', label: '🧠 Persönlichkeit', render: persona },
    { id: 'artists', label: '🎤 Top-Künstler', render: topArtists },
    { id: 'tracks', label: '🎵 Top-Songs', render: topTracks },
    { id: 'years', label: '📅 Deine Jahre', render: years },
    { id: 'analyse', label: '📋 Playlist-Analyse', render: analyse },
  ]);
}

// ---------- Kennzahlen ----------
const decadeOf = y => `${String(Math.floor(y / 10) * 10).slice(2)}er`;
const decadeLabel = y => (y >= 2000 ? `${Math.floor(y / 10) * 10}er` : decadeOf(y));

export function metrics(tracks) {
  const years = tracks.map(t => t.year).filter(Boolean).sort((a, b) => a - b);
  const median = years[Math.floor(years.length / 2)] || null;
  const decades = {};
  for (const y of years) { const d = Math.floor(y / 10) * 10; decades[d] = (decades[d] || 0) + 1; }
  const topDecade = Object.entries(decades).sort((a, b) => b[1] - a[1])[0]?.[0];
  const artistCount = new Map();
  for (const t of tracks) for (const a of t.artists.slice(0, 1)) artistCount.set(a.name, (artistCount.get(a.name) || 0) + 1);
  return {
    n: tracks.length,
    median,
    decades,
    topDecade: topDecade ? +topDecade : null,
    newShare: pct(years.filter(y => y >= NOW - 1).length, years.length),
    oldShare: pct(years.filter(y => y < NOW - 15).length, years.length),
    artists: artistCount.size,
    topArtists: [...artistCount.entries()].sort((a, b) => b[1] - a[1]),
    diversity: tracks.length ? artistCount.size / tracks.length : 0,
    explicit: pct(tracks.filter(t => t.explicit).length, tracks.length),
    avgDur: tracks.length ? tracks.reduce((s, t) => s + t.dur, 0) / tracks.length : 0,
    totalDur: tracks.reduce((s, t) => s + t.dur, 0),
  };
}

function timeTrait(m) {
  if (!m.median) return { title: '🎧 Musikmensch', text: '' };
  if (m.newShare >= 50) return { title: '📡 Trend-Radar', text: `${m.newShare} % deiner Lieblingssongs sind höchstens ein Jahr alt. Du bist bei Neuerscheinungen vorne dabei.` };
  if (m.median <= NOW - 25) return { title: '🕰️ Zeitreise-Seele', text: `Dein Herz schlägt für ältere Musik: Die meisten Songs stammen aus den ${decadeLabel(m.topDecade)}, die Hälfte ist älter als ${m.median}.` };
  if (m.median <= NOW - 12) return { title: '💿 Klassiker-Herz', text: `Du hörst gern bewährte Songs, typischerweise aus ${m.median}. Lieblingsjahrzehnt: ${decadeLabel(m.topDecade)}.` };
  return { title: '🌆 Im Hier und Jetzt', text: `Deine Musik ist überwiegend aktuell, typischerweise von ${m.median}.` };
}
function diversityTrait(m) {
  if (m.diversity >= 0.8) return { title: '🌍 Breit aufgestellt', text: `${m.artists} verschiedene Künstler bei ${m.n} Top-Songs: Du lässt dich ungern festlegen.` };
  if (m.diversity <= 0.45) return { title: '💎 Superfan-Modus', text: `Nur ${m.artists} Künstler teilen sich deine ${m.n} Top-Songs. Wenn du jemanden magst, dann richtig. Vorne: ${m.topArtists.slice(0, 2).map(a => a[0]).join(' und ')}.` };
  return { title: '⚖️ Ausgewogen', text: `${m.artists} verschiedene Künstler in deinen Top ${m.n}: eine gute Mischung aus Lieblingen und Abwechslung.` };
}
function extraTraits(m) {
  const out = [];
  if (m.explicit >= 35) out.push(`🔥 Ungefiltert: ${m.explicit} % deiner Top-Songs sind als explizit markiert.`);
  if (m.avgDur >= 290_000) out.push(`🎼 Du magst lange Stücke (Ø ${fmtDur(m.avgDur)}).`);
  else if (m.avgDur && m.avgDur <= 185_000) out.push(`⚡ Kurz und knackig: Deine Songs dauern im Schnitt nur ${fmtDur(m.avgDur)}.`);
  if (m.oldShare >= 50 && m.newShare < 50) out.push(`📼 ${m.oldShare} % deiner Lieblinge sind älter als 15 Jahre.`);
  return out;
}
function topGenres(artists) {
  const c = new Map();
  for (const a of artists) for (const g of a.genres || []) c.set(g, (c.get(g) || 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(e => e[0]);
}

// ---------- Persönlichkeit ----------
async function persona(root) {
  const prog = progress();
  clear(root, prog.el);
  prog.set('Analysiere dein Hörverhalten…', null);
  const t = await loadTops();
  const cards = [];

  // Pro Zeitraum
  for (const r of [...RANGES].reverse()) {
    const tr = t['tracks_' + r.id];
    if (!tr.length) continue;
    const m = metrics(tr);
    const a = timeTrait(m);
    const b = diversityTrait(m);
    const genres = topGenres(t['artists_' + r.id]);
    cards.push(card(
      h('div', { class: 'muted small' }, r.label),
      h('div', { class: 'persona' }, `${a.title} · ${b.title}`),
      genres.length ? h('div', null, genres.map(g => h('span', { class: 'badge' }, g))) : null,
      h('p', null, a.text), h('p', null, b.text),
      extraTraits(m).map(x => h('p', null, x)),
      h('details', null, h('summary', { class: 'muted small' }, 'Jahrzehnte ansehen'),
        bars(Object.entries(m.decades).sort().map(([d, n]) => [decadeLabel(+d), n])))));
  }

  // Entwicklung
  const ids = r => new Set(t['artists_' + r].map(a => a.id));
  const short = ids('short_term');
  const medium = ids('medium_term');
  const long = ids('long_term');
  const loyalty = pct([...short].filter(id => long.has(id)).length, short.size);
  const newcomers = t.artists_short_term.filter(a => !long.has(a.id) && !medium.has(a.id)).slice(0, 6);
  const faded = t.artists_long_term.filter(a => !short.has(a.id) && !medium.has(a.id)).slice(0, 6);
  const mS = metrics(t.tracks_short_term);
  const mL = metrics(t.tracks_long_term);
  const evo = [];
  if (short.size && long.size) {
    evo.push(loyalty >= 50
      ? `🫶 Treue Seele: ${loyalty} % deiner aktuellen Lieblingskünstler begleiten dich schon lange.`
      : loyalty <= 20
        ? `🧭 Entdecker-Phase: Nur ${loyalty} % deiner aktuellen Lieblinge gehörten schon früher zu deinen Top-Künstlern.`
        : `🔄 ${loyalty} % deiner aktuellen Lieblingskünstler hörst du schon länger, der Rest ist neu dazugekommen.`);
  }
  if (mS.median && mL.median && Math.abs(mS.median - mL.median) >= 3) {
    evo.push(mS.median > mL.median
      ? `⏩ Du hörst gerade neuere Musik als früher (typisches Jahr ${mL.median} → ${mS.median}).`
      : `⏪ Gerade bist du nostalgisch: Deine aktuellen Songs sind älter als sonst (typisches Jahr ${mL.median} → ${mS.median}).`);
  }
  const artistChips = list => h('div', { class: 'row' }, list.map(a =>
    h('div', { class: 'row nowrap', style: { gap: '6px' } }, a.images?.length ? h('img', { class: 'artist-img', src: pickImg(a.images), style: { width: '28px', height: '28px' } }) : null, h('span', { class: 'small' }, a.name))));

  // Tageszeit aus den letzten 50 Songs
  const hours = new Array(24).fill(0);
  for (const r of t.recent) hours[new Date(r.played_at).getHours()]++;
  const parts = [['Nachts (0–6)', 0, 6], ['Morgens (6–12)', 6, 12], ['Nachmittags (12–18)', 12, 18], ['Abends (18–24)', 18, 24]]
    .map(([l, a, b]) => [l, hours.slice(a, b).reduce((s, x) => s + x, 0)]);
  const peak = [...parts].sort((a, b) => b[1] - a[1])[0];

  clear(root,
    card(
      h('h3', null, '📈 Deine Entwicklung'),
      evo.map(x => h('p', null, x)),
      newcomers.length ? [h('h4', null, 'Neu in deinem Leben'), artistChips(newcomers)] : null,
      faded.length ? [h('h4', { style: { marginTop: '14px' } }, 'Früher oft gehört, gerade seltener'), artistChips(faded)] : null),
    cards,
    t.recent.length ? card(h('h3', null, '🕐 Wann du hörst'),
      h('p', null, `Von deinen letzten ${t.recent.length} Songs liefen die meisten ${peak[0].split(' ')[0].toLowerCase()}.`),
      bars(parts)) : null,
    h('p', { class: 'muted small' }, 'Grundlage sind deine Top 50 Songs und Künstler je Zeitraum sowie deine zuletzt gehörten Songs. Spotify stellt keine Daten zu Tempo oder Stimmung mehr bereit.'));
}

// ---------- Top-Listen ----------
function rangeSwitch(onChange) {
  let current = sessionStorage.getItem('mp_range') || 'short_term';
  const bar = h('div', { class: 'tabs' });
  const draw = () => clear(bar, RANGES.map(r => h('button', { class: r.id === current ? 'active' : '', onclick: () => { current = r.id; sessionStorage.setItem('mp_range', current); draw(); onChange(current); } }, r.label)));
  draw();
  return { el: bar, get: () => current };
}

async function topArtists(root) {
  const t = await loadTops();
  const list = h('div');
  const sw = rangeSwitch(r => draw(r));
  const draw = r => clear(list, card(t['artists_' + r].map((a, i) =>
    h('div', { class: 'track' }, h('span', { class: 'rank' }, i + 1),
      a.images?.length ? h('img', { class: 'artist-img', src: pickImg(a.images), alt: '' }) : h('div', { class: 'artist-img cover ph' }, '♪'),
      h('div', { class: 'grow ellipsis' }, h('div', null, a.name), a.genres?.length ? h('div', { class: 'muted small ellipsis' }, a.genres.slice(0, 3).join(', ')) : null)))));
  clear(root, sw.el, list);
  draw(sw.get());
}

async function topTracks(root) {
  const t = await loadTops();
  const list = h('div');
  const sw = rangeSwitch(r => draw(r));
  const draw = r => {
    const tr = t['tracks_' + r];
    const label = RANGES.find(x => x.id === r).short;
    clear(list,
      h('div', { class: 'row', style: { marginBottom: '12px' } },
        h('span', { class: 'muted grow' }, `${tr.length} Songs · ${fmtLong(tr.reduce((s, x) => s + x.dur, 0))}`),
        h('button', { class: 'btn small', onclick: async (e) => {
          e.target.disabled = true;
          try {
            const name = `🏆 Meine Top ${tr.length} – ${label}`;
            const id = await upsertPlaylist(name, 'Erstellt mit Mischpult');
            await replaceItems(id, tr.map(x => x.uri));
            toast(`„${name}“ gespeichert`, 'success');
          } catch (err) { showError(err); } finally { e.target.disabled = false; }
        } }, 'Als Playlist speichern')),
      card(tr.map((x, i) => h('div', { class: 'row nowrap' }, h('span', { class: 'rank' }, i + 1), h('div', { class: 'grow' }, trackRow(x))))));
  };
  clear(root, sw.el, list);
  draw(sw.get());
}

// ---------- Deine Jahre (nach dem Zeitpunkt, an dem du Songs geliked hast) ----------
async function years(root) {
  const prog = progress();
  clear(root, prog.el);
  const liked = await getTracks({ id: LIKED_ID }, { onProgress: (n, total) => prog.set(`Lade Lieblingssongs… ${n}/${total}`, n / total) });
  const groups = new Map();
  for (const t of liked) {
    const y = t.added ? new Date(t.added).getFullYear() : null;
    if (y) (groups.get(y) || groups.set(y, []).get(y)).push(t);
  }
  const ys = [...groups.keys()].sort((a, b) => b - a);
  if (!ys.length) return clear(root, card(h('p', null, 'Keine Lieblingssongs gefunden.')));

  clear(root,
    card(h('h3', null, 'Gelikte Songs pro Jahr'),
      h('p', { class: 'muted small' }, 'So hat sich dein Geschmack verändert: Jedes Jahr zeigt, was du in diesem Jahr neu zu deinen Lieblingssongs hinzugefügt hast.'),
      bars([...ys].reverse().map(y => [String(y), groups.get(y).length]))),
    ys.map(y => {
      const tr = groups.get(y);
      const m = metrics(tr);
      const tt = timeTrait(m);
      const first = [...tr].sort((a, b) => a.added.localeCompare(b.added))[0];
      return card(
        h('div', { class: 'row' }, h('h3', { class: 'grow', style: { margin: 0 } }, String(y)), h('span', { class: 'badge' }, `${tr.length} Songs`)),
        h('div', { class: 'persona', style: { fontSize: '1.05rem', marginTop: '6px' } }, `${tt.title} · ${diversityTrait(m).title}`),
        h('p', { class: 'small' }, 'Top-Künstler: ', m.topArtists.slice(0, 5).map(([n, c]) => `${n} (${c})`).join(', ')),
        m.median ? h('p', { class: 'small muted' }, `Typisches Erscheinungsjahr: ${m.median} · Lieblingsjahrzehnt: ${decadeLabel(m.topDecade)} · ${m.newShare} % brandneu`) : null,
        first ? h('p', { class: 'small muted' }, `Dein erster Like ${y}: „${first.name}“ von ${first.artists[0]?.name}`) : null);
    }));
}

// ---------- Playlist-Analyse ----------
async function analyse(root) {
  const sources = await getSources();
  const picker = sourcePicker(sources);
  const out = h('div');
  clear(root,
    card(h('p', { class: 'muted' }, 'Wähle eine oder mehrere Playlists. Bei mehreren siehst du auch, wie stark sie sich überschneiden.'),
      picker.el,
      h('div', { class: 'row', style: { marginTop: '12px' } }, h('button', { class: 'btn primary', onclick: run }, 'Analysieren'))),
    out);

  async function run() {
    const chosen = sources.filter(s => picker.ids().includes(s.id));
    if (!chosen.length) return toast('Wähle mindestens eine Playlist.', 'error');
    const prog = progress();
    clear(out, card(prog.el));
    try {
      const data = [];
      for (const [i, s] of chosen.entries()) {
        prog.set(`Lade ${s.name}…`, i / chosen.length);
        data.push({ s, tr: await getTracks(s) });
      }
      const blocks = data.map(({ s, tr }) => {
        const m = metrics(tr);
        const sorted = tr.filter(t => t.year).sort((a, b) => a.date.localeCompare(b.date));
        return card(
          h('h3', null, s.name),
          h('div', { class: 'grid3' },
            stat(m.n, 'Songs'), stat(fmtLong(m.totalDur), 'Gesamtdauer'), stat(m.artists, 'Künstler'),
            stat(m.median || '–', 'Typisches Jahr'), stat(`${m.explicit} %`, 'Explizit'), stat(fmtDur(m.avgDur), 'Ø Songlänge')),
          h('div', { class: 'grid2', style: { marginTop: '16px' } },
            h('div', null, h('h4', null, 'Jahrzehnte'), bars(Object.entries(m.decades).sort().map(([d, n]) => [decadeLabel(+d), n]))),
            h('div', null, h('h4', null, 'Meiste Songs von'), bars(m.topArtists.slice(0, 8)))),
          sorted.length ? h('p', { class: 'small muted', style: { marginTop: '12px' } },
            `Ältester Song: „${sorted[0].name}“ (${sorted[0].year}) · Neuester: „${sorted.at(-1).name}“ (${sorted.at(-1).year})`) : null);
      });
      let overlap = null;
      if (data.length > 1) {
        const sets = data.map(d => new Set(d.tr.map(t => t.id)));
        overlap = card(h('h3', null, 'Überschneidungen'),
          h('p', { class: 'muted small' }, 'Wie viel Prozent der kleineren Playlist auch in der anderen steckt.'),
          h('div', { style: { overflowX: 'auto' } }, h('table', { class: 'small', style: { borderCollapse: 'collapse', width: '100%' } },
            h('tr', null, h('th'), data.map(d => h('th', { style: { padding: '6px', textAlign: 'left' } }, d.s.name.slice(0, 18)))),
            data.map((d, i) => h('tr', null, h('th', { style: { padding: '6px', textAlign: 'left' } }, d.s.name.slice(0, 18)),
              data.map((_, j) => {
                if (i === j) return h('td', { style: { padding: '6px' } }, '–');
                const common = [...sets[i]].filter(x => sets[j].has(x)).length;
                return h('td', { style: { padding: '6px' } }, `${pct(common, Math.min(sets[i].size, sets[j].size))} % (${common})`);
              }))))));
      }
      clear(out, overlap, blocks);
    } catch (e) { clear(out); showError(e); }
  }
}
const stat = (v, l) => h('div', { class: 'stat' }, h('div', { class: 'v' }, String(v)), h('div', { class: 'l' }, l));
