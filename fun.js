// Spaß: Song-Quiz, Party-Modus, Sleep-Timer
import { getSources, loadSources, getTop, normalizeTrack, artistNames, pickImg } from './data.js';
import { api } from './api.js';
import { h, clear, card, field, tabs, toast, showError, progress, sourcePicker, shuffle, cover, fmtDur } from './ui.js';
import { play, pause, chooseDevice, getPlayer, getQueue, queueAdd, setVolume } from './player.js';

export function render(root) {
  tabs(root, [
    { id: 'quiz', label: '🎯 Song-Quiz', render: quiz },
    { id: 'party', label: '🪩 Party-Modus', render: party },
    { id: 'sleep', label: '🌙 Sleep-Timer', render: sleepTimer },
  ]);
}

// ================= Song-Quiz =================
const TOP_ID = 'top';
async function quiz(root) {
  const sources = [{ id: TOP_ID, name: '🏆 Meine Top-Songs', own: true, total: null }, ...await getSources()];
  const picker = sourcePicker(sources, { selected: [{ id: TOP_ID }] });
  const mode = h('select', null, [['title', 'Songtitel erraten'], ['artist', 'Künstler erraten'], ['mixed', 'Gemischt']].map(([v, l]) => h('option', { value: v }, l)));
  const snippet = h('select', null, [[5, '5 Sekunden (schwer)'], [10, '10 Sekunden'], [15, '15 Sekunden (leicht)']].map(([v, l]) => h('option', { value: v, selected: v === 10 }, l)));
  const rounds = h('select', null, [5, 10, 20].map(n => h('option', { value: n, selected: n === 10 }, `${n} Runden`)));
  const best = +localStorage.getItem('mp_quiz_best') || 0;
  clear(root,
    card(h('h3', null, 'Wie gut kennst du deine Musik?'),
      h('p', { class: 'muted' }, 'Ein kurzer Ausschnitt läuft auf deinem Spotify-Gerät, du wählst aus vier Antworten. Am besten auf einem Lautsprecher spielen oder das Handy umdrehen, damit du den Titel nicht siehst. Benötigt Spotify Premium.'),
      best ? h('p', null, `🏅 Dein Rekord: ${best} Punkte`) : null,
      h('div', { class: 'grid3' }, field('Modus', mode), field('Ausschnitt', snippet), field('Länge', rounds)),
      h('div', { class: 'field' }, h('span', null, 'Aus welchen Songs?'), picker.el),
      h('button', { class: 'btn primary big', onclick: start }, '🎯 Quiz starten')));

  async function start() {
    const ids = picker.ids();
    if (!ids.length) return toast('Wähle mindestens eine Quelle.', 'error');
    const prog = progress();
    clear(root, card(prog.el));
    try {
      let tracks = [];
      if (ids.includes(TOP_ID)) {
        prog.set('Lade Top-Songs…', null);
        for (const r of ['short_term', 'medium_term', 'long_term']) tracks.push(...(await getTop('tracks', r)).map(t => normalizeTrack(t)).filter(Boolean));
      }
      const chosen = sources.filter(s => s.id !== TOP_ID && ids.includes(s.id));
      if (chosen.length) {
        const { tracks: m } = await loadSources(chosen, (d, n, nm) => prog.set(`Lade ${nm}…`, d / n));
        tracks.push(...[...m.values()].flat());
      }
      const seen = new Set();
      tracks = tracks.filter(t => t.playable && t.dur > 40_000 && !seen.has(t.id) && seen.add(t.id));
      const artistsSet = new Set(tracks.map(t => t.artists[0]?.name));
      if (tracks.length < 4 || artistsSet.size < 4) throw new Error('Zu wenige Songs oder Künstler für ein Quiz. Wähle mehr Quellen.');
      prog.set('Suche dein Spotify-Gerät…', null);
      const device = await chooseDevice();
      if (!device) return quiz(root);
      game(root, { tracks: shuffle(tracks), device, mode: mode.value, snippet: +snippet.value, rounds: Math.min(+rounds.value, tracks.length) });
    } catch (e) { showError(e); quiz(root); }
  }
}

