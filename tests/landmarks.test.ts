import { describe, expect, it } from 'vitest';
import { axisAim } from '../src/game/aim';
import { LocalProjection } from '../src/geo';
import { Cover, CoverGrid } from '../src/data/landcover';
import { bellTowerLabel, churchLabel, extractPois, paintPois, poiKind } from '../src/data/landmarks';
import { buildingInfo, parseOsm, type OsmResponse } from '../src/data/osm';

const proj = new LocalProjection({ lat: 45.3, lon: 11.7 });
// (x, z) locali → geometria OSM
const ll = (x: number, z: number) => {
  const p = proj.toLatLon(x, z);
  return { lat: p.lat, lon: p.lon };
};
const rectWay = (tags: Record<string, string>, x0: number, z0: number, x1: number, z1: number) => ({
  type: 'way' as const,
  id: Math.floor(Math.random() * 1e9),
  tags,
  geometry: [ll(x0, z0), ll(x1, z0), ll(x1, z1), ll(x0, z1), ll(x0, z0)],
});
const node = (tags: Record<string, string>, x: number, z: number) => ({ type: 'node' as const, ...ll(x, z), tags });

describe('punti di riferimento', () => {
  it('riconosce i tipi dai tag', () => {
    expect(poiKind({ man_made: 'tower', 'tower:type': 'bell_tower' })).toBe('campanile');
    expect(poiKind({ building: 'bell_tower' })).toBe('campanile');
    expect(poiKind({ man_made: 'water_tower' })).toBe('serbatoio');
    expect(poiKind({ man_made: 'mast' })).toBe('antenna');
    expect(poiKind({ man_made: 'tower', 'tower:type': 'communication' })).toBe('antenna');
    expect(poiKind({ man_made: 'chimney' })).toBe('ciminiera');
    expect(poiKind({ historic: 'wayside_shrine' })).toBe('capitello');
    expect(poiKind({ historic: 'wayside_cross' })).toBe('croce');
    expect(poiKind({ natural: 'peak' })).toBe('vetta');
    expect(poiKind({ historic: 'memorial', memorial: 'war_memorial' })).toBe('monumento');
    expect(poiKind({ historic: 'memorial', memorial: 'plaque' })).toBeNull();
    expect(poiKind({ building: 'house' })).toBeNull();
    expect(buildingInfo({ building: 'yes', man_made: 'campanile' }).landmark).toBe(true);
    expect(buildingInfo({ building: 'church' }).landmark).toBeUndefined();
  });

  it('nomi in italiano', () => {
    expect(churchLabel('San Giorgio')).toBe('Chiesa di San Giorgio');
    expect(churchLabel('Pieve di San Floriano')).toBe('Pieve di San Floriano');
    expect(churchLabel(undefined)).toBe('Chiesa');
    expect(bellTowerLabel('Chiesa di San Giorgio')).toBe('Campanile di San Giorgio');
    expect(bellTowerLabel('Duomo di Treviso')).toBe('Campanile · Duomo di Treviso');
  });

  const data: OsmResponse = {
    elements: [
      // chiesa grande senza campanile in OSM: gliene viene affiancato uno
      rectWay({ building: 'church', name: 'San Giorgio' }, -10, -6, 20, 6),
      // casa appiccicata a un lato della chiesa
      rectWay({ building: 'house' }, -10, 7, 0, 15),
      // cappella segnata solo dal nodo di culto dentro un edificio qualunque
      rectWay({ building: 'yes' }, 100, 100, 110, 108),
      node({ amenity: 'place_of_worship', name: 'Santa Lucia' }, 105, 104),
      // campanile disegnato come edificio vicino a un'altra chiesa (niente campanile aggiunto)
      rectWay({ building: 'church' }, -120, -10, -90, 4),
      rectWay({ building: 'yes', man_made: 'bell_tower', height: '45' }, -86, -10, -81, -5),
      node({ historic: 'wayside_shrine', name: 'Madonna del Carmine' }, 50, -50),
      // torre dell'acqua come nodo dentro un piccolo edificio: l'edificio diventa la torre
      rectWay({ building: 'yes' }, 200, 0, 208, 8),
      node({ man_made: 'water_tower' }, 204, 4),
    ],
  };

  it('dagli elementi OSM a chiese, campanili e capitelli', () => {
    const features = parseOsm(data, proj);
    const grid = new CoverGrid(600, 300);
    grid.paint(features);
    const pois = extractPois(data, proj, features, 300, grid);
    const kinds = pois.map((p) => `${p.kind}:${p.label}`).sort();
    expect(kinds).toContain('chiesa:Chiesa di San Giorgio');
    expect(kinds).toContain('chiesa:Chiesa di Santa Lucia');
    expect(kinds).toContain('capitello:Capitello · Madonna del Carmine');
    expect(kinds).toContain('serbatoio:Torre dell’acqua');
    // un solo campanile aggiunto (San Giorgio), più quello già in OSM
    const towers = pois.filter((p) => p.kind === 'campanile');
    expect(towers.length).toBe(2);
    const added = towers.find((t) => t.label === 'Campanile di San Giorgio')!;
    expect(added).toBeTruthy();
    // accanto alla chiesa, fuori da ogni edificio
    expect(Math.hypot(added.x - 5, added.z)).toBeLessThan(25);
    expect(grid.at(added.x, added.z)).not.toBe(Cover.BUILDING);
    const osmTower = towers.find((t) => t !== added)!;
    expect(osmTower.height).toBe(45);
    expect(Math.hypot(osmTower.x + 83.5, osmTower.z + 7.5)).toBeLessThan(1);
    // la cappella è diventata una chiesa; la torre dell'acqua non è più un edificio qualunque
    const chapel = features.find((f) => f.kind === 'area' && f.building?.name === 'Santa Lucia');
    expect(chapel && chapel.kind === 'area' && chapel.building?.style).toBe('church');
    const wt = pois.find((p) => p.kind === 'serbatoio')!;
    expect(Math.hypot(wt.x - 204, wt.z - 4)).toBeLessThan(0.5);
    // le basi di torri e campanili bloccano il passaggio
    paintPois(grid, pois);
    expect(grid.at(added.x, added.z)).toBe(Cover.BUILDING);
  });

  it('col mirino si riconosce un campanile anche lontano, ma non di fianco', () => {
    const o: [number, number, number] = [0, 2, 0];
    const dir = (x: number, y: number, z: number): [number, number, number] => {
      const l = Math.hypot(x - o[0], y - o[1], z - o[2]);
      return [(x - o[0]) / l, (y - o[1]) / l, (z - o[2]) / l];
    };
    expect(axisAim(o, dir(0, 20, -800), 0, -800, 0, 45, 2.5)).not.toBeNull();
    expect(axisAim(o, dir(0, 80, -800), 0, -800, 0, 45, 2.5)).toBeNull(); // sopra la cuspide
    expect(axisAim(o, dir(60, 20, -800), 0, -800, 0, 45, 2.5)).toBeNull();
    expect(axisAim(o, dir(0, 20, 800), 0, -800, 0, 45, 2.5)).toBeNull(); // alle spalle
    // col binocolo la tolleranza si stringe
    expect(axisAim(o, dir(10, 20, -800), 0, -800, 0, 45, 2.5)).not.toBeNull();
    expect(axisAim(o, dir(10, 20, -800), 0, -800, 0, 45, 2.5, 1 / 8)).toBeNull();
  });
});
