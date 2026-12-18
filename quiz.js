// Song-Quiz: Ausschnitte deiner Songs erraten – von leicht bis „Wahnsinn“ (1 Sekunde)
import { getSources, loadSources, getTop, normalizeTrack, artistNames, upsertPlaylist, replaceItems } from './data.js';
import { sleep } from './api.js';
import { h, clear, card, field, toast, showError, progress, sourcePicker, segmented, shuffle, cover } from './ui.js';
import { play, pause, resume, chooseDevice, currentlyPlaying } from './player.js';

const LEVELS = [
  { value: 'easy', label: '😌 Leicht', secs: 15, mult: 1 },
  { value: 'normal', label: '🙂 Normal', secs: 8, mult: 1.5 },
  { value: 'hard', label: '😬 Schwer', secs: 4, mult: 2 },
  { value: 'extreme', label: '🔥 Extrem', secs: 2, mult: 3 },
  { value: 'insane', label: '💀 Wahnsinn', secs: 1, mult: 4 },
].map(l => ({ ...l, sub: `${l.secs} Sek.` }));
const ASK = [
  { value: 'title', label: '🎵 Titel' },
  { value: 'artist', label: '🎤 Künstler' },
  { value: 'year', label: '📅 Jahr' },
  { value: 'mixed', label: '🎲 Gemischt' },
];
const MODES = [
  { value: 'classic', label: '🎯 Klassisch', sub: 'feste Runden' },
  { value: 'survival', label: '❤️ Survival', sub: '3 Leben' },
  { value: 'speed', label: '⚡ Zeitdruck', sub: 'Countdown' },
];
const TOP_ID = 'top';
const SETTINGS_KEY = 'mp_quiz_settings';
const NOW_YEAR = new Date().getFullYear();
const DEFAULT_SETTINGS = { level: 'normal', ask: 'title', mode: 'classic', rounds: 10, typed: false, where: 'random', players: [], sources: [{ id: TOP_ID }] };

let stopCurrent = null; // beendet ein laufendes Spiel (z. B. beim Seitenwechsel)
export function leave() { stopCurrent?.(); stopCurrent = null; }

const loadSettings = () => { try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY)) }; } catch { return { ...DEFAULT_SETTINGS }; } };
const recordKey = s => `mp_quiz_rec_${s.mode}_${s.level}_${s.ask}${s.typed ? '_t' : ''}`;

