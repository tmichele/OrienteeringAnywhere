import { describe, expect, it } from 'vitest';
import { Heightfield } from '../src/data/elevation';
import { Cover, CoverGrid, type Feature } from '../src/data/landcover';
import { bankProfile, Bridges, carveChannels, CHANNEL, deckHeightAt, makeDecks, paintWater } from '../src/data/rivers';

// pianura a quota 50 m, 200×200 m, un torrente nord-sud a x = 0 e un fiume est-ovest a z = 60
const half = 100;
const flat = () => {
  const n = 101; // un vertice ogni 2 m
  return new Heightfield(n, half, new Float32Array(n * n).fill(50));
};
const features: Feature[] = [
  { kind: 'line', cover: Cover.STREAM, width: 2.5, pts: [[0, -100], [0, 100]] },
  { kind: 'line', cover: Cover.WATER, width: 12, pts: [[-100, 60], [100, 60]] },
  // ponte stradale sul torrente, corto come in OSM (solo sopra l'acqua)
  { kind: 'line', cover: Cover.ROAD, width: 5, pts: [[-3, -40], [3, -40]], bridge: true },
  // guado sul torrente
  { kind: 'line', cover: Cover.TRACK, width: 3.5, pts: [[-4, 20], [4, 20]], bridge: true, ford: true },
  // ponte sopra una strada, lontano dall'acqua
  { kind: 'line', cover: Cover.PATH, width: 2, pts: [[-60, -60], [-40, -60]], bridge: true },
];

describe('alvei e ponti', () => {
  const hf = flat();
  const water = paintWater(features, 200, half);
  const orig = carveChannels(hf, water);
  const decks = makeDecks(features, water, hf, orig);
  const bridges = new Bridges(decks);

  it('il profilo della sponda scende dal piano al fondo', () => {
    expect(bankProfile(0, 4)).toBe(1);
    expect(bankProfile(4, 4)).toBe(0);
    expect(bankProfile(1, 4)).toBeGreaterThan(bankProfile(3, 4));
  });

  it('i corsi d’acqua scorrono sotto il piano campagna, le sponde salgono', () => {
    expect(hf.heightAt(0, -80)).toBeCloseTo(50 - CHANNEL[Cover.STREAM].depth, 1);
    expect(hf.heightAt(0, 60)).toBeCloseTo(50 - CHANNEL[Cover.WATER].depth, 1);
    expect(hf.heightAt(3, -80)).toBeGreaterThan(hf.heightAt(0, -80));
    expect(hf.heightAt(3, -80)).toBeLessThan(50);
    expect(hf.heightAt(20, -80)).toBe(50); // il campo resta al suo posto
    expect(orig.heightAt(0, -80)).toBe(50);
  });

  it('i ponti stanno al piano, sopra l’acqua; i guadi no', () => {
    expect(decks.length).toBe(1);
    const d = decks[0];
    expect(d.cover).toBe(Cover.ROAD);
    // l'impalcato è stato allungato fin dove le sponde tornano al piano
    expect(d.pts[0][0]).toBeLessThan(-3);
    expect(d.pts[d.pts.length - 1][0]).toBeGreaterThan(3);
    const mid = deckHeightAt(d, 0, -40);
    expect(mid).toBeGreaterThanOrEqual(50);
    expect(mid - hf.heightAt(0, -40)).toBeGreaterThan(1);
    // agli estremi si raccorda al terreno senza gradini
    expect(Math.abs(deckHeightAt(d, d.pts[0][0], -40) - 50)).toBeLessThan(0.3);
    // fuori dal ponte non c'è impalcato
    expect(deckHeightAt(d, 0, -46)).toBe(-Infinity);
    // né oltre i capi
    expect(deckHeightAt(d, d.pts[d.pts.length - 1][0] + 1, -40)).toBe(-Infinity);
  });

  it('si cammina sopra il ponte, nel guado si scende nell’alveo', () => {
    expect(bridges.surfaceAt(hf, 0, -40)).toBeGreaterThan(50);
    expect(bridges.surfaceAt(hf, 0, 20)).toBeLessThan(49);
    expect(bridges.surfaceAt(hf, 40, 0)).toBe(50);
  });

  it('la griglia delle acque non contiene i ponti', () => {
    expect(water.at(0, -40)).toBe(Cover.STREAM);
    expect(water.at(-50, -60)).toBe(Cover.OPEN);
    const g = new CoverGrid(200, half);
    g.paint(features);
    expect(g.at(0, -40)).toBe(Cover.ROAD);
  });
});
