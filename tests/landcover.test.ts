import { describe, expect, it } from 'vitest';
import { classifyArea, classifyLine, Cover, CoverGrid, sortFeatures, type Feature } from '../src/data/landcover';

describe('classificazione dei tag OSM', () => {
  it('riconosce boschi, prati, acqua ed edifici', () => {
    expect(classifyArea({ natural: 'wood' })).toBe(Cover.FOREST);
    expect(classifyArea({ landuse: 'forest' })).toBe(Cover.FOREST);
    expect(classifyArea({ landuse: 'meadow' })).toBe(Cover.GRASS);
    expect(classifyArea({ natural: 'water', water: 'lake' })).toBe(Cover.WATER);
    expect(classifyArea({ building: 'yes', landuse: 'residential' })).toBe(Cover.BUILDING);
    expect(classifyArea({ building: 'no', landuse: 'farmland' })).toBe(Cover.FARMLAND);
    expect(classifyArea({ amenity: 'school' })).toBeNull();
  });

  it('classifica le linee con larghezze sensate e ignora le gallerie', () => {
    expect(classifyLine({ highway: 'path' })).toEqual({ cover: Cover.PATH, width: 2 });
    expect(classifyLine({ waterway: 'river', width: '30' })).toEqual({ cover: Cover.WATER, width: 30 });
    expect(classifyLine({ waterway: 'stream' })?.cover).toBe(Cover.STREAM);
    expect(classifyLine({ highway: 'primary', tunnel: 'yes' })).toBeNull();
    expect(classifyLine({ natural: 'cliff' })?.cover).toBe(Cover.CLIFF);
  });
});

describe('CoverGrid', () => {
  it('riempie un quadrato e lascia il resto aperto', () => {
    const g = new CoverGrid(100, 50); // celle da 1 m su [-50, 50]
    g.fillPolygon([[[-10, -10], [10, -10], [10, 10], [-10, 10]]], Cover.FOREST);
    expect(g.at(0, 0)).toBe(Cover.FOREST);
    expect(g.at(9.6, -9.6)).toBe(Cover.FOREST);
    expect(g.at(10.6, 0)).toBe(Cover.OPEN);
    expect(g.at(0, -30)).toBe(Cover.OPEN);
    let n = 0;
    for (const v of g.data) if (v === Cover.FOREST) n++;
    expect(n).toBe(400);
  });

  it('rispetta i buchi (regola pari/dispari)', () => {
    const g = new CoverGrid(100, 50);
    g.fillPolygon(
      [
        [[-20, -20], [20, -20], [20, 20], [-20, 20]],
        [[-5, -5], [5, -5], [5, 5], [-5, 5]],
      ],
      Cover.WATER,
    );
    expect(g.at(-15, 0)).toBe(Cover.WATER);
    expect(g.at(0, 0)).toBe(Cover.OPEN);
  });

  it('disegna linee spesse e continue anche se strette', () => {
    const g = new CoverGrid(200, 50); // celle da 0.5 m
    g.strokeLine([[-40, 0], [40, 0]], 4, Cover.ROAD);
    expect(g.at(0, 1.7)).toBe(Cover.ROAD);
    expect(g.at(0, 2.6)).toBe(Cover.OPEN);
    const g2 = new CoverGrid(50, 50); // celle da 2 m, sentiero da 1 m in diagonale
    g2.strokeLine([[-40, -40], [40, 40]], 1, Cover.PATH);
    for (let t = -38; t <= 38; t += 1) expect(g2.at(t, t)).toBe(Cover.PATH);
  });

  it('dipinge per priorità: il fiume interrompe la strada, il ponte passa sopra', () => {
    const fs: Feature[] = [
      { kind: 'line', cover: Cover.ROAD, width: 6, pts: [[0, -40], [0, 40]], bridge: true },
      { kind: 'line', cover: Cover.WATER, width: 10, pts: [[-40, 0], [40, 0]] },
      { kind: 'line', cover: Cover.ROAD, width: 6, pts: [[-30, -40], [-30, 40]] },
      { kind: 'area', cover: Cover.FOREST, rings: [[[-50, -50], [50, -50], [50, 50], [-50, 50]]] },
    ];
    expect(sortFeatures(fs).map((f) => f.cover)).toEqual([Cover.FOREST, Cover.ROAD, Cover.WATER, Cover.ROAD]);
    const g = new CoverGrid(100, 50);
    g.paint(fs);
    expect(g.at(0, 0)).toBe(Cover.ROAD);
    expect(g.at(-30, 0)).toBe(Cover.WATER);
    expect(g.at(-30, 20)).toBe(Cover.ROAD);
    expect(g.at(20, 0)).toBe(Cover.WATER);
    expect(g.at(20, 20)).toBe(Cover.FOREST);
  });
});
