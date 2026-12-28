import { describe, expect, it } from 'vitest';
import { Cover } from '../src/data/landcover';
import { vegClass, vegSpeedFactor } from '../src/world/undergrowth';
import { ISOM, tint } from '../src/world/omap';

describe('percorribilità della vegetazione (verdi ISOM)', () => {
  const sample = (c: Cover) => {
    const n = [0, 0, 0, 0];
    for (let x = -1000; x < 1000; x += 7) for (let z = -1000; z < 1000; z += 7) n[vegClass(c, x, z)]++;
    return n.map((v) => v / n.reduce((a, b) => a + b));
  };

  it('il bosco è per lo più bianco con macchie verdi; la boscaglia è per lo più verde 50%', () => {
    const f = sample(Cover.FOREST);
    expect(f[0]).toBeGreaterThan(0.5);
    expect(f[1] + f[2]).toBeGreaterThan(0.1);
    expect(f[3]).toBe(0);
    const s = sample(Cover.SCRUB);
    expect(s[2]).toBeGreaterThan(0.35);
    expect(s[1]).toBeGreaterThan(0.05);
    expect(s[3]).toBeGreaterThan(0.05);
    expect(sample(Cover.GRASS)[0]).toBe(1);
  });

  it('più è verde, più si va piano', () => {
    const speed = (k: number) => {
      for (let x = 0; x < 3000; x += 3) if (vegClass(Cover.SCRUB, x, 17) === k) return 0.45 * vegSpeedFactor(Cover.SCRUB, x, 17);
      return NaN;
    };
    expect(speed(1)).toBeGreaterThan(speed(2));
    expect(speed(2)).toBeGreaterThan(speed(3));
  });

  it('retini ISOM: percentuali del colore pieno su carta bianca', () => {
    expect(tint(ISOM.green, 0)).toEqual([255, 255, 255]);
    expect(tint(ISOM.green, 1)).toEqual(ISOM.green);
    expect(tint(ISOM.yellow, 0.5)).toEqual([255, 223, 159]);
  });
});
