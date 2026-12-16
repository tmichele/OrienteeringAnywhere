import { describe, expect, it } from 'vitest';
import { CLOUD_TILE, cloudDensity, lightLevel, makeCloudNoise, NOISE_SIZE, PRESETS, sampleWrap } from '../src/world/weather';

describe('meteo', () => {
  const noise = makeCloudNoise(5);

  it('rumore equalizzato: valori distribuiti uniformemente in [0, 1]', () => {
    const sorted = Array.from(noise).sort((a, b) => a - b);
    expect(sorted[0]).toBeGreaterThan(0);
    expect(sorted[sorted.length - 1]).toBeLessThan(1);
    expect(sorted[Math.floor(sorted.length / 4)]).toBeCloseTo(0.25, 2);
    expect(sorted[Math.floor(sorted.length / 2)]).toBeCloseTo(0.5, 2);
  });

  it('ripetibile senza cuciture e liscio', () => {
    expect(sampleWrap(noise, NOISE_SIZE, 0.123, 0.456)).toBeCloseTo(sampleWrap(noise, NOISE_SIZE, 1.123, -0.544), 6);
    // nuvole grandi: due punti a 20 m di distanza hanno valori vicini
    let maxJump = 0;
    for (let i = 0; i < 200; i++) {
      const x = i * 37;
      const a = sampleWrap(noise, NOISE_SIZE, x / CLOUD_TILE, 0.3);
      const b = sampleWrap(noise, NOISE_SIZE, (x + 20) / CLOUD_TILE, 0.3);
      maxJump = Math.max(maxJump, Math.abs(a - b));
    }
    expect(maxJump).toBeLessThan(0.12);
  });

  it('la frazione di cielo coperto segue il preset', () => {
    for (const p of PRESETS) {
      let covered = 0;
      const N = 4000;
      for (let i = 0; i < N; i++) {
        const x = ((i * 7919) % 9000) * 1.0;
        const z = ((i * 104729) % 9000) * 1.0;
        covered += cloudDensity(noise, p.coverage, x, z);
      }
      expect(covered / N).toBeGreaterThan(p.coverage - 0.08);
      expect(covered / N).toBeLessThan(p.coverage + 0.08);
    }
  });

  it('le nuvole si spostano con il vento', () => {
    const d0 = cloudDensity(noise, 0.5, 100, 200);
    expect(cloudDensity(noise, 0.5, 100 + 500, 200, 500, 0)).toBeCloseTo(d0, 9);
  });

  it('all\'ombra di una nuvola c\'è meno luce, ma non buio', () => {
    expect(lightLevel(1) / lightLevel(0)).toBeGreaterThan(0.45);
    expect(lightLevel(1) / lightLevel(0)).toBeLessThan(0.6);
  });
});
