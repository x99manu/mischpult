// Wiedergabe auf einem Spotify-Gerät steuern (Spotify Premium nötig)
import { api } from './api.js';
import { h, modal } from './ui.js';

export const getDevices = () => api('/me/player/devices').then(r => r?.devices || []);
export const playlistUrl = id => `https://open.spotify.com/playlist/${id}`;

let lastDevice = localStorage.getItem('mp_device') || null;
const remember = d => { lastDevice = d.id; localStorage.setItem('mp_device', d.id); };
const ICON = { Computer: '💻', Smartphone: '📱', Speaker: '🔊', TV: '📺', CastAudio: '📡', Automobile: '🚗' };

async function noDevice(openUrl) {
  await modal('Spotify ist gerade nicht offen',
    h('div', null,
      h('p', null, 'Öffne die Spotify-App auf deinem Handy, Mac oder Lautsprecher und spiel kurz irgendetwas ab. Danach erkennt Mischpult das Gerät.'),
      openUrl ? h('p', null, 'Oder öffne die Playlist direkt in Spotify und drück dort auf Play (Zufallswiedergabe dort aus lassen):') : null,
      openUrl ? h('a', { class: 'btn primary', href: openUrl, target: '_blank', rel: 'noopener' }, 'In Spotify öffnen') : null),
    [{ label: 'Schließen', value: null }]);
  return null;
}

// Wählt ein Gerät: aktives Gerät, sonst das zuletzt benutzte, sonst Auswahl-Dialog
export async function chooseDevice({ ask = false, openUrl } = {}) {
  const devices = (await getDevices()).filter(d => !d.is_restricted);
  if (!devices.length) return noDevice(openUrl);
  if (!ask) {
    const pick = devices.find(d => d.is_active) || devices.find(d => d.id === lastDevice) || (devices.length === 1 ? devices[0] : null);
    if (pick) return pick;
  }
  const id = await modal('Wo soll es laufen?', h('p', { class: 'muted' }, 'Wähle ein Gerät:'),
    [...devices.map(d => ({ label: `${ICON[d.type] || '🎵'} ${d.name}${d.is_active ? ' (aktiv)' : ''}`, value: d.id })), { label: 'Abbrechen', value: null }]);
  const dev = devices.find(d => d.id === id) || null;
  if (dev) remember(dev);
  return dev;
}

// body: { context_uri } oder { uris, position_ms }
export async function play(body, { device, shuffleOff = true, openUrl } = {}) {
  const dev = device || await chooseDevice({ openUrl });
  if (!dev) return null;
  try {
    if (shuffleOff) await api('/me/player/shuffle', { method: 'PUT', query: { state: false, device_id: dev.id } }).catch(() => {});
    await api('/me/player/play', { method: 'PUT', query: { device_id: dev.id }, body });
  } catch (e) {
    if (e.status === 404) return noDevice(openUrl);
    throw e;
  }
  remember(dev);
  return dev;
}
export const pause = deviceId => api('/me/player/pause', { method: 'PUT', query: { device_id: deviceId } }).catch(() => {});
export const resume = deviceId => api('/me/player/play', { method: 'PUT', query: { device_id: deviceId } });
export const currentlyPlaying = () => api('/me/player/currently-playing', { query: { market: 'from_token' } });
