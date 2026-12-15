import { describe, expect, it } from 'vitest';
import { Cover } from '../src/data/landcover';
import type { InputState } from '../src/game/input';
import { choosePlacement } from '../src/game/placement';
import { EYE_HEIGHT, Player, RUN_SPEED, slopeFactor, WALK_SPEED, type Ground } from '../src/game/player';
import { rng } from '../src/world/noise';

const flat = (cover: (x: number, z: number) => Cover, radius = 500): Ground => ({
  heightAt: () => 100,
  coverAt: cover,
  radius,
});

const input = (p: Partial<InputState>): InputState => ({
  moveX: 0,
  moveY: 0,
  lookYaw: 0,
  lookPitch: 0,
  run: false,
  confirm: false,
  pause: false,
  gamepadName: null,
  ...p,
});

function walk(pl: Player, inp: InputState, seconds: number) {
  for (let t = 0; t < seconds; t += 0.05) pl.update(0.05, inp);
}

describe('Player', () => {
  it('avanti con yaw 0 va verso nord (z negativa) alla velocità del suolo', () => {
    const pl = new Player(flat(() => Cover.GRASS));
    pl.placeAt(0, 0);
    expect(pl.y).toBeCloseTo(100 + EYE_HEIGHT);
    walk(pl, input({ moveY: 1 }), 10);
    expect(pl.x).toBeCloseTo(0, 5);
    expect(pl.z).toBeCloseTo(-WALK_SPEED * 0.95 * 10, 0);
  });

  it('nel bosco si corre più piano che sulla strada', () => {
    const a = new Player(flat(() => Cover.FOREST));
    const b = new Player(flat(() => Cover.ROAD));
    a.placeAt(0, 0);
    b.placeAt(0, 0);
    walk(a, input({ moveY: 1, run: true }), 5);
    walk(b, input({ moveY: 1, run: true }), 5);
    expect(a.distance).toBeLessThan(b.distance * 0.7);
    expect(b.distance).toBeCloseTo(RUN_SPEED * 1.1 * 5, 0);
  });

  it("non entra nell'acqua e scivola lungo la riva", () => {
    // acqua a nord di z = -10
    const pl = new Player(flat((_x, z) => (z < -10 ? Cover.WATER : Cover.GRASS)));
    pl.placeAt(0, 0);
    walk(pl, input({ moveY: 1, moveX: 1 }), 20);
    expect(pl.z).toBeGreaterThanOrEqual(-10);
    expect(pl.x).toBeGreaterThan(10);
  });

  it("non esce dall'area di gioco", () => {
    const pl = new Player(flat(() => Cover.GRASS, 50));
    pl.placeAt(0, 0);
    walk(pl, input({ moveY: 1, run: true }), 30);
    expect(Math.hypot(pl.x, pl.z)).toBeLessThanOrEqual(50);
  });

  it('la pendenza rallenta in salita e blocca i muri', () => {
    expect(slopeFactor(0)).toBe(1);
    expect(slopeFactor(0.3)).toBeLessThan(0.6);
    expect(slopeFactor(1.5)).toBe(0);
    expect(slopeFactor(-0.1)).toBe(1);
  });
});

describe('choosePlacement', () => {
  it('atterraggio e lanterna su suolo calpestabile e lontani tra loro', () => {
    const g = flat((x) => (x > 200 ? Cover.WATER : Cover.FOREST), 800);
    for (let s = 1; s < 20; s++) {
      const p = choosePlacement(g, rng(s));
      const [lx, lz] = p.landing;
      const [tx, tz] = p.target;
      expect(lx).toBeLessThan(200);
      expect(tx).toBeLessThan(200);
      expect(Math.hypot(tx - lx, tz - lz)).toBeGreaterThanOrEqual(800 * 0.35);
      expect(Math.hypot(tx, tz)).toBeLessThanOrEqual(800 * 0.95);
    }
  });
});
