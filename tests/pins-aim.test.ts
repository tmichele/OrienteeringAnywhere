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
