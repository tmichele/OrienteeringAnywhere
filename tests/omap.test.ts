import { describe, expect, it } from 'vitest';
import { Heightfield } from '../src/data/elevation';
import { Cover, CoverGrid } from '../src/data/landcover';
import { contourInterval, ISOM, renderMapRaster } from '../src/world/omap';

const pix = (r: { rgba: Uint8ClampedArray; size: number }, px: number, py: number) =>
  Array.from(r.rgba.slice((py * r.size + px) * 4, (py * r.size + px) * 4 + 3));

describe('mappa da orienteering', () => {
  const half = 100;
  // pendio uniforme verso est: 0 m a ovest, 40 m a est
  const n = 51;
  const h = new Float32Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) h[i * n + j] = (j / (n - 1)) * 40;
  const hf = new Heightfield(n, half, h);

  it('equidistanza in base al dislivello', () => {
    expect(contourInterval(50)).toBe(2.5);
    expect(contourInterval(200)).toBe(5);
    expect(contourInterval(500)).toBe(10);
    expect(contourInterval(1500)).toBe(20);
  });

  it('colori ISOM: bosco bianco, prato giallo, sentiero sottile non perso', () => {
    const grid = new CoverGrid(200, half);
    grid.fillPolygon([[[-100, -100], [0, -100], [0, 100], [-100, 100]]], Cover.FOREST);
    grid.fillPolygon([[[0, -100], [100, -100], [100, 100], [0, 100]]], Cover.GRASS);
    // sentiero largo 1 m in direzione nord-sud a x = 50
    grid.strokeLine([[50, -100], [50, 100]], 1, Cover.PATH);
    const flat = new Heightfield(n, half, new Float32Array(n * n));
    const r = renderMapRaster(grid, flat, half, 50); // 4 m per pixel
    expect(pix(r, 10, 25)).toEqual([255, 255, 255]);
    expect(pix(r, 40, 25)).toEqual(ISOM.yellow);
    // la colonna del sentiero contiene pixel neri anche se il sentiero è più stretto del pixel
    const col = Math.floor((50 + half) / r.mpp);
    let dark = 0;
    for (let y = 0; y < 50; y++) if (pix(r, col, y)[0] < 60) dark++;
    expect(dark).toBeGreaterThan(20);
  });

  it('curve di livello sul pendio, nessuna in piano', () => {
    const grid = new CoverGrid(200, half);
    grid.fillPolygon([[[-100, -100], [100, -100], [100, 100], [-100, 100]]], Cover.FOREST);
    const r = renderMapRaster(grid, hf, half, 100);
    expect(r.interval).toBe(2.5);
    // lungo una riga: 40 m di dislivello / 2,5 m = ~16 curve
    let brown = 0;
    for (let x = 0; x < 100; x++) {
      const [R, G, B] = pix(r, x, 50);
      if (R === ISOM.brown[0] && G === ISOM.brown[1] && B === ISOM.brown[2]) brown++;
    }
    expect(brown).toBeGreaterThanOrEqual(15);
    expect(brown).toBeLessThanOrEqual(24); // le direttrici sono larghe 2 pixel
    const flat = renderMapRaster(grid, new Heightfield(n, half, new Float32Array(n * n)), half, 100);
    for (let x = 0; x < 100; x++) expect(pix(flat, x, 50)).not.toEqual(ISOM.brown);
  });
});
