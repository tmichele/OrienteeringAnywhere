import { describe, expect, it } from 'vitest';
import { Heightfield } from '../src/data/elevation';
import { Cover, CoverGrid, type Pt } from '../src/data/landcover';
import { distToRing, floorName, nearestClimbable, nearestEnterable } from '../src/game/interact';
import { cardinal, floorsOf, signedArea, windowSpots, type Enterable } from '../src/world/buildings';
import { crownBase, placeTrees, treeTop, type TreeSpot } from '../src/world/vegetation';

/** Rettangolo 20 × 10 m centrato nell'origine, orientato come in makeBuildings (area negativa). */
function rect(): Pt[] {
  let r: Pt[] = [[-10, -5], [10, -5], [10, 5], [-10, 5]];
  if (signedArea(r) > 0) r = r.slice().reverse();
  return r;
}

describe('edifici a più piani', () => {
  it('piani dalla gronda', () => {
    expect(floorsOf({ style: 'house', eave: 6.2 })).toBe(2);
    expect(floorsOf({ style: 'block', eave: 12.5 })).toBe(4);
    expect(floorsOf({ style: 'block', eave: 5 * 3 + 0.4 })).toBe(5);
    expect(floorsOf({ style: 'shed', eave: 3 })).toBe(1);
  });

  it('punti cardinali (x = est, z = sud)', () => {
    expect(cardinal(0, -1)).toBe('nord');
    expect(cardinal(1, 0)).toBe('est');
    expect(cardinal(0, 1)).toBe('sud');
    expect(cardinal(-1, 0)).toBe('ovest');
    expect(cardinal(0.7, -0.7)).toBe('nord-est');
  });

  it('una finestra per lato, al centro del muro, con la normale verso fuori', () => {
    const w = windowSpots(rect());
    expect(w.map((x) => x.dir).sort()).toEqual(['est', 'nord', 'ovest', 'sud']);
    for (const s of w) {
      // la normale punta lontano dal centro dell'edificio
      expect(s.x * s.nx + s.z * s.nz).toBeGreaterThan(0);
      expect(distToRing(s.x, s.z, rect())).toBeLessThan(1e-9);
    }
    const nord = w.find((x) => x.dir === 'nord')!;
    expect(nord.z).toBeCloseTo(-5);
    expect(nord.x).toBeCloseTo(0);
  });

  it('si entra solo vicino ai muri', () => {
    const b: Enterable = { outer: rect(), ground: 0, floors: 3, windows: windowSpots(rect()), minX: -10, maxX: 10, minZ: -5, maxZ: 5 };
    expect(nearestEnterable([b], 0, -6.5)).toBe(b); // 1,5 m dal muro nord
    expect(nearestEnterable([b], 0, -9)).toBeNull();
    expect(nearestEnterable([b], 30, 0)).toBeNull();
    expect(floorName(0)).toBe('piano terra');
    expect(floorName(2)).toBe('2° piano');
  });
});

describe('alberi scalabili', () => {
  const half = 150;
  const n = 31;
  const hf = new Heightfield(n, half, new Float32Array(n * n));
  const grid = new CoverGrid(300, half);
  grid.fillPolygon([[[-150, -150], [150, -150], [150, 150], [-150, 150]]], Cover.FOREST);
  const trees = placeTrees(hf, grid);

  it('solo alcuni, e solo tra i più grandi', () => {
    const climb = trees.filter((t) => t.climbable);
    expect(climb.length).toBeGreaterThan(5);
    expect(climb.length).toBeLessThan(trees.length * 0.12);
    for (const t of climb) {
      expect(['broadleaf', 'conifer']).toContain(t.kind);
      expect(t.scale * t.stretch).toBeGreaterThan(1.2);
      expect(treeTop(t)).toBeGreaterThan(15);
      expect(crownBase(t)).toBeLessThan(treeTop(t));
    }
  });

  it('ci si arrampica solo stando accanto al tronco', () => {
    const t: TreeSpot = { x: 5, z: 5, y: 0, kind: 'broadleaf', scale: 1.3, rot: 0, stretch: 1.1, climbable: true };
    expect(nearestClimbable([t], 5.9, 5)).toBe(t);
    expect(nearestClimbable([t], 8, 5)).toBeNull();
  });
});

import { bearing, bearingLabel, handShake } from '../src/game/binoculars';

describe('binocolo', () => {
  it('rilevamento in gradi dalla rotazione della visuale', () => {
    expect(bearing(0)).toBe(0); // nord
    expect(bearing(-Math.PI / 2)).toBe(90); // est (yaw negativo = verso destra)
    expect(bearing(Math.PI)).toBe(180);
    expect(bearing(Math.PI / 2)).toBe(270); // ovest
    expect(bearing(-0.0001)).toBe(0);
    expect(bearingLabel(-Math.PI / 2)).toBe('090° E');
    expect(bearingLabel((-225 * Math.PI) / 180)).toBe('225° SO');
  });

  it('il tremolio delle mani resta piccolo', () => {
    for (let t = 0; t < 20; t += 0.37) for (const v of handShake(t)) expect(Math.abs(v)).toBeLessThan(0.002);
  });
});
