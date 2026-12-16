import type { Pt } from '../data/landcover';
import type { MapPin } from '../world/omap';
import { distToRing } from './interact';

/** Punto a cui agganciare un segnaposto: una casa (con il contorno), un albero o un punto di riferimento (campanile, capitello…). */
export interface Landmark {
  x: number;
  z: number;
  kind: 'casa' | 'albero' | 'punto';
  ring?: Pt[];
}

/** Il punto è dentro il poligono? (regola pari/dispari) */
export function pointInRing(x: number, z: number, ring: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function distTo(l: Landmark, x: number, z: number): number {
  if (l.ring) return pointInRing(x, z, l.ring) ? 0 : distToRing(x, z, l.ring);
  return Math.hypot(l.x - x, l.z - z);
}

/** Il riferimento più vicino entro r metri (le case contano dal bordo: dentro = distanza zero). */
export function nearestLandmark(list: Landmark[], x: number, z: number, r: number): Landmark | null {
  let best: Landmark | null = null;
  let bd = r;
  for (const l of list) {
    if (Math.abs(l.x - x) > r + 80 || Math.abs(l.z - z) > r + 80) continue;
    const d = distTo(l, x, z);
    if (d <= bd) {
      bd = d;
      best = l;
    }
  }
  return best;
}

/**
 * Il punto (px, py) cade sulla goccia disegnata del segnaposto con la punta in (x, y)?
 * s = raggio della testa (vedi OrienteeringMap.drawPin): testa in (x, y - 1.9 s), punta in (x, y).
 */
export function pinShapeHit(px: number, py: number, x: number, y: number, s: number): boolean {
  if (Math.hypot(px - x, py - (y - 1.9 * s)) < s * 1.25) return true; // testa (con un po' di margine)
  return Math.abs(px - x) < s * 0.7 && py <= y + s * 0.3 && py >= y - 1.9 * s; // gambo e punta
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * Clic sulla mappa: se c'è già un segnaposto vicino lo toglie, altrimenti ne mette uno nuovo
 * agganciato alla casa o all'albero più vicino (entro snap metri) o, se non c'è nulla, nel punto.
 */
export function togglePin(pins: MapPin[], x: number, z: number, landmarks: Landmark[], snap: number): MapPin[] {
  const l = nearestLandmark(landmarks, x, z, snap);
  // c'è già un segnaposto lì vicino, o su quella stessa casa o albero: lo toglie
  const near = pins.findIndex((p) => Math.hypot(p.x - x, p.z - z) < snap || (l !== null && p.x === l.x && p.z === l.z));
  if (near >= 0) return pins.filter((_, i) => i !== near);
  const used = new Set(pins.map((p) => p.label));
  const label = [...LETTERS].find((c) => !used.has(c));
  if (!label) return pins;
  const pin: MapPin = l ? { x: l.x, z: l.z, label, kind: l.kind } : { x, z, label, kind: 'punto' };
  return [...pins, pin];
}
