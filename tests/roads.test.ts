import { describe, expect, it } from 'vitest';
import { Heightfield } from '../src/data/elevation';
import { Cover, type Feature } from '../src/data/landcover';
import { gradeRoads, smoothAlong } from '../src/data/roads';

describe('strade in piano di traverso', () => {
  // versante: sale verso est del 30%
  const n = 161;
  const half = 100;
  const make = () => {
    const h = new Float32Array(n * n);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) h[i * n + j] = 100 + 0.3 * (-half + (j * 2 * half) / (n - 1));
    return new Heightfield(n, half, h);
  };

  it('la carreggiata è orizzontale, il versante intorno resta com’è', () => {
    const hf = make();
    const road: Feature = { kind: 'line', cover: Cover.ROAD, width: 6, pts: [[0, -90], [0, 90]] };
    gradeRoads(hf, [road]);
    // di traverso sulla carreggiata: stessa quota
    expect(Math.abs(hf.heightAt(-2.5, 0) - hf.heightAt(2.5, 0))).toBeLessThan(0.15);
    expect(hf.heightAt(0, 0)).toBeCloseTo(100, 1);
    // a monte si scava, a valle si riporta, lontano nulla cambia
    expect(hf.heightAt(4, 0)).toBeLessThan(100 + 0.3 * 4);
    expect(hf.heightAt(-4, 0)).toBeGreaterThan(100 - 0.3 * 4);
    expect(hf.heightAt(20, 0)).toBeCloseTo(106, 1);
  });

  it('anche una carrareccia stretta e obliqua, sulla griglia vera (maglia 2,6 m)', () => {
    const m = 201;
    const hh = 260;
    const L = Math.hypot(70, 250);
    const [ux, uz] = [70 / L, 250 / L]; // lungo la carrareccia
    const [px, pz] = [uz, -ux]; // di traverso
    const h = new Float32Array(m * m);
    for (let i = 0; i < m; i++)
      for (let j = 0; j < m; j++) {
        const x = -hh + (j * 2 * hh) / (m - 1);
        const z = -hh + (i * 2 * hh) / (m - 1);
        // 30% di traverso, 10% in salita lungo il percorso, più qualche ondulazione
        h[i * m + j] = 400 + 0.3 * (x * px + z * pz) + 0.1 * (x * ux + z * uz) + 1.5 * Math.sin(x / 9) * Math.cos(z / 11);
      }
    const hf = new Heightfield(m, hh, h);
    expect(hf.cell).toBeCloseTo(2.6, 5);
    gradeRoads(hf, [{ kind: 'line', cover: Cover.TRACK, width: 3, pts: [[50, 200], [-20, -50]] }]);
    for (const t of [40, 90, 150, 200]) {
      const cx = -20 + ux * t;
      const cz = -50 + uz * t;
      const a = hf.heightAt(cx - 1.5 * px, cz - 1.5 * pz);
      const b = hf.heightAt(cx + 1.5 * px, cz + 1.5 * pz);
      expect(Math.abs(a - b)).toBeLessThan(0.2); // senza spianare sarebbero 0,9 m
    }
  });

  it('i sentieri anche, con scarpate più strette; i ponti no', () => {
    const hf = make();
    gradeRoads(hf, [
      { kind: 'line', cover: Cover.PATH, width: 2, pts: [[-50, -90], [-50, 90]] },
      { kind: 'line', cover: Cover.ROAD, width: 6, pts: [[50, -90], [50, 90]], bridge: true },
    ]);
    const cross = Math.abs(hf.heightAt(-50.8, 0) - hf.heightAt(-49.2, 0));
    expect(cross).toBeLessThan(0.3 * 1.6 * 0.5); // meno di metà della pendenza originale
    expect(hf.heightAt(-44, 0)).toBeCloseTo(100 - 0.3 * 44, 1);
    expect(hf.heightAt(52, 0)).toBeCloseTo(115.6, 1); // sotto il ponte il terreno resta
  });

  it('lungo il percorso le quote vengono lisciate', () => {
    const pts: [number, number][] = Array.from({ length: 11 }, (_, i) => [i * 2, 0]);
    const h = [0, 0, 0, 0, 0, 5, 0, 0, 0, 0, 0];
    const s = smoothAlong(pts, h, 4);
    expect(s[5]).toBeLessThan(2);
    expect(s[0]).toBe(0);
  });
});
