import { describe, expect, it } from 'vitest';
import { Cover } from '../src/data/landcover';
import type { InputState } from '../src/game/input';
import { choosePlacement } from '../src/game/placement';
import {
  EYE_HEIGHT,
  Player,
  RUN_SPEED,
  slopeFactor,
  STAMINA_MAX,
  STAMINA_RESUME,
  staminaRate,
  WALK_SPEED,
  type Ground,
} from '../src/game/player';
import { rng } from '../src/world/noise';

const flat = (cover: (x: number, z: number) => Cover, radius = 500): Ground => ({
  heightAt: () => 100,
  coverAt: cover,
  radius,
});

const input = (p: Partial<InputState>): InputState => ({
  moveX: 0,
  view: false,
  map: false,
  action: false,
  bino: false,
  mark: false,
  nav: 0,
  zoom: 0,
  stickRX: 0,
  stickRY: 0,
  moveY: 0,
  lookYaw: 0,
  lookPitch: 0,
  run: false,
  jump: false,
  confirm: false,
  padConfirm: false,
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
    expect(slopeFactor(-0.1)).toBeCloseTo(1.08); // in discesa più veloci
    expect(slopeFactor(-0.3)).toBeCloseTo(1.24);
    expect(slopeFactor(-0.8)).toBeLessThan(1); // discesa ripidissima: di nuovo più lenti
    expect(slopeFactor(-0.2)).toBeGreaterThan(slopeFactor(0.2));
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

  it('al risveglio si può partire anche lontano dal centro', () => {
    const g = flat(() => Cover.GRASS, 1000);
    let far = 0;
    for (let s = 1; s < 60; s++) {
      const [lx, lz] = choosePlacement(g, rng(s), undefined, 0.88).landing;
      const d = Math.hypot(lx, lz);
      expect(d).toBeLessThanOrEqual(880);
      if (d > 600) far++;
      expect(Math.hypot(...choosePlacement(g, rng(s)).landing)).toBeLessThanOrEqual(600);
    }
    expect(far).toBeGreaterThan(10);
  });
});

describe('stamina', () => {
  it('correndo si consuma di più in salita, meno in discesa; camminando e da fermi si recupera', () => {
    expect(staminaRate('run', 0.2)).toBeGreaterThan(staminaRate('run', 0) * 2);
    expect(staminaRate('run', -0.2)).toBeLessThan(staminaRate('run', 0));
    expect(staminaRate('walk', 0.3)).toBeLessThan(0);
    expect(staminaRate('still', 0)).toBeLessThan(staminaRate('walk', 0));
  });

  // terreno inclinato: sale verso nord (z negativa) con pendenza p
  const slope = (p: number): Ground => ({ heightAt: (_x, z) => -z * p, coverAt: () => Cover.GRASS, radius: 5000 });

  it('correndo in salita si resta senza fiato prima che in piano', () => {
    const timeToExhaust = (g: Ground) => {
      const pl = new Player(g);
      pl.placeAt(0, 0);
      let t = 0;
      while (!pl.exhausted && t < 900) {
        pl.update(0.05, input({ moveY: 1, run: true }));
        t += 0.05;
      }
      return t;
    };
    const flat = timeToExhaust(slope(0));
    const up = timeToExhaust(slope(0.2));
    const down = timeToExhaust(slope(-0.2));
    expect(flat).toBeGreaterThan(220);
    expect(flat).toBeLessThan(260);
    expect(up).toBeLessThan(flat / 2);
    expect(down).toBeGreaterThan(flat * 1.5);
  });

  it('senza fiato ci si ferma finché non si recupera, poi si riparte', () => {
    const pl = new Player(slope(0));
    pl.placeAt(0, 0);
    pl.stamina = 0.01;
    pl.update(0.05, input({ moveY: 1, run: true }));
    expect(pl.exhausted).toBe(true);
    const z0 = pl.z;
    let t = 0;
    while (pl.exhausted && t < 60) {
      pl.update(0.05, input({ moveY: 1, run: true })); // spinge, ma resta fermo
      t += 0.05;
    }
    expect(pl.z).toBe(z0);
    expect(t).toBeGreaterThan(2.5);
    expect(t).toBeLessThan(4);
    expect(pl.stamina).toBeGreaterThanOrEqual(STAMINA_RESUME);
    pl.update(0.05, input({ moveY: 1 }));
    expect(pl.z).toBeLessThan(z0);
  });

  it('in discesa si cammina più veloci che in salita', () => {
    const dist = (p: number) => {
      const pl = new Player(slope(p));
      pl.placeAt(0, 0);
      for (let i = 0; i < 100; i++) pl.update(0.05, input({ moveY: 1 }));
      return pl.distance;
    };
    expect(dist(-0.2)).toBeGreaterThan(dist(0) * 1.1);
    expect(dist(0.2)).toBeLessThan(dist(0) * 0.7);
    expect(STAMINA_MAX).toBe(100);
  });
});

