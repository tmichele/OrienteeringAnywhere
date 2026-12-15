import { describe, expect, it } from 'vitest';
import { decodeTerrarium, Heightfield, latToTileY, lonToTileX } from '../src/data/elevation';
import { LocalProjection } from '../src/geo';

describe('LocalProjection', () => {
  it('andata e ritorno e orientamento (x = est, z = sud)', () => {
    const p = new LocalProjection({ lat: 45.5, lon: 11.9 });
    const [x, z] = p.toLocal(45.51, 11.91);
    expect(x).toBeGreaterThan(0);
    expect(z).toBeLessThan(0); // più a nord = z negativa
    expect(-z).toBeCloseTo(1113.2, 0);
    const back = p.toLatLon(x, z);
    expect(back.lat).toBeCloseTo(45.51, 9);
    expect(back.lon).toBeCloseTo(11.91, 9);
  });
});

describe('altimetria', () => {
  it('decodifica terrarium', () => {
    expect(decodeTerrarium(128, 0, 0)).toBe(0);
    expect(decodeTerrarium(129, 44, 128)).toBeCloseTo(300.5, 5);
  });

  it('coordinate delle tile (Padova, zoom 14)', () => {
    expect(Math.floor(lonToTileX(11.8768, 14))).toBe(8732);
    expect(Math.floor(latToTileY(45.4064, 14))).toBe(5867);
  });

  it('heightAt coincide coi vertici e interpola sui triangoli della mesh', () => {
    // griglia 3×3 su [-10, 10]: cella 10 m
    const h = new Float32Array([0, 0, 0, 0, 10, 0, 0, 0, 0]);
    const hf = new Heightfield(3, 10, h);
    expect(hf.heightAt(0, 0)).toBeCloseTo(10);
    expect(hf.heightAt(-10, -10)).toBeCloseTo(0);
    // a metà del lato tra vertice centrale (10) e (10, 0)
    expect(hf.heightAt(5, 0)).toBeCloseTo(5);
    // fuori dai bordi: bloccato al bordo
    expect(hf.heightAt(-50, 0)).toBeCloseTo(0);
    expect(hf.min()).toBe(0);
    expect(hf.max()).toBe(10);
  });
});