// ---------- Antworten vergleichen (für den Eintipp-Modus) ----------
export function norm(s) {
  return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/\s[-–]\s.*$/, '').replace(/\b(feat|ft)\.?\s.*$/, '')
    .replace(/&/g, ' and ').replace(/[^a-z0-9ß]+/g, ' ').replace(/^the\s/, '').trim();
}
function lev(a, b) {
  const m = a.length, n = b.length;
  if (!m || !n) return m || n;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
export function textMatches(input, answers) {
  const b = norm(input);
  if (!b) return false;
  return answers.some(ans => {
    const a = norm(ans);
    if (!a) return false;
    if (a === b) return true;
    if (a.length >= 4 && a.includes(b) && b.length >= a.length * 0.6) return true;
    return 1 - lev(a, b) / Math.max(a.length, b.length) >= 0.8;
  });
}

// ---------- Startseite ----------
export async function render(root) {
  leave();
  const s = loadSettings();
  const sources = [{ id: TOP_ID, name: '🏆 Meine meistgehörten Songs', own: true, total: null, hint: 'Top-Songs aus allen Zeiträumen' }, ...await getSources()];
  const picker = sourcePicker(sources, { selected: s.sources });
  const level = segmented(LEVELS, s.level);
  const ask = segmented(ASK, s.ask);
  const rounds = h('select', null, [5, 10, 15, 20, 30].map(n => h('option', { value: n, selected: n === s.rounds }, `${n} Runden`)));
  const mode = segmented(MODES, s.mode, v => rounds.classList.toggle('hidden', v === 'survival'));
  rounds.classList.toggle('hidden', s.mode === 'survival');
  const typed = segmented([{ value: false, label: '4 Antworten' }, { value: true, label: '⌨️ Selbst eintippen', sub: 'Punkte ×2' }], s.typed);
  const where = segmented([{ value: 'random', label: '🎲 Irgendwo im Song' }, { value: 'intro', label: '⏮ Ganz am Anfang' }], s.where);

  // Mitspieler
  let players = [...s.players];
  const chips = h('div', { class: 'chips' });
  const nameIn = h('input', { type: 'text', placeholder: 'Name', maxlength: 20, style: { width: '140px' } });
  const addPlayer = () => {
    const n = nameIn.value.trim();
    if (!n) return;
    if (players.length >= 8) return toast('Maximal 8 Spieler.');
    players.push(n);
    nameIn.value = '';
    drawPlayers();
  };
  nameIn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addPlayer(); } });
  const drawPlayers = () => clear(chips, players.length
    ? players.map((p, i) => h('span', { class: 'chip' }, p, h('button', { type: 'button', onclick: () => { players.splice(i, 1); drawPlayers(); } }, '✕')))
    : h('span', { class: 'muted small' }, 'Du spielst allein. Für mehrere Spieler Namen hinzufügen, dann wird reihum geraten.'));
  drawPlayers();

  const rec = +localStorage.getItem(recordKey(s)) || 0;

  async function start() {
    const settings = {
      level: level.get(), ask: ask.get(), mode: mode.get(), rounds: +rounds.value,
      typed: typed.get(), where: where.get(), players: [...players], sources: picker.get(),
    };
    if (!settings.sources.length) return toast('Wähle aus, aus welchen Songs gefragt wird.', 'error');
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    const prog = progress();
    clear(root, card(h('h3', null, '🎯 Quiz wird vorbereitet'), prog.el));
    try {
      const tracks = await loadQuizTracks(sources, settings.sources.map(x => x.id), prog);
      prog.set('Suche dein Spotify-Gerät…', null);
      const device = await chooseDevice();
      if (!device) return render(root);
      game(root, settings, tracks, device);
    } catch (e) { showError(e); render(root); }
  }

  clear(root,
    h('div', { class: 'quiz-hero' },
      h('h1', null, '🎯 Song-Quiz'),
      h('p', { class: 'muted' }, 'Ein Ausschnitt läuft auf deinem Spotify-Gerät. Errate ihn, je schneller, desto mehr Punkte.'),
      rec ? h('span', { class: 'badge' }, `🏅 Rekord mit diesen Einstellungen: ${rec}`) : null),
    card(
      field('Wie viel hörst du?', level.el),
      field('Was wird gefragt?', ask.el),
      h('div', { class: 'field' }, h('span', null, 'Spielmodus'), mode.el, rounds)),
    card(
      h('div', { class: 'field' }, h('span', null, 'Spieler'), chips,
        h('div', { class: 'row' }, nameIn, h('button', { type: 'button', class: 'btn small', onclick: addPlayer }, '+ Spieler')))),
    card(
      h('div', { class: 'field' }, h('span', null, 'Aus welchen Songs?'), picker.el),
      h('details', { class: 'options' }, h('summary', null, '⚙️ Mehr Optionen'),
        h('div', { class: 'stack', style: { marginTop: '14px' } },
          field('Antworten', typed.el, 'Beim Eintippen sind kleine Tippfehler erlaubt.'),
          field('Welche Stelle?', where.el)))),
    h('button', { class: 'btn primary big wide', onclick: start }, '🎯 Quiz starten'),
    h('p', { class: 'muted small', style: { marginTop: '14px' } },
      'Tipps: Spiel auf einem Lautsprecher oder leg das Handy umgedreht hin, damit du den Titel nicht siehst. Für Extrem und Wahnsinn in Spotify unter Einstellungen → Wiedergabe „Crossfade“ ausschalten. Tastatur: 1–4 antworten, R nochmal hören, Enter weiter.'));
}

