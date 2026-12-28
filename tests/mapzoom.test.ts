import { describe, expect, it } from 'vitest';
import { anchorFor, detach } from '../src/game/mapview';

// vista lungo un asse: schermo = A + (p − l)·s, A = (1 − k)(S + l·b) + k·C
const screen = (p: number, l: number, z: number, b: number, S: number, C: number) => {
  const k = detach(z);
  const s = b * z;
  return (1 - k) * (S + l * b) + k * C + (p - l) * s;
};

describe('zoom della mappa', () => {
  it('a zoom 1 la carta coincide col foglio, da ~1,7 riempie lo schermo', () => {
    expect(detach(1)).toBe(0);
    expect(detach(1.7)).toBe(1);
    expect(screen(500, 123, 1, 0.5, 100, 640)).toBeCloseTo(100 + 500 * 0.5);
  });

  it('cambiando zoom il punto sotto il cursore resta fermo', () => {
    const b = 0.45;
    const S = 120;
    const C = 640;
    let l = 800;
    let z = 1;
    const f = 300; // cursore
    const mp = (f - S) / b; // punto della mappa sotto il cursore a zoom 1
    for (const nz of [1.2, 1.5, 2, 3.4, 6]) {
      const k = detach(nz);
      const nl = anchorFor(f, mp, b * nz, b, k, S, C);
      if (nl !== null) l = nl;
      z = nz;
      expect(screen(mp, l, z, b, S, C)).toBeCloseTo(f, 6);
    }
  });
});
