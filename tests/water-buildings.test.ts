import { describe, expect, it } from 'vitest';
import { classifyLine, Cover, CoverGrid, type Feature } from '../src/data/landcover';
import { buildingInfo } from '../src/data/osm';
import { Reachability } from '../src/game/reachability';
import { cleanRing, orientedBox, signedArea } from '../src/world/buildings';

describe('corsi d’acqua e ponti', () => {
  it('i ruscelli non si attraversano, i ponti e i guadi sì', () => {
    expect(classifyLine({ highway: 'path', bridge: 'yes' })?.bridge).toBe(true);
    expect(classifyLine({ highway: 'track', ford: 'yes' })?.bridge).toBe(true);
    expect(classifyLine({ highway: 'path' })?.bridge).toBeUndefined();
    // un torrente intubato (culvert) non interrompe la strada
    expect(classifyLine({ waterway: 'stream', tunnel: 'culvert' })).toBeNull();
  });

  it('strada senza ponte interrotta dal fiume, ponte che passa sopra', () => {
    const fs: Feature[] = [
      { kind: 'line', cover: Cover.WATER, width: 10, pts: [[-50, 0], [50, 0]] },
      { kind: 'line', cover: Cover.ROAD, width: 6, pts: [[-20, -40], [-20, 40]] },
      { kind: 'line', cover: Cover.ROAD, width: 6, pts: [[20, -40], [20, 40]], bridge: true },
    ];
    const g = new CoverGrid(100, 50);
    g.paint(fs);
    expect(g.at(-20, 0)).toBe(Cover.WATER);
    expect(g.at(20, 0)).toBe(Cover.ROAD);
  });
});

describe('Reachability', () => {
  const g = new CoverGrid(100, 50); // celle da 1 m
  // fiume orizzontale che taglia tutta l'area
  g.strokeLine([[-60, 10], [60, 10]], 6, Cover.STREAM);

  it('senza ponte la riva più piccola resta esclusa', () => {
    const r = new Reachability(g, 50);
    expect(r.ok(0, -20)).toBe(true); // sponda nord, più grande
    expect(r.ok(0, 30)).toBe(false); // sponda sud
    expect(r.ok(0, 10)).toBe(false); // acqua
    const [x, z] = r.nearest(0, 30)!;
    expect(r.ok(x, z)).toBe(true);
    expect(z).toBeLessThan(10);
  });

  it('con un ponte le due rive sono collegate', () => {
    const g2 = new CoverGrid(100, 50);
    g2.paint([
      { kind: 'line', cover: Cover.STREAM, width: 6, pts: [[-60, 10], [60, 10]] },
      { kind: 'line', cover: Cover.PATH, width: 2, pts: [[0, 0], [0, 20]], bridge: true },
    ]);
    const r = new Reachability(g2, 50);
    expect(r.ok(0, -20)).toBe(true);
    expect(r.ok(10, 30)).toBe(true);
  });
});

describe('edifici', () => {
  it('tipo e altezza dai tag', () => {
    expect(buildingInfo({ building: 'industrial' }).style).toBe('industrial');
    expect(buildingInfo({ building: 'garage' }).style).toBe('shed');
    expect(buildingInfo({ building: 'yes', 'building:levels': '5' }).style).toBe('block');
    expect(buildingInfo({ building: 'church' }).style).toBe('church');
    const h = buildingInfo({ building: 'house', 'building:levels': '2', 'building:colour': '#ffcc00', 'roof:shape': 'hipped' });
    expect(h).toMatchObject({ style: 'house', eave: 6.4, wallColor: '#ffcc00', roofShape: 'hipped', type: 'house' });
    expect(buildingInfo({ building: 'barn', 'building:material': 'brick', 'roof:material': 'roof_tiles' })).toMatchObject({
      style: 'shed', eave: 6.2, type: 'barn', material: 'brick', roofMaterial: 'roof_tiles',
    });
  });

  it('anello pulito, area e rettangolo orientato', () => {
    const ring = cleanRing([[0, 0], [10, 0], [10, 0], [10, 4], [0, 4], [0, 0]]);
    expect(ring).toHaveLength(4);
    expect(Math.abs(signedArea(ring))).toBeCloseTo(40);
    // rettangolo 10×4 ruotato di 30°
    const a = Math.PI / 6;
    const rot = ring.map(([x, z]) => [x * Math.cos(a) - z * Math.sin(a) + 5, x * Math.sin(a) + z * Math.cos(a) - 3] as [number, number]);
    const b = orientedBox(rot);
    expect(b.L).toBeCloseTo(5);
    expect(b.W).toBeCloseTo(2);
    expect(Math.abs(b.ux * Math.cos(a) + b.uz * Math.sin(a))).toBeCloseTo(1); // asse lungo lungo il lato da 10
  });
});
