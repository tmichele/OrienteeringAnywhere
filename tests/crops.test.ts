import { describe, expect, it } from 'vitest';
import { CROPS, cropFromHash, farmLot, type CropKind } from '../src/data/crops';
import { Cover, CoverGrid } from '../src/data/landcover';
import { cropAt } from '../src/world/crops';

describe('colture', () => {
  it('le frequenze sommano a 1 e il mais è la coltura più diffusa', () => {
    const total = Object.values(CROPS).reduce((a, c) => a + c.share, 0);
    expect(total).toBeCloseTo(1, 6);
    const counts: Partial<Record<CropKind, number>> = {};
    for (let i = 0; i < 1000; i++) {
      const k = cropFromHash(i / 1000);
      counts[k] = (counts[k] ?? 0) + 1;
    }
    expect(counts.mais).toBeGreaterThan(300);
    expect(CROPS.mais.height).toBeGreaterThan(2);
    expect(CROPS.soia.height).toBeLessThan(1);
  });

  it('un appezzamento ha una sola coltura, con capezzagne ai bordi', () => {
    const seen = new Set<string>();
    let edges = 0;
    let n = 0;
    for (let x = 0; x < 2000; x += 7)
      for (let z = 0; z < 2000; z += 7) {
        const lot = farmLot(x, z);
        seen.add(lot.crop);
        if (lot.edge) edges++;
        n++;
      }
    expect(seen.size).toBe(6);
    expect(edges / n).toBeGreaterThan(0.01);
    expect(edges / n).toBeLessThan(0.12);
    // punti vicini al centro dello stesso appezzamento: stessa coltura e stessi filari
    const a = farmLot(1000, 1000);
    const b = farmLot(1000.5, 1000.4);
    expect(b.crop).toBe(a.crop);
    expect(b.alongX).toBe(a.alongX);
  });

  it('le piante crescono solo nei campi coltivati', () => {
    const grid = new CoverGrid(200, 100);
    grid.data.fill(Cover.GRASS);
    expect(cropAt(grid, 0, 0)).toBeNull();
    grid.data.fill(Cover.FARMLAND);
    let plants = 0;
    for (let x = -95; x < 95; x += 5) for (let z = -95; z < 95; z += 5) if (cropAt(grid, x, z)) plants++;
    expect(plants).toBeGreaterThan(0);
  });
});
