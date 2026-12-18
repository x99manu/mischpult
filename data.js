// Laden, Zwischenspeichern und Schreiben von Spotify-Daten
import { api, paginate, pool } from './api.js';

// ---------- kleiner IndexedDB-Cache ----------
const dbPromise = new Promise((resolve) => {
  try {
    const req = indexedDB.open('mischpult', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('cache');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  } catch { resolve(null); }
});
async function idb(mode, fn) {
  const db = await dbPromise;
  if (!db) return null;
  return new Promise((resolve) => {
    const tx = db.transaction('cache', mode);
    const req = fn(tx.objectStore('cache'));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}
const idbGet = key => idb('readonly', s => s.get(key));
const idbSet = (key, val) => idb('readwrite', s => s.put(val, key));
export const clearCache = () => idb('readwrite', s => s.clear());

// ---------- Hilfen ----------
export function decodeHtml(s) {
  if (!s || !/[&<]/.test(s)) return s || '';
  return new DOMParser().parseFromString(s, 'text/html').documentElement.textContent;
}
export function pickImg(images, min = 60) {
  if (!images?.length) return null;
  const sorted = [...images].sort((a, b) => (a.width || 0) - (b.width || 0));
  return (sorted.find(i => (i.width || 300) >= min) || sorted[sorted.length - 1]).url;
}
export function normalizeTrack(t, added) {
  if (!t || (t.type && t.type !== 'track') || t.is_local || !t.id) return null;
  const date = t.album?.release_date || '';
  return {
    id: t.id,
    uri: t.uri,
    name: t.name,
    artists: (t.artists || []).map(a => ({ id: a.id, name: a.name })),
    album: t.album?.name || '',
    date,
    year: parseInt(date, 10) || null,
    img: pickImg(t.album?.images),
    dur: t.duration_ms || 0,
    explicit: !!t.explicit,
    playable: t.is_playable !== false,
    added: added || null,
  };
}
export const artistNames = t => t.artists.map(a => a.name).join(', ');
// Für "gleicher Song, andere Version": Titel ohne Remaster-/Versionszusatz
export function songKey(t) {
  const name = t.name.toLowerCase()
    .replace(/\s*[-–(\[].*\b(remaster(ed)?|mono|stereo|deluxe|version|anniversary|bonus)\b.*$/i, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return name + '|' + (t.artists[0]?.name || '').toLowerCase();
}

// ---------- Profil & Playlists ----------
export let me = null;
export async function loadMe() { me = await api('/me'); return me; }

export const MIX_TAG = 'mixify:';
export const LIKED_ID = 'liked';
let playlistsCache = null;
let likedTotal = null;

export async function getPlaylists(force = false) {
  if (playlistsCache && !force) return playlistsCache;
  const cacheKey = 'playlists:' + (me?.id || '');
  const cached = await idbGet(cacheKey);
  if (!force && cached && Date.now() - cached.t < 5 * 60_000) return (playlistsCache = cached.v);
  let items;
  try {
    items = await paginate('/me/playlists', { limit: 50 });
  } catch (e) {
    // Bei Spotify-Sperre lieber die zuletzt bekannte Liste zeigen als gar nichts
    if (cached && !e.auth) return (playlistsCache = cached.v);
    throw e;
  }
  playlistsCache = items.filter(Boolean).map(p => ({
    id: p.id,
    name: p.name,
    owner: p.owner?.id,
    ownerName: p.owner?.display_name || p.owner?.id,
    own: p.owner?.id === me?.id,
    collab: !!p.collaborative,
    total: p.items?.total ?? p.tracks?.total ?? 0,
    snapshot: p.snapshot_id,
    img: pickImg(p.images),
    desc: decodeHtml(p.description || ''),
    uri: p.uri,
  }));
  idbSet(cacheKey, { t: Date.now(), v: playlistsCache });
  return playlistsCache;
}
export const invalidatePlaylists = () => { playlistsCache = null; };

// Quellen zum Auswählen: Lieblingssongs + Playlists (ohne eigene Mix-Playlists)
export async function getSources({ ownOnly = false, includeLiked = true, includeMixes = false } = {}) {
  const pls = await getPlaylists();
  if (likedTotal == null && includeLiked) {
    likedTotal = (await api('/me/tracks', { query: { limit: 1 } }).catch(() => null))?.total ?? null;
  }
  const list = pls.filter(p => (includeMixes || !p.desc.includes(MIX_TAG)) && (!ownOnly || p.own || p.collab));
  return includeLiked
    ? [{ id: LIKED_ID, name: '❤️ Lieblingssongs', own: true, total: likedTotal, img: null, liked: true }, ...list]
    : list;
}

// ---------- Songs laden ----------
const mem = new Map();
export async function getTracks(src, { onProgress, force = false } = {}) {
  const liked = src.id === LIKED_ID;
  const key = liked ? LIKED_ID : `${src.id}@${src.snapshot}`;
  if (!force && mem.has(key)) return mem.get(key);
  if (!force) {
    const c = await idbGet(key);
    if (c && (!liked || Date.now() - c.t < 30 * 60_000)) { mem.set(key, c.v); return c.v; }
  }
  const raw = liked
    ? await paginate('/me/tracks', { limit: 50, market: 'from_token' }, { onProgress })
    : await paginate(`/playlists/${src.id}/items`, { limit: 50, market: 'from_token', additional_types: 'track' }, { onProgress });
  const tracks = [];
  raw.forEach((e, i) => {
    const t = normalizeTrack(e?.item ?? e?.track, e?.added_at);
    if (t) { t.pos = i; tracks.push(t); }
  });
  mem.set(key, tracks);
  idbSet(key, { t: Date.now(), v: tracks });
  return tracks;
}
export function forgetTracks(src) {
  for (const k of [...mem.keys()]) if (k === src.id || k.startsWith(src.id + '@')) mem.delete(k);
}

// Lädt mehrere Quellen; Fehler einzelner Playlists werden gesammelt statt abzubrechen
export async function loadSources(sources, onProgress) {
  const result = new Map();
  const failed = [];
  let done = 0;
  await pool(sources, 3, async (src) => {
    try {
      result.set(src.id, await getTracks(src));
    } catch (e) {
      if (e.auth) throw e;
      failed.push(src.name);
      result.set(src.id, []);
    }
    onProgress?.(++done, sources.length, src.name);
  });
  return { tracks: result, failed };
}

// ---------- Hörverhalten ----------
export const getTop = (type, range, limit = 50) =>
  api(`/me/top/${type}`, { query: { time_range: range, limit } }).then(r => r?.items || []);
export const getRecent = () =>
  api('/me/player/recently-played', { query: { limit: 50 } }).then(r => r?.items || []);

// ---------- Playlists schreiben ----------
export async function createPlaylist(name, description = '') {
  const p = await api('/me/playlists', { method: 'POST', body: { name, description, public: false } });
  invalidatePlaylists();
  return p;
}
export const setDetails = (id, details) => api(`/playlists/${id}`, { method: 'PUT', body: details });

export async function replaceItems(id, uris, onProgress) {
  await api(`/playlists/${id}/items`, { method: 'PUT', body: { uris: uris.slice(0, 100) } });
  for (let i = 100; i < uris.length; i += 100) {
    await api(`/playlists/${id}/items`, { method: 'POST', body: { uris: uris.slice(i, i + 100) } });
    onProgress?.(Math.min(i + 100, uris.length), uris.length);
  }
}
export const addItems = (id, uris, position) =>
  api(`/playlists/${id}/items`, { method: 'POST', body: position == null ? { uris } : { uris, position } });

// Entfernt alle Vorkommen der angegebenen Songs
export async function removeUris(id, uris) {
  for (let i = 0; i < uris.length; i += 100) {
    const chunk = uris.slice(i, i + 100).map(uri => ({ uri }));
    try {
      await api(`/playlists/${id}/items`, { method: 'DELETE', body: { items: chunk } });
    } catch (e) {
      if (e.status !== 400) throw e;
      await api(`/playlists/${id}/items`, { method: 'DELETE', body: { tracks: chunk } });
    }
  }
}

// Findet eine eigene Playlist mit genau diesem Namen oder legt sie an
export async function upsertPlaylist(name, description) {
  const pls = await getPlaylists(true);
  const found = pls.find(p => p.own && p.name === name);
  if (found) {
    if (description != null) await setDetails(found.id, { description }).catch(() => {});
    return found.id;
  }
  return (await createPlaylist(name, description || '')).id;
}

// Entfernt eine Playlist aus der Bibliothek (Spotify löscht Playlists nie endgültig)
export async function unfollowPlaylist(id) {
  try {
    await api('/me/library', { method: 'DELETE', query: { uris: `spotify:playlist:${id}` } });
  } catch {
    await api(`/playlists/${id}/followers`, { method: 'DELETE' });
  }
  invalidatePlaylists();
}

