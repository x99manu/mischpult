// Einstieg: Anmeldung und Navigation
import { getClientId, setClientId, redirectUri, login, logout, handleRedirect, isLoggedIn } from './api.js';
import { loadMe, me, clearCache } from './data.js';
import { h, clear, showError, toast, modal, confirmDialog } from './ui.js';

const app = document.getElementById('app');

const PAGES = [
  { id: 'quiz', icon: '🎯', label: 'Quiz', load: () => import('./quiz.js') },
  { id: 'mixer', icon: '🔀', label: 'Mixer', load: () => import('./mixer.js') },
];

function loginScreen(error) {
  clear(app, h('div', { class: 'center-page' },
    h('div', { class: 'card setup' },
      h('div', { class: 'logo big' }, '🎛️'),
      h('h1', null, 'Mischpult'),
      h('p', { class: 'muted' }, 'Song-Quiz und Playlist-Mixer für dein Spotify.'),
      error ? h('p', { class: 'error-box' }, error) : null,
      h('button', { class: 'btn primary wide big', onclick: login }, 'Mit Spotify anmelden'),
      h('p', { class: 'muted small', style: { marginTop: '14px' } }, 'Du wirst zu Spotify weitergeleitet und kommst danach automatisch hierher zurück.'))));
}

async function changeClientId() {
  const input = h('input', { type: 'text', value: getClientId(), style: { width: '100%' }, autocomplete: 'off' });
  const v = await modal('Eigene Client ID',
    h('div', null,
      h('p', { class: 'muted small' }, 'Nur nötig, wenn du eine andere Spotify-App verwenden willst. Redirect URI dieser Seite:'),
      h('p', null, h('code', { class: 'copy' }, redirectUri())),
      input),
    [{ label: 'Zurücksetzen', value: 'reset' }, { label: 'Abbrechen', value: null }, { label: 'Speichern', value: 'save', primary: true }]);
  if (v === 'reset') { localStorage.removeItem('mp_client_id'); logout(); location.reload(); }
  if (v === 'save') {
    if (!/^[0-9a-f]{32}$/i.test(input.value.trim())) return toast('Die Client ID besteht aus 32 Zeichen (0–9, a–f).', 'error');
    setClientId(input.value);
    logout();
    location.reload();
  }
}

let main;
let currentMod = null;
function shell() {
  main = h('main', { id: 'main' });
  const nav = h('nav', { class: 'nav' }, PAGES.map(p =>
    h('a', { href: '#' + p.id, 'data-id': p.id }, h('span', { class: 'nicon' }, p.icon), h('span', { class: 'nlabel' }, p.label))));
  const avatar = me.images?.[0]?.url;
  const userBtn = h('button', { class: 'user', onclick: userMenu, title: 'Einstellungen' },
    avatar ? h('img', { src: avatar, alt: '' }) : h('span', { class: 'uph' }, (me.display_name || '?')[0]));
  clear(app, h('header', { class: 'top' }, h('div', { class: 'brand' }, '🎛️ Mischpult'), nav, userBtn), main);
  route();
}

async function userMenu() {
  const v = await modal('Einstellungen', h('p', { class: 'muted' }, `Angemeldet als ${me.display_name || me.id}.`), [
    { label: 'Zwischenspeicher leeren', value: 'cache' },
    { label: 'Client ID ändern', value: 'cid' },
    { label: 'Abmelden', value: 'logout', danger: true },
    { label: 'Schließen', value: null, primary: true },
  ]);
  if (v === 'cache') { await clearCache(); toast('Zwischenspeicher geleert'); location.reload(); }
  if (v === 'cid') changeClientId();
  if (v === 'logout' && await confirmDialog('Abmelden?', 'Deine gespeicherten Mixe bleiben in Spotify erhalten.', 'Abmelden', true)) {
    logout(); loginScreen();
  }
}

async function route() {
  const id = location.hash.slice(1) || 'quiz';
  const page = PAGES.find(p => p.id === id) || PAGES[0];
  document.querySelectorAll('.nav a').forEach(a => a.classList.toggle('active', a.dataset.id === page.id));
  currentMod?.leave?.();
  clear(main, h('div', { class: 'loading' }, h('div', { class: 'spinner' }), h('div', { class: 'muted', id: 'loadmsg' }, 'Lädt deine Playlists…')));
  try {
    const mod = await page.load();
    currentMod = mod;
    await mod.render(main);
  } catch (e) {
    if (e.auth) return loginScreen('Deine Anmeldung ist abgelaufen. Bitte neu anmelden.');
    clear(main, h('div', { class: 'card', style: { textAlign: 'center' } },
      h('div', { style: { fontSize: '2.5rem' } }, e.status === 429 ? '⏳' : '😕'),
      h('h3', null, e.status === 429 ? 'Spotify macht gerade eine Pause' : 'Das hat nicht geklappt'),
      h('p', { class: 'muted' }, e.message),
      h('button', { class: 'btn primary', onclick: route }, 'Nochmal versuchen')));
  }
}
window.addEventListener('hashchange', () => main && route());
let rlShown = 0;
window.addEventListener('mp-ratelimit', () => {
  const msg = document.getElementById('loadmsg');
  if (msg) msg.textContent = 'Spotify bremst gerade (zu viele Anfragen). Mischpult wartet kurz und versucht es weiter…';
  else if (Date.now() - rlShown > 20_000) { rlShown = Date.now(); toast('⏳ Spotify bremst gerade, einen Moment…'); }
});
window.addEventListener('unhandledrejection', e => { if (e.reason?.auth) loginScreen('Bitte neu anmelden.'); });

async function start() {
  try {
    await handleRedirect();
  } catch (e) {
    return loginScreen(e.message);
  }
  if (!isLoggedIn()) return loginScreen();
  try {
    await loadMe();
  } catch (e) {
    if (e.status === 403) return loginScreen('Spotify verweigert den Zugriff. Dieses Spotify-Konto muss in der Spotify-App unter „User Management“ eingetragen sein.');
    return loginScreen(e.auth ? null : e.message);
  }
  shell();
}

start();
