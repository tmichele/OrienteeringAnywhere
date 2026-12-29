import type { Area } from '../geo';

export type StartMode = 'paracadute' | 'risveglio';

/** Una gara: area, seme (atterraggio, lanterna, meteo) e modo di partenza. Stessa gara = stesso id. */
export interface Race {
  lat: number;
  lon: number;
  r: number;
  seed: number;
  mode: StartMode;
}

/** Nome del luogo (paese o frazione più vicina) per riconoscere la gara in classifica. */
export interface RaceInfo extends Race {
  place: string;
}

export function raceId(r: Race): string {
  return `${r.lat.toFixed(5)}_${r.lon.toFixed(5)}_${r.r}_${r.seed}_${r.mode === 'risveglio' ? 'r' : 'p'}`;
}

export function raceArea(r: Race): Area {
  return { center: { lat: r.lat, lon: r.lon }, radius: r.r };
}

/** Indirizzo da condividere: apre il gioco su questa gara. */
export function raceUrl(r: Race, base: string): string {
  const url = new URL(base);
  url.search = '';
  url.hash = '';
  url.searchParams.set('lat', r.lat.toFixed(5));
  url.searchParams.set('lon', r.lon.toFixed(5));
  url.searchParams.set('r', String(r.r));
  url.searchParams.set('gara', String(r.seed));
  url.searchParams.set('modo', r.mode === 'risveglio' ? 'risveglio' : 'paracadute');
  return url.toString();
}

/** Gara dai parametri dell'indirizzo (?lat=…&lon=…&r=…&gara=…&modo=…), o null. */
export function raceFromUrl(search: string): Race | null {
  const q = new URLSearchParams(search);
  const lat = parseFloat(q.get('lat') ?? '');
  const lon = parseFloat(q.get('lon') ?? '');
  const r = parseInt(q.get('r') ?? '', 10);
  const seed = parseInt(q.get('gara') ?? '', 10);
  if (!isFinite(lat) || !isFinite(lon) || !isFinite(r) || !isFinite(seed) || seed < 0) return null;
  const mode: StartMode = q.get('modo') === 'risveglio' ? 'risveglio' : 'paracadute';
  return { lat: +lat.toFixed(5), lon: +lon.toFixed(5), r, seed, mode };
}

/** Nome del giocatore: 2–20 caratteri, spazi ripuliti, niente caratteri di controllo. */
export function cleanName(s: string): string | null {
  // eslint-disable-next-line no-control-regex
  const n = s.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim();
  return n.length >= 2 && n.length <= 20 ? n : null;
}

export function formatTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}
