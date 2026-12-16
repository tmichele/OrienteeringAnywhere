import { describe, expect, it } from 'vitest';
import type { Pt } from '../src/data/landcover';
import { rayTerrain } from '../src/game/aim';
import { nearestLandmark, pointInRing, togglePin, type Landmark } from '../src/game/pins';

const house: Pt[] = [[0, 0], [30, 0], [30, 20], [0, 20]];
const landmarks: Landmark[] = [
  { x: 15, z: 10, kind: 'casa', ring: house },
  { x: 100, z: 100, kind: 'albero' },
];

describe('segnaposto sulla mappa', () => {
  it('punto nel poligono', () => {
    expect(pointInRing(5, 5, house)).toBe(true);
    expect(pointInRing(35, 5, house)).toBe(false);
  });

  it('una casa grande si aggancia cliccandoci dentro, anche lontano dal centro', () => {
    expect(nearestLandmark(landmarks, 28, 2, 14)?.kind).toBe('casa');
    expect(nearestLandmark(landmarks, 107, 104, 14)?.kind).toBe('albero');
    expect(nearestLandmark(landmarks, 60, 60, 14)).toBeNull();
  });

  it('mette segnaposto con lettere, agganciati, e li toglie', () => {
    let pins = togglePin([], 28, 2, landmarks, 14);
    expect(pins).toEqual([{ x: 15, z: 10, label: 'A', kind: 'casa' }]);
    pins = togglePin(pins, 60, 60, landmarks, 14);
    expect(pins[1]).toEqual({ x: 60, z: 60, label: 'B', kind: 'punto' });
    pins = togglePin(pins, 102, 99, landmarks, 14);
    expect(pins[2]).toMatchObject({ x: 100, z: 100, label: 'C', kind: 'albero' });
    // di nuovo sulla stessa casa, in un altro punto: lo toglie
    pins = togglePin(pins, 2, 18, landmarks, 14);
    expect(pins.map((p) => p.label)).toEqual(['B', 'C']);
    // la lettera libera viene riusata
    pins = togglePin(pins, 5, 5, landmarks, 14);
    expect(pins[2].label).toBe('A');
  });
});

describe('mira', () => {
  const hill = (x: number, _z: number) => (x > 100 ? (x - 100) * 0.5 : 0);

  it('trova il terreno lungo il raggio', () => {
    // dritto in basso da 10 m
    expect(rayTerrain(hill, [0, 10, 0], [0, -1, 0], 100)).toBeCloseTo(10, 2);
    // orizzontale a 20 m di quota: tocca la collina dove (x - 100) * 0.5 = 20, cioè x = 140
    expect(rayTerrain(hill, [0, 20, 0], [1, 0, 0], 1000)).toBeCloseTo(140, 1);
    // verso il cielo: niente
    expect(rayTerrain(hill, [0, 20, 0], [0, 1, 0], 1000)).toBeNull();
  });
});

import * as THREE from 'three';
import { pinShapeHit } from '../src/game/pins';
import { poleAimError } from '../src/world/waypoints';

describe('rimozione dei segnaposto', () => {
  it('sulla mappa: clic sulla testa con la lettera o sul gambo, non accanto', () => {
    const s = 26; // raggio della testa in pixel della mappa
    expect(pinShapeHit(500, 500 - 1.9 * s, 500, 500, s)).toBe(true); // centro della testa
    expect(pinShapeHit(500 + s * 0.9, 500 - 2.2 * s, 500, 500, s)).toBe(true); // bordo della testa
    expect(pinShapeHit(503, 490, 500, 500, s)).toBe(true); // gambo, vicino alla punta
    expect(pinShapeHit(500 + 3 * s, 500, 500, 500, s)).toBe(false);
    expect(pinShapeHit(500, 500 - 4 * s, 500, 500, s)).toBe(false);
  });

  it('nel mondo: puntando il palo o il numero, anche da lontano', () => {
    const o = new THREE.Vector3(0, 2, 0);
    const hit = (tx: number, ty: number, tz: number) =>
      poleAimError(o, new THREE.Vector3(tx, ty, tz).sub(o).normalize(), 100, 10, 0) < Infinity;
    expect(hit(100, 12, 0)).toBe(true); // il palo
    expect(hit(100, 17, 0)).toBe(true); // il numero sopra il palo
    expect(hit(100, 2, 0)).toBe(false); // sotto, verso la casa
    expect(hit(100, 12, 30)).toBe(false); // di lato
    expect(hit(-100, 12, 0)).toBe(false); // alle spalle
  });
});
