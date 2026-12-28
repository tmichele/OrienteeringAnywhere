import { COVER_INFO, Cover } from '../data/landcover';
import type { Ground } from './player';

export interface Placement {
  landing: [number, number];
  target: [number, number];
}

/** Zona in cui atterraggio e lanterna devono stare (vedi Reachability). */
export interface Region {
  ok(x: number, z: number): boolean;
}

/** Un punto è adatto se calpestabile, non in mezzo a strade/edifici e circondato da terreno calpestabile. */
function goodSpot(g: Ground, x: number, z: number, allowRoad: boolean, region?: Region): boolean {
  if (Math.hypot(x, z) > g.radius * 0.95) return false;
  if (region && !region.ok(x, z)) return false;
  for (const [ox, oz] of [
    [0, 0],
    [3, 0],
    [-3, 0],
    [0, 3],
    [0, -3],
  ]) {
    const c = g.coverAt(x + ox, z + oz);
    if (COVER_INFO[c].speed === 0) return false;
  }
  const c = g.coverAt(x, z);
  if (!allowRoad && (c === Cover.ROAD || c === Cover.URBAN)) return false;
  // niente pendii proibitivi
  const s = Math.abs(g.heightAt(x + 2, z) - g.heightAt(x - 2, z)) / 4 + Math.abs(g.heightAt(x, z + 2) - g.heightAt(x, z - 2)) / 4;
  return s < 0.9;
}

/**
 * Sceglie punto di atterraggio e punto da raggiungere:
 * atterraggio entro landingSpread·raggio dal centro (0.6 col paracadute, di più al risveglio),
 * bersaglio ad almeno ~60% del raggio di distanza.
 * Se è data una regione, entrambi i punti vi stanno dentro (così la lanterna è raggiungibile).
 */
export function choosePlacement(g: Ground, rand: () => number, region?: Region, landingSpread = 0.6): Placement {
  const R = g.radius;
  const pick = (maxR: number, allowRoad: boolean, ok: (x: number, z: number) => boolean): [number, number] | null => {
    for (let i = 0; i < 400; i++) {
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * maxR;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (goodSpot(g, x, z, allowRoad, region) && ok(x, z)) return [x, z];
    }
    return null;
  };
  for (let attempt = 0; attempt < 6; attempt++) {
    const allowRoad = attempt >= 3;
    const landing = pick(R * landingSpread, allowRoad, () => true);
    if (!landing) continue;
    const minD = R * (attempt < 4 ? 0.6 : 0.35);
    const target = pick(R * 0.9, allowRoad, (x, z) => Math.hypot(x - landing[0], z - landing[1]) >= minD);
    if (target) return { landing, target };
  }
  // caso limite (area quasi tutta acqua/edifici): punti fissi
  return { landing: [0, 0], target: [R * 0.5, 0] };
}
