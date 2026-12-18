// Einstieg: Einrichtung, Anmeldung, Navigation
import { getClientId, setClientId, redirectUri, login, logout, handleRedirect, isLoggedIn } from './api.js';
import { loadMe, me, clearCache } from './data.js';
import { h, clear, showError, toast, modal, confirmDialog } from './ui.js';

const app = document.getElementById('app');

const PAGES = [
  { id: 'mixer', icon: '🔀', label: 'Mixer', load: () => import('./mixer.js') },
  { id: 'entdecken', icon: '✨', label: 'Entdecken', load: () => import('./smart.js') },
  { id: 'stats', icon: '📊', label: 'Stats', load: () => import('./stats.js') },
  { id: 'spass', icon: '🎉', label: 'Spaß', load: () => import('./fun.js') },
  { id: 'aufraeumen', icon: '🧹', label: 'Aufräumen', load: () => import('./tools.js') },
];

function setupScreen(error) {
  const input = h('input', { type: 'text', placeholder: 'z. B. 3f9a1c…', value: getClientId(), autocomplete: 'off' });
  const uri = redirectUri();
  clear(app, h('div', { class: 'center-page' },
    h('div', { class: 'card setup' },
      h('div', { class: 'logo big' }, '🎛️'),
      h('h1', null, 'Mischpult'),
      h('p', { class: 'muted' }, 'Deine Playlists, zusammen gemischt. Plus Statistiken, Quiz und mehr.'),
      error ? h('p', { class: 'error-box' }, error) : null,
      h('ol', { class: 'steps' },
        h('li', null, 'Öffne ', h('a', { href: 'https://developer.spotify.com/dashboard', target: '_blank', rel: 'noopener' }, 'developer.spotify.com/dashboard'), ' und erstelle eine App („Create app“).'),
        h('li', null, 'Trage als Redirect URI genau diese Adresse ein:',
          h('div', { class: 'row' },
            h('code', { class: 'copy grow' }, uri),
            h('button', { class: 'btn small', onclick: () => navigator.clipboard.writeText(uri).then(() => toast('Kopiert')) }, 'Kopieren'))),
        h('li', null, 'Bei „Which API/SDKs are you planning to use?“ wähle „Web API“.'),
        h('li', null, 'Kopiere die Client ID aus den App-Einstellungen hierher:')),
      input,
      h('button', { class: 'btn primary wide', onclick: () => {
        const v = input.value.trim();
        if (!/^[0-9a-f]{32}$/i.test(v)) return toast('Die Client ID besteht aus 32 Zeichen (0–9, a–f).', 'error');
        setClientId(v);
        login();
      } }, 'Mit Spotify verbinden'))));
}

function loginScreen(error) {
  clear(app, h('div', { class: 'center-page' },
    h('div', { class: 'card setup' },
      h('div', { class: 'logo big' }, '🎛️'),
      h('h1', null, 'Mischpult'),
      error ? h('p', { class: 'error-box' }, error) : null,
      h('button', { class: 'btn primary wide', onclick: login }, 'Mit Spotify anmelden'),
      h('button', { class: 'btn ghost small', onclick: () => setupScreen() }, 'Client ID ändern'))));
}

let main;
function shell() {
  main = h('main', { id: 'main' });
  const nav = h('nav', { class: 'nav' }, PAGES.map(p =>
    h('a', { href: '#' + p.id, 'data-id': p.id }, h('span', { class: 'nicon' }, p.icon), h('span', { class: 'nlabel' }, p.label))));
  const avatar = me.images?.[0]?.url;
  const userBtn = h('button', { class: 'user', onclick: userMenu },
    avatar ? h('img', { src: avatar, alt: '' }) : h('span', { class: 'uph' }, (me.display_name || '?')[0]),
    h('span', { class: 'uname' }, me.display_name || me.id));
  clear(app,
    h('header', { class: 'top' }, h('div', { class: 'brand' }, '🎛️ Mischpult'), userBtn),
    nav, main);
  route();
}

async function userMenu() {
  const v = await modal('Einstellungen', h('p', { class: 'muted' }, `Angemeldet als ${me.display_name || me.id}.`), [
    { label: 'Zwischenspeicher leeren', value: 'cache' },
    { label: 'Abmelden', value: 'logout', danger: true },
    { label: 'Schließen', value: null, primary: true },
  ]);
  if (v === 'cache') { await clearCache(); toast('Zwischenspeicher geleert. Songs werden neu geladen.'); location.reload(); }
  if (v === 'logout' && await confirmDialog('Abmelden?', 'Deine gespeicherten Mixe bleiben in Spotify erhalten.', 'Abmelden', true)) {
    logout(); loginScreen();
  }
}

async function route() {
  const id = location.hash.slice(1) || 'mixer';
  const page = PAGES.find(p => p.id === id) || PAGES[0];
  document.querySelectorAll('.nav a').forEach(a => a.classList.toggle('active', a.dataset.id === page.id));
  clear(main, h('div', { class: 'muted pad' }, 'Lädt…'));
  try {
    const mod = await page.load();
    clear(main);
    await mod.render(main);
  } catch (e) {
    if (e.auth) return loginScreen('Deine Anmeldung ist abgelaufen. Bitte neu anmelden.');
    showError(e);
  }
}
window.addEventListener('hashchange', () => main && route());
window.addEventListener('unhandledrejection', e => { if (e.reason?.auth) loginScreen('Bitte neu anmelden.'); });

async function start() {
  if (!getClientId()) return setupScreen();
  try {
    await handleRedirect();
  } catch (e) {
    return /client|redirect/i.test(e.message) ? setupScreen(e.message) : loginScreen(e.message);
  }
  if (!isLoggedIn()) return loginScreen();
  try {
    await loadMe();
  } catch (e) {
    if (e.status === 403) {
      return setupScreen('Spotify verweigert den Zugriff. Prüfe im Developer Dashboard unter „User Management“, dass dein Spotify-Konto eingetragen ist.');
    }
    return loginScreen(e.auth ? null : e.message);
  }
  shell();
}

start();
