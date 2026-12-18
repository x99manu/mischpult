// Wiedergabe auf einem Spotify-Gerät steuern (Spotify Premium nötig)
import { api } from './api.js';
import { h, modal } from './ui.js';

export const getDevices = () => api('/me/player/devices').then(r => r?.devices || []);
export const getPlayer = () => api('/me/player', { query: { market: 'from_token' } });

let lastDevice = localStorage.getItem('mp_device') || null;

// Wählt ein Gerät: aktives Gerät, sonst das zuletzt benutzte, sonst Auswahl-Dialog
export async function chooseDevice({ ask = false, openUrl } = {}) {
  const devices = (await getDevices()).filter(d => !d.is_restricted);
  if (!devices.length) {
    await modal('Kein Spotify-Gerät gefunden',
      h('div', null,
        h('p', null, 'Öffne die Spotify-App auf deinem Handy, Mac oder Lautsprecher und spiele kurz irgendetwas ab. Danach taucht das Gerät hier auf.'),
        openUrl ? h('p', null, 'Oder öffne den Mix direkt in Spotify:') : null,
        openUrl ? h('a', { class: 'btn primary', href: openUrl, target: '_blank', rel: 'noopener' }, 'In Spotify öffnen') : null),
      [{ label: 'Schließen' }]);
    return null;
  }
  const active = devices.find(d => d.is_active);
  if (!ask) {
    if (active) return active;
    const last = devices.find(d => d.id === lastDevice);
    if (last) return last;
    if (devices.length === 1) return devices[0];
  }
  const icon = t => ({ Computer: '💻', Smartphone: '📱', Speaker: '🔊', TV: '📺', CastAudio: '📡', Automobile: '🚗' }[t] || '🎵');
  const id = await modal('Wo soll es laufen?',
    h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'Wähle ein Gerät:')),
    [...devices.map(d => ({ label: `${icon(d.type)} ${d.name}${d.is_active ? ' (aktiv)' : ''}`, value: d.id })), { label: 'Abbrechen', value: null }]);
  const dev = devices.find(d => d.id === id) || null;
  if (dev) { lastDevice = dev.id; localStorage.setItem('mp_device', dev.id); }
  return dev;
}

// body: { context_uri } oder { uris, position_ms }
export async function play(body, { device, shuffleOff = true, openUrl } = {}) {
  const dev = device || await chooseDevice({ openUrl });
  if (!dev) return null;
  if (shuffleOff) await api('/me/player/shuffle', { method: 'PUT', query: { state: false, device_id: dev.id } }).catch(() => {});
  await api('/me/player/play', { method: 'PUT', query: { device_id: dev.id }, body });
  lastDevice = dev.id;
  localStorage.setItem('mp_device', dev.id);
  return dev;
}
export const pause = (deviceId) => api('/me/player/pause', { method: 'PUT', query: { device_id: deviceId } }).catch(() => {});
export const setVolume = (v, deviceId) => api('/me/player/volume', { method: 'PUT', query: { volume_percent: Math.round(v), device_id: deviceId } });
export const queueAdd = (uri, deviceId) => api('/me/player/queue', { method: 'POST', query: { uri, device_id: deviceId } });
export const getQueue = () => api('/me/player/queue');
export const playlistUrl = id => `https://open.spotify.com/playlist/${id}`;