function game(root, { tracks, device, mode, snippet, rounds }) {
  let round = 0;
  let score = 0;
  let streak = 0;
  let timer = null;
  const stop = () => { clearTimeout(timer); timer = null; };

  async function playSnippet(t, start, secs) {
    stop();
    try {
      await play({ uris: [t.uri], position_ms: start }, { device, shuffleOff: false });
      timer = setTimeout(() => pause(device.id), secs * 1000);
    } catch (e) { showError(e); }
  }

  function next() {
    if (round >= rounds) return finish();
    const t = tracks[round++];
    const kind = mode === 'mixed' ? (Math.random() < 0.5 ? 'title' : 'artist') : mode;
    const answerOf = x => (kind === 'title' ? x.name : x.artists[0]?.name);
    const right = answerOf(t);
    const wrong = shuffle([...new Set(tracks.map(answerOf))].filter(a => a && a.toLowerCase() !== right.toLowerCase())).slice(0, 3);
    const options = shuffle([right, ...wrong]);
    const start = Math.floor(t.dur * (0.2 + Math.random() * 0.4));
    let extra = 0;
    let answered = false;

    const reveal = h('div');
    const btns = options.map(o => h('button', { class: 'btn', onclick: () => answer(o, btns[options.indexOf(o)]) }, o));
    async function answer(o, btn) {
      if (answered) return;
      answered = true;
      stop();
      const ok = o === right;
      if (ok) { streak++; score += 1 + (extra === 0 ? 1 : 0) + (streak >= 3 ? 1 : 0); } else streak = 0;
      btns.forEach(b => { if (b.textContent === right) b.classList.add('right'); });
      if (!ok) btn.classList.add('wrong');
      clear(reveal, h('div', { class: 'track', style: { marginTop: '16px' } }, cover(t.img, 64),
        h('div', { class: 'grow' }, h('div', { style: { fontWeight: 700 } }, t.name), h('div', { class: 'muted' }, `${artistNames(t)} · ${t.year || ''}`))),
        h('p', { style: { fontWeight: 700 } }, ok ? (streak >= 3 ? `🔥 Richtig! ${streak} in Folge` : '✅ Richtig!') : '❌ Leider falsch'),
        h('div', { class: 'row' },
          h('button', { class: 'btn primary', onclick: () => { pause(device.id); next(); } }, round >= rounds ? 'Ergebnis' : 'Nächster Song →'),
          h('button', { class: 'btn', onclick: () => api('/me/player/play', { method: 'PUT', query: { device_id: device.id } }).catch(showError) }, '▶ Weiterhören')));
    }

    clear(root, card(
      h('div', { class: 'row' }, h('span', { class: 'muted grow' }, `Runde ${round}/${rounds}`), h('span', { class: 'badge' }, `${score} Punkte`)),
      h('div', { class: 'quiz-q' },
        h('div', { class: 'pulse' }, '🎵'),
        h('h3', null, kind === 'title' ? 'Wie heißt der Song?' : 'Von wem ist der Song?'),
        h('div', { class: 'row', style: { justifyContent: 'center' } },
          h('button', { class: 'btn small', onclick: () => playSnippet(t, start, snippet + extra) }, '🔁 Nochmal'),
          h('button', { class: 'btn small', onclick: () => { extra += 5; playSnippet(t, start, snippet + extra); } }, '+5 Sek'))),
      h('div', { class: 'quiz-opts' }, btns),
      reveal,
      h('div', { class: 'row end', style: { marginTop: '12px' } }, h('button', { class: 'btn ghost small', onclick: () => { stop(); pause(device.id); quiz(root); } }, 'Quiz beenden'))));
    playSnippet(t, start, snippet);
  }

  function finish() {
    stop();
    pause(device.id);
    const best = +localStorage.getItem('mp_quiz_best') || 0;
    const record = score > best;
    if (record) localStorage.setItem('mp_quiz_best', score);
    const max = rounds * 3;
    clear(root, card(h('div', { class: 'quiz-q' },
      h('div', { style: { fontSize: '3rem' } }, score >= max * 0.6 ? '🏆' : score >= max * 0.3 ? '🎉' : '🎧'),
      h('h2', null, `${score} Punkte`),
      h('p', { class: 'muted' }, record ? 'Neuer Rekord!' : `Rekord: ${best}`),
      h('p', { class: 'muted small' }, 'Punkte: 1 für richtig, +1 ohne Verlängerung, +1 ab 3 richtigen in Folge.'),
      h('button', { class: 'btn primary', onclick: () => quiz(root) }, 'Nochmal spielen'))));
  }
  next();
}

