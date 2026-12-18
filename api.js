// Spotify-Anmeldung (PKCE, ohne Server) und API-Zugriff
const AUTH = 'https://accounts.spotify.com/authorize';
const TOKEN = 'https://accounts.spotify.com/api/token';
export const API = 'https://api.spotify.com/v1';

const SCOPES = [
  'playlist-read-private', 'playlist-read-collaborative',
  'playlist-modify-private', 'playlist-modify-public',
  'user-library-read', 'user-library-modify',
  'user-top-read', 'user-read-recently-played',
  'user-read-playback-state', 'user-modify-playback-state', 'user-read-currently-playing',
].join(' ');

const LS = { cid: 'mp_client_id', tok: 'mp_token', ver: 'mp_verifier', state: 'mp_state' };

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const redirectUri = () => location.origin + location.pathname;
// Client ID der eigenen Spotify-App (öffentlich, kein Geheimnis). Damit klappt die Anmeldung auf jedem Gerät ohne Eingabe.
export const DEFAULT_CLIENT_ID = '4d3a093b866b445c90684dc5317389b6';
export const getClientId = () => localStorage.getItem(LS.cid) || DEFAULT_CLIENT_ID;
export const setClientId = id => localStorage.setItem(LS.cid, id.trim());

function randomString(len) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(len)), b => chars[b % chars.length]).join('');
}

async function challengeFor(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Anmeldungen gelten nur für die Client ID, mit der sie entstanden sind
const loadTok = () => {
  try {
    const t = JSON.parse(localStorage.getItem(LS.tok));
    if (t && t.cid !== getClientId()) { localStorage.removeItem(LS.tok); return null; }
    return t;
  } catch { return null; }
};
const saveTok = t => localStorage.setItem(LS.tok, JSON.stringify({ ...t, cid: getClientId() }));
export const isLoggedIn = () => !!loadTok()?.refresh;
export function logout() { localStorage.removeItem(LS.tok); }

export async function login() {
  const verifier = randomString(64);
  const state = randomString(16);
  localStorage.setItem(LS.ver, verifier);
  localStorage.setItem(LS.state, state);
  const p = new URLSearchParams({
    client_id: getClientId(),
    response_type: 'code',
    redirect_uri: redirectUri(),
    code_challenge_method: 'S256',
    code_challenge: await challengeFor(verifier),
    scope: SCOPES,
    state,
  });
  location.href = `${AUTH}?${p}`;
}

async function tokenRequest(body) {
  const r = await fetch(TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(j.error_description || j.error || 'Anmeldung fehlgeschlagen');
    e.status = r.status;
    throw e;
  }
  const old = loadTok();
  saveTok({
    access: j.access_token,
    refresh: j.refresh_token || old?.refresh,
    expires: Date.now() + j.expires_in * 1000,
  });
}

// Wird beim Laden aufgerufen: verarbeitet die Rückkehr von Spotify (?code=...)
export async function handleRedirect() {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return false;
  history.replaceState(null, '', redirectUri() + location.hash);
  if (q.get('error')) throw new Error('Spotify-Anmeldung abgebrochen (' + q.get('error') + ').');
  if (q.get('state') !== localStorage.getItem(LS.state)) throw new Error('Anmeldung ungültig. Bitte noch einmal versuchen.');
  await tokenRequest(new URLSearchParams({
    grant_type: 'authorization_code',
    code: q.get('code'),
    redirect_uri: redirectUri(),
    client_id: getClientId(),
    code_verifier: localStorage.getItem(LS.ver) || '',
  }));
  localStorage.removeItem(LS.ver);
  localStorage.removeItem(LS.state);
  return true;
}

let refreshing = null;
async function refresh() {
  if (!refreshing) {
    refreshing = (async () => {
      const t = loadTok();
      if (!t?.refresh) throw Object.assign(new Error('Nicht angemeldet'), { status: 401, auth: true });
      try {
        await tokenRequest(new URLSearchParams({
          grant_type: 'refresh_token', refresh_token: t.refresh, client_id: getClientId(),
        }));
      } catch (e) {
        if (e.status === 400) { logout(); e.auth = true; }
        throw e;
      }
    })().finally(() => { refreshing = null; });
  }
  return refreshing;
}

async function getToken() {
  const t = loadTok();
  if (!t) throw Object.assign(new Error('Nicht angemeldet'), { status: 401, auth: true });
  if (Date.now() > t.expires - 60_000) await refresh();
  return loadTok().access;
}

// Zentrale API-Funktion mit Wiederholung bei Rate-Limits
export async function api(path, { method = 'GET', body, query } = {}) {
  let url = path.startsWith('http') ? path : API + path;
  if (query) {
    const u = new URL(url);
    for (const [k, v] of Object.entries(query)) if (v != null && v !== '') u.searchParams.set(k, v);
    url = u.toString();
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const token = await getToken();
    const r = await fetch(url, {
      method,
      headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 429) {
      const wait = Number(r.headers.get('Retry-After')) || 2 ** attempt;
      window.dispatchEvent(new CustomEvent('mp-ratelimit', { detail: { attempt } }));
      await sleep(Math.min(wait, 20) * 1000 + 250);
      continue;
    }
    if (r.status === 401 && attempt === 0) { await refresh(); continue; }
    if (r.status >= 500 && attempt < 2) { await sleep(1000); continue; }
    const text = await r.text();
    let j = null;
    try { j = text ? JSON.parse(text) : null; } catch { /* kein JSON */ }
    if (!r.ok) {
      const e = new Error(j?.error?.message || `Spotify-Fehler ${r.status}`);
      e.status = r.status;
      e.reason = j?.error?.reason;
      throw e;
    }
    return j;
  }
  throw Object.assign(new Error('Spotify bremst gerade, weil zu viele Anfragen kamen. Warte ein paar Minuten und versuch es dann noch einmal.'), { status: 429 });
}

// Lädt alle Seiten einer Liste
export async function paginate(path, query, { onProgress, max = Infinity } = {}) {
  const out = [];
  let page = await api(path, { query });
  while (page) {
    const p = page.artists || page.albums || page;
    out.push(...(p.items || []));
    onProgress?.(out.length, p.total);
    if (!p.next || out.length >= max) break;
    page = await api(p.next);
  }
  return out;
}

// Führt fn für alle Elemente mit begrenzter Parallelität aus
export async function pool(items, n, fn) {
  const res = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      res[k] = await fn(items[k], k);
    }
  }));
  return res;
}