describe('salto', () => {
  // ruscello largo `w` metri da x = 10 a x = 10 + w, nord-sud; acqua (fiume) oltre x = 40
  const brook = (w: number): Ground => ({
    heightAt: () => 0,
    coverAt: (x) => (x >= 40 ? Cover.WATER : x >= 10 && x < 10 + w ? Cover.STREAM : Cover.GRASS),
    radius: 5000,
  });
  // giocatore rivolto a est (yaw = -π/2), a 4 m dalla riva
  const run = (g: Ground, opts: { run: boolean; secs: number; jumpAt: number }) => {
    const p = new Player(g);
    p.placeAt(6, 0);
    p.yaw = -Math.PI / 2;
    let splashed = false;
    const dt = 1 / 60;
    for (let i = 0; i < opts.secs / dt; i++) {
      const t = i * dt;
      p.update(dt, input({ moveY: t < opts.jumpAt + 0.02 ? 1 : 0, run: opts.run, jump: Math.abs(t - opts.jumpAt) < dt / 2 }));
      splashed ||= p.splashed;
    }
    return { p, splashed };
  };

  it('senza saltare il ruscello non si attraversa', () => {
    const { p } = run(brook(2.5), { run: true, secs: 4, jumpAt: 99 });
    expect(p.x).toBeLessThan(10);
  });

  it('con la rincorsa si salta un ruscello di 2,5 m', () => {
    const { p, splashed } = run(brook(2.5), { run: true, secs: 3, jumpAt: 2 });
    expect(splashed).toBe(false);
    expect(p.x).toBeGreaterThan(12.5);
    expect(p.airborne).toBe(false);
  });

  it('camminando si salta solo un fosso stretto; se troppo corto si torna sulla riva', () => {
    expect(run(brook(1.2), { run: false, secs: 6, jumpAt: 4.5 }).p.x).toBeGreaterThan(11.2);
    const wide = run(brook(2.5), { run: false, secs: 6, jumpAt: 4.5 });
    expect(wide.splashed).toBe(true);
    expect(wide.p.x).toBeLessThan(10);
  });

  it('i fiumi non si saltano, e saltare costa fiato', () => {
    const g: Ground = { heightAt: () => 0, coverAt: (x) => (x >= 10 && x < 11 ? Cover.WATER : Cover.GRASS), radius: 5000 };
    const { p } = run(g, { run: true, secs: 3, jumpAt: 1.5 });
    expect(p.x).toBeLessThan(10);
    const q = new Player(brook(1));
    q.placeAt(0, 0);
    q.update(1 / 60, input({ jump: true }));
    expect(q.airborne).toBe(true);
    expect(q.stamina).toBeLessThan(STAMINA_MAX);
    for (let i = 0; i < 60; i++) q.update(1 / 60, input({}));
    expect(q.airborne).toBe(false);
    expect(q.y).toBeCloseTo(EYE_HEIGHT, 5);
  });
});