// ================= Party-Modus =================
async function party(root) {
  const now = h('div');
  const queue = h('div');
  const results = h('div');
  const added = [];
  const addedEl = h('div');
  const q = h('input', { type: 'search', placeholder: 'Song oder Künstler suchen…' });
  let searchTimer;
  q.oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(search, 400); };
  const wrap = h('div');
  const fullBtn = h('button', { class: 'btn small', onclick: () => { wrap.classList.toggle('party-full'); fullBtn.textContent = wrap.classList.contains('party-full') ? '✕ Vollbild beenden' : '⛶ Vollbild'; } }, '⛶ Vollbild');

  clear(wrap,
    h('div', { class: 'row', style: { marginBottom: '12px' } }, h('h2', { class: 'grow', style: { margin: 0 } }, '🪩 Party'), fullBtn),
    card(now),
    card(h('h3', null, 'Song wünschen'), q, results, addedEl),
    card(h('h3', null, 'Als Nächstes'), queue),
    h('p', { class: 'muted small' }, 'Dieses Gerät dient als Wunsch-Station: Gäste suchen hier Songs und hängen sie an die Warteschlange. Sollen Gäste vom eigenen Handy aus Songs hinzufügen, starte in der Spotify-App eine „Jam“ (Gerät-Symbol → Jam starten). Dann reicht ein QR-Code.'));
  clear(root, wrap);

  async function control(action) {
    try {
      if (action === 'toggle') {
        const p = await getPlayer();
        await api(`/me/player/${p?.is_playing ? 'pause' : 'play'}`, { method: 'PUT' });
      } else await api(`/me/player/${action}`, { method: 'POST' });
      setTimeout(refresh, 500);
    } catch (e) { showError(e); }
  }

  async function refresh() {
    if (!wrap.isConnected) return false;
    try {
      const p = await getPlayer();
      const t = p?.item;
      if (!t) {
        clear(now, h('p', { class: 'muted' }, 'Gerade läuft nichts. Starte Musik in Spotify oder spiele einen Mix ab.'));
      } else {
        const prog = p.progress_ms || 0;
        clear(now, h('div', { class: 'party-now' },
          h('img', { src: pickImg(t.album?.images, 200), alt: '' }),
          h('div', { class: 'grow' },
            h('div', { class: 'muted small' }, p.is_playing ? `▶ Läuft auf ${p.device?.name}` : '⏸ Pausiert'),
            h('div', { class: 'np-title' }, t.name),
            h('div', { class: 'muted' }, t.artists.map(a => a.name).join(', ')),
            h('div', { class: 'muted small' }, `${fmtDur(prog)} / ${fmtDur(t.duration_ms)}`),
            h('div', { class: 'row', style: { marginTop: '10px' } },
              h('button', { class: 'btn small', onclick: () => control('previous') }, '⏮'),
              h('button', { class: 'btn small primary', onclick: () => control('toggle') }, p.is_playing ? '⏸' : '▶'),
              h('button', { class: 'btn small', onclick: () => control('next') }, '⏭')))));
      }
      const qu = await getQueue().catch(() => null);
      const items = (qu?.queue || []).filter(Boolean).slice(0, 10);
      clear(queue, items.length
        ? items.map((x, i) => h('div', { class: 'track' }, h('span', { class: 'rank' }, i + 1), cover(pickImg(x.album?.images), 36),
          h('div', { class: 'grow ellipsis' }, h('div', { class: 'ellipsis' }, x.name), h('div', { class: 'muted small ellipsis' }, (x.artists || []).map(a => a.name).join(', ')))))
        : h('p', { class: 'muted' }, 'Warteschlange ist leer.'));
    } catch (e) { if (e.auth) throw e; }
    return true;
  }

  async function search() {
    const term = q.value.trim();
    if (term.length < 2) return clear(results);
    try {
      const r = await api('/search', { query: { q: term, type: 'track', limit: 10, market: 'from_token' } });
      const tracks = (r?.tracks?.items || []).map(t => normalizeTrack(t)).filter(Boolean);
      clear(results, h('div', { style: { marginTop: '8px' } }, tracks.map(t => h('div', { class: 'track' }, cover(t.img, 40),
        h('div', { class: 'grow ellipsis' }, h('div', { class: 'ellipsis' }, t.name), h('div', { class: 'muted small ellipsis' }, artistNames(t))),
        h('button', { class: 'btn small primary', onclick: async (e) => {
          try {
            await queueAdd(t.uri);
            e.target.textContent = '✓';
            e.target.disabled = true;
            added.unshift(t);
            clear(addedEl, h('p', { class: 'muted small', style: { marginTop: '10px' } }, 'Zuletzt gewünscht: ', added.slice(0, 5).map(x => x.name).join(' · ')));
            toast(`„${t.name}“ kommt gleich dran 🎉`, 'success');
            setTimeout(refresh, 800);
          } catch (err) { showError(err.status === 404 ? new Error('Kein aktives Spotify-Gerät. Starte zuerst Musik.') : err); }
        } }, '+ Wünschen')))));
    } catch (e) { showError(e); }
  }

  await refresh();
  const iv = setInterval(async () => {
    if (!wrap.isConnected) return clearInterval(iv);
    if (document.visibilityState === 'visible') refresh();
  }, 6000);
}

