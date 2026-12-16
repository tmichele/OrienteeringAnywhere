import type { Pt } from '../data/landcover';
import type { Enterable } from '../world/buildings';
import { trunkRadius, type TreeSpot } from '../world/vegetation';

/** Distanza di un punto dal contorno di un poligono. */
export function distToRing(x: number, z: number, ring: Pt[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [x1, z1] = ring[i];
    const [x2, z2] = ring[(i + 1) % ring.length];
    const dx = x2 - x1;
    const dz = z2 - z1;
    const l2 = dx * dx + dz * dz;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - x1) * dx + (z - z1) * dz) / l2)) : 0;
    best = Math.min(best, Math.hypot(x - (x1 + t * dx), z - (z1 + t * dz)));
  }
  return best;
}

/** Distanza massima dal tronco per arrampicarsi e dal muro per entrare. */
export const TREE_REACH = 1.3;
export const WALL_REACH = 2.6;

/** L'albero scalabile più vicino entro portata, se c'è. */
export function nearestClimbable(trees: TreeSpot[], x: number, z: number): TreeSpot | null {
  let best: TreeSpot | null = null;
  let bd = Infinity;
  for (const t of trees) {
    const d = Math.hypot(t.x - x, t.z - z) - trunkRadius(t);
    if (d < TREE_REACH && d < bd) {
      bd = d;
      best = t;
    }
  }
  return best;
}

/** L'edificio a più piani più vicino entro portata, se c'è. */
export function nearestEnterable(list: Enterable[], x: number, z: number): Enterable | null {
  let best: Enterable | null = null;
  let bd = Infinity;
  for (const b of list) {
    if (x < b.minX - WALL_REACH || x > b.maxX + WALL_REACH || z < b.minZ - WALL_REACH || z > b.maxZ + WALL_REACH) continue;
    const d = distToRing(x, z, b.outer);
    if (d < WALL_REACH && d < bd) {
      bd = d;
      best = b;
    }
  }
  return best;
}

/** Nome del piano in italiano. */
export function floorName(f: number): string {
  return f === 0 ? 'piano terra' : `${f}° piano`;
}