async function loadQuizTracks(sources, ids, prog) {
  let tracks = [];
  if (ids.includes(TOP_ID)) {
    prog.set('Lade deine meistgehörten Songs…', null);
    for (const r of ['short_term', 'medium_term', 'long_term']) tracks.push(...(await getTop('tracks', r)).map(t => normalizeTrack(t)).filter(Boolean));
  }
  const chosen = sources.filter(s => s.id !== TOP_ID && ids.includes(s.id));
  if (chosen.length) {
    const { tracks: m } = await loadSources(chosen, (d, n, nm) => prog.set(`Lade ${nm}… (${d}/${n})`, d / n));
    tracks.push(...[...m.values()].flat());
  }
  const seen = new Set();
  tracks = tracks.filter(t => t.playable && t.dur > 30_000 && !seen.has(t.id) && seen.add(t.id));
  if (tracks.length < 4 || new Set(tracks.map(t => t.artists[0]?.name)).size < 4) {
    throw new Error('Zu wenige Songs oder Künstler für ein Quiz. Wähle mehr Playlists aus.');
  }
  return tracks;
}

// ---------- Spiel ----------
function game(root, s, allTracks, device) {
  const lvl = LEVELS.find(l => l.value === s.level);
  const multi = s.players.length > 1;
  const players = (s.players.length ? s.players : ['Du']).map(name => ({ name, score: 0, lives: 3, streak: 0, best: 0, right: 0, played: 0 }));
  const deck = shuffle(allTracks);
  const total = s.mode === 'survival' ? Infinity : s.rounds * players.length;
  const answerWindow = Math.max(10, lvl.secs + 6) * 1000;
  const history = [];
  let round = 0;
  let turn = -1;
  let alive = true;

  // Wiedergabe-Steuerung
  let token = 0;
  let pauseTimer = null;
  let countdown = null;
  const stopAudio = () => { token++; clearTimeout(pauseTimer); pause(device.id); };
  stopCurrent = () => { alive = false; clearInterval(countdown); stopAudio(); document.removeEventListener('keydown', onKey); };

  let keyHandler = null;
  const onKey = e => { if (!root.isConnected) return stopCurrent(); if (e.target.tagName === 'INPUT' && e.key !== 'Enter') return; keyHandler?.(e); };
  document.addEventListener('keydown', onKey);

  const nextPlayer = () => {
    for (let i = 1; i <= players.length; i++) {
      const p = players[(turn + i) % players.length];
      if (s.mode !== 'survival' || p.lives > 0) { turn = (turn + i) % players.length; return p; }
    }
    return null;
  };

  function next() {
    if (!alive) return;
    if (!root.isConnected) return stopCurrent();
    const p = nextPlayer();
    if (!p || round >= total || round >= deck.length) return finish();
    const t = deck[round++];
    const kinds = ['title', 'artist', 'year'];
    let kind = s.ask === 'mixed' ? kinds[Math.floor(Math.random() * 3)] : s.ask;
    if (kind === 'year' && !t.year) kind = 'title';
    question(p, t, kind);
  }

  function makeOptions(t, kind) {
    if (kind === 'year') {
      const opts = new Set([t.year]);
      const deltas = shuffle([-8, -6, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6, 8]);
      for (const d of deltas) { const y = t.year + d; if (y <= NOW_YEAR && y >= 1900) opts.add(y); if (opts.size === 4) break; }
      return shuffle([...opts]).map(String);
    }
    const ans = x => (kind === 'title' ? x.name : x.artists[0]?.name);
    const right = ans(t);
    const used = new Set([norm(right)]);
    const wrong = [];
    // beim Titel gern ein anderer Song desselben Künstlers – macht es schwerer
    if (kind === 'title') {
      const same = shuffle(allTracks.filter(x => x.id !== t.id && x.artists[0]?.id === t.artists[0]?.id));
      if (same[0] && !used.has(norm(same[0].name))) { wrong.push(same[0].name); used.add(norm(same[0].name)); }
    }
    for (const x of shuffle(allTracks)) {
      if (wrong.length >= 3) break;
      const a = ans(x);
      if (a && !used.has(norm(a))) { wrong.push(a); used.add(norm(a)); }
    }
    return shuffle([right, ...wrong]);
  }

  function question(p, t, kind) {
    const start = s.where === 'intro' ? 0 : Math.floor(t.dur * (0.25 + Math.random() * 0.4));
    const right = kind === 'year' ? String(t.year) : kind === 'title' ? t.name : t.artists[0]?.name;
    let snippet = lvl.secs;
    let replays = 0;
    let extras = 0;
    let t0 = 0;
    let answered = false;

    const note = h('div', { class: 'muted small', style: { minHeight: '1.4em' } }, 'Lädt…');
    const wave = h('div', { class: 'wave' }, Array.from({ length: 5 }, () => h('i')));
    const timeBar = h('div', { class: 'bar-fill', style: { width: '100%' } });
    const reveal = h('div');

    async function playSnippet() {
      const my = ++token;
      clearTimeout(pauseTimer);
      wave.classList.add('on');
      note.textContent = 'Hör genau hin…';
      try {
        await play({ uris: [t.uri], position_ms: start }, { device, shuffleOff: false });
      } catch (e) { wave.classList.remove('on'); note.textContent = ''; showError(e); return; }
      // warten, bis der Song wirklich läuft, damit auch 1 Sekunde genau 1 Sekunde ist
      // höchstens ~12 Abfragen, damit Spotify nicht bremst
      let offset = 0;
      let confirmed = false;
      const sent = Date.now();
      await sleep(250);
      for (let i = 0; i < 12 && my === token; i++) {
        let st;
        try { st = await currentlyPlaying(); } catch { break; }
        if (st?.is_playing && (st.item?.id === t.id || st.item?.name === t.name)) {
          offset = Math.max(0, (st.progress_ms ?? start) - start);
          confirmed = true;
          break;
        }
        await sleep(300);
      }
      if (!confirmed) offset = Math.max(0, Date.now() - sent - 700); // Schätzung, falls Spotify nicht antwortet
      if (my !== token) return;
      if (!t0) { t0 = Date.now() - offset; startCountdown(); }
      pauseTimer = setTimeout(() => {
        if (my !== token) return;
        pause(device.id);
        wave.classList.remove('on');
        note.textContent = answered ? '' : 'Und? Was war das?';
      }, Math.max(0, snippet * 1000 - offset));
    }

    function startCountdown() {
      if (s.mode !== 'speed') return;
      clearInterval(countdown);
      countdown = setInterval(() => {
        const left = answerWindow - (Date.now() - t0);
        timeBar.style.width = `${Math.max(0, (left / answerWindow) * 100)}%`;
        if (left <= 0) { clearInterval(countdown); finishAnswer(null, false, '⏰ Zeit abgelaufen!'); }
      }, 100);
    }

    function points(close) {
      const secs = t0 ? (Date.now() - t0) / 1000 : 15;
      const speed = Math.max(0, 1 - secs / 15) * 50;
      let pts = (100 + speed) * lvl.mult * (s.typed ? 2 : 1) * 0.85 ** replays * 0.75 ** extras;
      if (close) pts *= 0.5;
      if (p.streak >= 2) pts += 25 * Math.min(p.streak - 1, 4) * lvl.mult;
      return Math.round(pts);
    }

    function finishAnswer(given, ok, headline, close = false) {
      if (answered) return;
      answered = true;
      clearInterval(countdown);
      stopAudio();
      wave.classList.remove('on');
      note.textContent = '';
      p.played++;
      let gained = 0;
      if (ok) {
        p.streak++;
        gained = points(close);
        p.score += gained;
        p.right++;
        p.best = Math.max(p.best, p.streak);
      } else {
        p.streak = 0;
        if (s.mode === 'survival') p.lives--;
      }
      history.push({ t, ok, player: p.name, gained, kind });
      for (const b of answerBox.querySelectorAll('button[data-answer]')) {
        b.disabled = true;
        if (b.dataset.answer === right) b.classList.add('right');
        else if (b.dataset.answer === given) b.classList.add('wrong');
      }
      for (const el of answerBox.querySelectorAll('input, .typed-actions button')) el.disabled = true;
      scoreBadge.textContent = `${p.score} Punkte`;
      const nextBtn = h('button', { class: 'btn primary', onclick: () => next() }, (round >= total || round >= deck.length || (s.mode === 'survival' && players.every(x => x.lives <= 0))) ? 'Ergebnis ansehen' : 'Weiter →');
      clear(reveal, h('div', { class: 'reveal ' + (ok ? 'ok' : 'bad') },
        h('div', { class: 'reveal-head' }, headline || (ok ? (close ? '👌 Knapp, halbe Punkte!' : p.streak >= 3 ? `🔥 Richtig! ${p.streak} in Folge` : '✅ Richtig!') : '❌ Leider falsch'),
          gained ? h('span', { class: 'plus' }, `+${gained}`) : null),
        h('div', { class: 'track' }, cover(t.img, 72),
          h('div', { class: 'grow' },
            h('div', { class: 'big-name' }, t.name),
            h('div', { class: 'muted' }, artistNames(t)),
            h('div', { class: 'muted small' }, `${t.album}${t.year ? ' · ' + t.year : ''}`))),
        s.mode === 'survival' && p.lives <= 0 ? h('p', null, multi ? `💔 ${p.name} ist raus!` : '💔 Keine Leben mehr!') : null,
        h('div', { class: 'row' }, nextBtn,
          h('button', { class: 'btn', onclick: () => resume(device.id).catch(showError) }, '▶ Weiterhören'))));
      nextBtn.focus();
      keyHandler = e => { if (e.key === 'Enter') { e.preventDefault(); next(); } };
    }

    // Antwortbereich
    const answerBox = h('div');
    if (s.typed) {
      const input = h('input', { type: kind === 'year' ? 'number' : 'text', placeholder: kind === 'year' ? 'Jahr, z. B. 1999' : kind === 'title' ? 'Songtitel…' : 'Künstler…', class: 'typed', autocomplete: 'off', autocapitalize: 'off', spellcheck: false });
      const check = () => {
        const v = input.value.trim();
        if (!v) return;
        if (kind === 'year') {
          const d = Math.abs(+v - t.year);
          finishAnswer(v, d <= 1, null, d === 1);
        } else {
          const answers = kind === 'title' ? [t.name] : t.artists.map(a => a.name);
          finishAnswer(v, textMatches(v, answers));
        }
      };
      input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); check(); } });
      clear(answerBox, input, h('div', { class: 'row typed-actions', style: { marginTop: '10px' } },
        h('button', { class: 'btn primary', onclick: check }, 'Prüfen'),
        h('button', { class: 'btn ghost', onclick: () => finishAnswer(null, false, '🤷 Aufgelöst') }, 'Keine Ahnung')));
      setTimeout(() => input.focus(), 50);
    } else {
      const opts = makeOptions(t, kind);
      clear(answerBox, h('div', { class: 'quiz-opts' }, opts.map((o, i) =>
        h('button', { class: 'btn', 'data-answer': o, onclick: () => finishAnswer(o, o === right) }, h('span', { class: 'key' }, i + 1), o))));
    }

    const hearts = () => '❤️'.repeat(Math.max(0, p.lives)) + '🖤'.repeat(Math.max(0, 3 - p.lives));
    const scoreBadge = h('span', { class: 'badge' }, `${p.score} Punkte`);
    const qText = { title: 'Wie heißt der Song?', artist: 'Von wem ist der Song?', year: 'Aus welchem Jahr ist der Song?' }[kind];

    clear(root, card(
      h('div', { class: 'row' },
        h('span', { class: 'muted grow' }, s.mode === 'survival' ? `${hearts()}  Song ${round}` : `Runde ${round}/${total}`),
        scoreBadge),
      multi ? h('div', { class: 'turn' }, `🎤 ${p.name} ist dran`) : null,
      s.mode === 'speed' ? h('div', { class: 'bar timebar' }, timeBar) : null,
      h('div', { class: 'quiz-q' },
        wave,
        h('h2', null, qText),
        h('div', { class: 'muted small' }, `${lvl.label} · ${snippet} Sek.`),
        note,
        h('div', { class: 'row', style: { justifyContent: 'center' } },
          h('button', { class: 'btn small', onclick: () => { if (answered) return; replays++; playSnippet(); } }, '🔁 Nochmal (−15 %)'),
          h('button', { class: 'btn small', onclick: () => { if (answered) return; extras++; snippet += Math.max(1, Math.ceil(lvl.secs / 2)); playSnippet(); } }, `➕ Länger (−25 %)`))),
      answerBox,
      reveal,
      h('div', { class: 'row end', style: { marginTop: '14px' } },
        h('button', { class: 'btn ghost small', onclick: () => finish(true) }, 'Quiz beenden'))));

    keyHandler = e => {
      if (answered) return;
      if (/^[1-4]$/.test(e.key) && !s.typed) answerBox.querySelectorAll('button[data-answer]')[+e.key - 1]?.click();
      if (e.key.toLowerCase() === 'r' && e.target.tagName !== 'INPUT') { replays++; playSnippet(); }
    };
    playSnippet();
  }

  function finish(early = false) {
    stopCurrent?.();
    stopCurrent = null;
    keyHandler = null;
    const ranking = [...players].sort((a, b) => b.score - a.score);
    const me = ranking[0];
    const key = recordKey(s);
    const best = +localStorage.getItem(key) || 0;
    const record = !multi && !early && me.score > best;
    if (record) localStorage.setItem(key, me.score);
    const missed = history.filter(x => !x.ok).map(x => x.t);
    const saveBtn = missed.length ? h('button', { class: 'btn', onclick: async () => {
      saveBtn.disabled = true;
      try {
        const id = await upsertPlaylist('🎯 Quiz: Zum Nachhören', 'Songs, die du im Quiz nicht erkannt hast · Mischpult');
        await replaceItems(id, missed.map(x => x.uri));
        toast('Playlist „🎯 Quiz: Zum Nachhören“ gespeichert', 'success');
      } catch (e) { saveBtn.disabled = false; showError(e); }
    } }, `💾 ${missed.length} unbekannte Songs als Playlist speichern`) : null;

    clear(root,
      card(h('div', { class: 'quiz-q' },
        h('div', { style: { fontSize: '3.2rem' } }, record ? '🏆' : me.right >= me.played * 0.7 ? '🎉' : '🎧'),
        multi
          ? [h('h2', null, ranking[1] && ranking[1].score === me.score ? '🤝 Unentschieden!' : `${me.name} gewinnt!`),
            h('div', { class: 'ranking' }, ranking.map((p, i) => h('div', { class: 'rank-row' },
              h('span', null, ['🥇', '🥈', '🥉'][i] || `${i + 1}.`), h('span', { class: 'grow' }, p.name),
              h('span', { class: 'muted small' }, `${p.right}/${p.played} richtig`), h('b', null, `${p.score}`))))]
          : [h('h2', null, `${me.score} Punkte`),
            h('p', null, `${me.right} von ${me.played} richtig · beste Serie ${me.best}`),
            h('p', { class: 'muted' }, record ? '🏅 Neuer Rekord!' : best ? `Rekord: ${best}` : '')],
        h('div', { class: 'row', style: { justifyContent: 'center', marginTop: '12px' } },
          h('button', { class: 'btn primary', onclick: () => game(root, s, allTracks, device) }, '🔁 Nochmal'),
          h('button', { class: 'btn', onclick: () => render(root) }, '⚙️ Einstellungen'),
          saveBtn))),
      history.length ? card(h('h3', null, 'Alle Songs dieser Runde'),
        history.map(x => h('div', { class: 'track' },
          h('span', { style: { width: '22px' } }, x.ok ? '✅' : '❌'),
          cover(x.t.img, 36),
          h('div', { class: 'grow ellipsis' }, h('div', { class: 'ellipsis' }, x.t.name), h('div', { class: 'muted small ellipsis' }, `${artistNames(x.t)}${x.t.year ? ' · ' + x.t.year : ''}${multi ? ' · ' + x.player : ''}`)),
          x.gained ? h('span', { class: 'muted small' }, `+${x.gained}`) : null))) : null);
  }

  next();
}