// ================= Sleep-Timer =================
let sleepState = null; // bleibt erhalten, auch wenn du die Seite wechselst

async function sleepTimer(root) {
  if (sleepState) return sleepRunning(root);
  const minutes = h('select', null, [10, 15, 20, 30, 45, 60, 90, 120].map(m => h('option', { value: m, selected: m === 30 }, `${m} Minuten`)));
  const fade = h('select', null, [[0, 'Nein, einfach stoppen'], [3, 'Über 3 Minuten'], [5, 'Über 5 Minuten'], [10, 'Über 10 Minuten']]
    .map(([v, l]) => h('option', { value: v, selected: v === 5 }, l)));
  clear(root, card(
    h('h3', null, '🌙 Einschlafen mit Musik'),
    h('p', { class: 'muted' }, 'Die Musik wird zum Ende hin langsam leiser und stoppt dann. Danach wird die Lautstärke wieder zurückgesetzt, damit es morgen nicht still ist.'),
    h('div', { class: 'grid2' }, field('Stoppen nach', minutes), field('Langsam ausblenden?', fade)),
    h('p', { class: 'info-box' }, 'Lass Mischpult dafür geöffnet. Am Handy bleibt der Bildschirm an (abgedunkelt), sonst pausiert der Browser den Timer. Manche Geräte, zum Beispiel iPhones, erlauben keine Lautstärkesteuerung von außen. Dann wird nur gestoppt.'),
    h('button', { class: 'btn primary big', onclick: async () => {
      try {
        const p = await getPlayer();
        if (!p?.device) return toast('Starte zuerst Musik in Spotify.', 'error');
        let wake = null;
        try { wake = await navigator.wakeLock?.request('screen'); } catch { /* nicht unterstützt */ }
        sleepState = {
          end: Date.now() + (+minutes.value) * 60_000,
          fade: (+fade.value) * 60_000,
          device: p.device,
          startVol: p.device.volume_percent ?? 50,
          canVol: p.device.supports_volume !== false && p.device.volume_percent != null,
          lastVol: null,
          wake,
        };
        sleepState.iv = setInterval(tick, 5000);
        sleepRunning(root);
      } catch (e) { showError(e); }
    } }, 'Timer starten')));
}

async function tick() {
  const s = sleepState;
  if (!s) return;
  const left = s.end - Date.now();
  if (left <= 0) {
    clearInterval(s.iv);
    sleepState = null;
    await pause(s.device.id);
    if (s.canVol && s.fade) setTimeout(() => setVolume(s.startVol, s.device.id).catch(() => {}), 3000);
    s.wake?.release?.().catch(() => {});
    toast('Gute Nacht 🌙');
    return;
  }
  if (s.canVol && s.fade && left <= s.fade) {
    const v = Math.max(2, Math.round(s.startVol * (left / s.fade)));
    if (s.lastVol == null || Math.abs(v - s.lastVol) >= 2) {
      s.lastVol = v;
      setVolume(v, s.device.id).catch(() => { s.canVol = false; });
    }
  }
}

function sleepRunning(root) {
  const time = h('div', { class: 'big-time' });
  const info = h('p', { class: 'muted', style: { textAlign: 'center' } });
  const draw = () => {
    if (!sleepState) { if (root.isConnected) sleepTimer(root); return false; }
    const left = Math.max(0, sleepState.end - Date.now());
    time.textContent = fmtDur(left);
    info.textContent = left <= sleepState.fade && sleepState.canVol ? 'Wird leiser…' : `Auf ${sleepState.device.name}`;
    return true;
  };
  clear(root, card(h('div', { class: 'quiz-q' }, h('div', { style: { fontSize: '3rem' } }, '🌙'), time, info,
    h('button', { class: 'btn danger', onclick: async () => {
      const s = sleepState;
      clearInterval(s.iv);
      sleepState = null;
      if (s.lastVol != null) await setVolume(s.startVol, s.device.id).catch(() => {});
      s.wake?.release?.().catch(() => {});
      toast('Sleep-Timer beendet');
      sleepTimer(root);
    } }, 'Timer abbrechen'))));
  draw();
  const iv = setInterval(() => { if (!root.isConnected || !draw()) clearInterval(iv); }, 1000);
}
