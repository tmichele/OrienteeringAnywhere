import { describe, expect, it } from 'vitest';
import { Cover } from '../src/data/landcover';
import { buildQuery, joinRings, parseOsm, type OsmResponse } from '../src/data/osm';
import { LocalProjection } from '../src/geo';

describe('joinRings', () => {
  it('unisce segmenti anche se orientati al contrario', () => {
    const rings = joinRings([
      [[0, 0], [0, 1]],
      [[1, 1], [0, 1]], // invertito
      [[1, 1], [1, 0], [0, 0]],
    ]);
    expect(rings).toHaveLength(1);
    expect(rings[0][0]).toEqual(rings[0][rings[0].length - 1]);
    expect(rings[0]).toHaveLength(5);
  });
});

describe('parseOsm', () => {
  const proj = new LocalProjection({ lat: 45.3, lon: 11.7 });
  const sq = (d: number) => [
    { lat: 45.3 - d, lon: 11.7 - d },
    { lat: 45.3 - d, lon: 11.7 + d },
    { lat: 45.3 + d, lon: 11.7 + d },
    { lat: 45.3 + d, lon: 11.7 - d },
    { lat: 45.3 - d, lon: 11.7 - d },
  ];

  it('converte way chiuse, linee e multipoligoni', () => {
    const data: OsmResponse = {
      elements: [
        { type: 'way', id: 1, tags: { landuse: 'forest' }, geometry: sq(0.001) },
        { type: 'way', id: 2, tags: { highway: 'track' }, geometry: sq(0.002).slice(0, 3) },
        // rotonda chiusa: resta una linea, non un'area
        { type: 'way', id: 3, tags: { highway: 'residential', junction: 'roundabout' }, geometry: sq(0.0003) },
        { type: 'way', id: 4, tags: { building: 'house', 'building:levels': '3' }, geometry: sq(0.0001) },
        {
          type: 'relation',
          id: 5,
          tags: { type: 'multipolygon', natural: 'water' },
          members: [
            { type: 'way', role: 'outer', geometry: sq(0.003).slice(0, 3) },
            { type: 'way', role: 'outer', geometry: sq(0.003).slice(2) },
            { type: 'way', role: 'inner', geometry: sq(0.0005) },
          ],
        },
        { type: 'node' },
      ],
    };
    const fs = parseOsm(data, proj);
    expect(fs.map((f) => f.cover)).toEqual([Cover.FOREST, Cover.TRACK, Cover.ROAD, Cover.BUILDING, Cover.WATER]);
    const forest = fs[0];
    expect(forest.kind).toBe('area');
    if (forest.kind === 'area') {
      const xs = forest.rings[0].map((p) => p[0]);
      // 0.001° di longitudine a 45.3° ≈ 78 m
      expect(Math.max(...xs)).toBeCloseTo(78.3, 0);
    }
    const b = fs[3];
    expect(b.kind === 'area' && b.building?.eave).toBeCloseTo(9.4);
    expect(b.kind === 'area' && b.building?.style).toBe('house');
    const lake = fs[4];
    expect(lake.kind === 'area' && lake.rings.length).toBe(2);
  });

  it('query Overpass con il riquadro nel formato sud,ovest,nord,est', () => {
    const q = buildQuery({ south: 45.1, west: 11.2, north: 45.3, east: 11.4 });
    expect(q).toContain('way["natural"](45.100000,11.200000,45.300000,11.400000)');
    expect(q).toContain('out geom;');
  });
});
