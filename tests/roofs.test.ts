import { describe, expect, it } from 'vitest';
import { Heightfield } from '../src/data/elevation';
import { Cover, type Feature, type Pt } from '../src/data/landcover';
import { gradeBuildings } from '../src/data/roads';
import { orientedBox } from '../src/world/buildings';
import { roofPlan } from '../src/world/roofplan';

describe('tetti a falde su piante non rettangolari', () => {
  // L: corpo 18 × 10 lungo x, ala 10 × 12 che sporge verso +z
  const L: Pt[] = [
    [0, 0],
    [18, 0],
    [18, 10],
    [10, 10],
    [10, 22],
    [0, 22],
  ];

  it('la casa a L ha un corpo e un\'ala col colmo perpendicolare, tagliata sul colmo del corpo', () => {
    const rects = roofPlan(L, orientedBox(L))!;
    expect(rects).toHaveLength(2);
    const [main, wing] = rects;
    // colmi perpendicolari
    expect(Math.abs(main.ux * wing.ux + main.uz * wing.uz)).toBeLessThan(1e-6);
    // l'ala parte dal colmo del corpo: la testata interna è nascosta, quella esterna no
    expect(wing.hidden.filter(Boolean)).toHaveLength(1);
    expect(main.hidden).toEqual([false, false]);
    expect(main.W).toBeCloseTo(5, 1);
    expect(wing.W).toBeCloseTo(5, 1);
  });

  it('la casa a T e quella a U si coprono con pochi rettangoli', () => {
    const T: Pt[] = [
      [0, 0], [24, 0], [24, 9], [16, 9], [16, 20], [8, 20], [8, 9], [0, 9],
    ];
    const U: Pt[] = [
      [0, 0], [30, 0], [30, 25], [21, 25], [21, 9], [9, 9], [9, 25], [0, 25],
    ];
    expect(roofPlan(T, orientedBox(T))!.length).toBe(2);
    expect(roofPlan(U, orientedBox(U))!.length).toBe(3);
  });

  it('un\'ala più larga del corpo è meno ripida, così il colmo non lo supera', () => {
    const P: Pt[] = [
      [0, 0], [30, 0], [30, 8], [20, 8], [20, 14], [6, 14], [6, 8], [0, 8],
    ];
    const rects = roofPlan(P, orientedBox(P))!;
    const wing = rects.find((r) => r.pitch < 1);
    expect(wing).toBeDefined();
    const main = rects[0];
    expect(wing!.W * wing!.pitch).toBeCloseTo(main.W, 1);
  });

  it('le piante con muri obliqui restano senza pianta del tetto', () => {
    const odd: Pt[] = [
      [0, 0], [14, 0], [18, 9], [6, 14], [0, 8],
    ];
    expect(roofPlan(odd, orientedBox(odd))).toBeNull();
  });
});

describe('edifici sui pendii', () => {
  const n = 65;
  const half = 64;
  const slope = (k: number) => {
    const heights = new Float32Array(n * n);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) heights[i * n + j] = (-half + j * 2) * k;
    return new Heightfield(n, half, heights);
  };
  const house = (x: number, z: number): Feature =>
    ({
      kind: 'area',
      cover: Cover.BUILDING,
      rings: [[[x, z], [x + 12, z], [x + 12, z + 9], [x, z + 9]]],
      building: { style: 'house', eave: 6 },
    }) as unknown as Feature;

  it('su un pendio dolce il terreno sotto la casa viene spianato', () => {
    const hf = slope(0.1);
    gradeBuildings(hf, [house(0, 0)]);
    const hs = [[0, 0], [12, 0], [12, 9], [0, 9], [6, 4.5], [-1, 4], [13, 4]].map(([x, z]) => hf.heightAt(x, z));
    for (const h of hs) expect(h).toBeCloseTo(hs[0], 3);
    // lontano il pendio resta com'era
    expect(hf.heightAt(40, 4)).toBeCloseTo(4, 3);
  });

  it('su un pendio ripido il terreno resta com\'è', () => {
    const hf = slope(0.4);
    const before = hf.heightAt(12, 4);
    gradeBuildings(hf, [house(0, 0)]);
    expect(hf.heightAt(12, 4)).toBeCloseTo(before, 5);
  });
});
