import { describe, expect, it } from 'vitest';
import { Cover, CoverGrid } from '../src/data/landcover';
import { canRide, placeVehicles, rideStamina, rideTarget, roadYaw } from '../src/game/vehicles';
import { rng } from '../src/world/noise';

describe('bici e monopattini', () => {
  // area 1 km con una strada est-ovest (z = 0) e una nord-sud (x = 200), larghe 8 m
  const grid = new CoverGrid(500, 500);
  grid.fillPolygon([[[-500, -500], [500, -500], [500, 500], [-500, 500]]], Cover.FOREST);
  grid.strokeLine([[-500, 0], [500, 0]], 8, Cover.ROAD);
  grid.strokeLine([[200, -500], [200, 500]], 8, Cover.ROAD);
  grid.strokeLine([[-300, -300], [300, -300]], 3, Cover.TRACK);

  it('solo sulle strade', () => {
    expect(canRide(Cover.ROAD)).toBe(true);
    for (const c of [Cover.TRACK, Cover.PATH, Cover.GRASS, Cover.FOREST]) expect(canRide(c)).toBe(false);
  });

  it('parcheggiati sulle strade, distanziati, nel verso della strada', () => {
    const spots = placeVehicles(grid, () => true, 480, rng(3));
    expect(spots.length).toBeGreaterThanOrEqual(3);
    for (const s of spots) {
      expect(grid.at(s.x, s.z)).toBe(Cover.ROAD);
      expect(Math.hypot(s.x, s.z)).toBeLessThan(480);
      // davanti e dietro c'è ancora strada
      const fx = -Math.sin(s.yaw);
      const fz = -Math.cos(s.yaw);
      expect(grid.at(s.x + fx * 6, s.z + fz * 6)).toBe(Cover.ROAD);
    }
    for (let i = 0; i < spots.length; i++)
      for (let j = i + 1; j < spots.length; j++)
        expect(Math.hypot(spots[i].x - spots[j].x, spots[i].z - spots[j].z)).toBeGreaterThanOrEqual(90);
    // dove non si può arrivare non ci sono mezzi
    expect(placeVehicles(grid, (x) => x < 0, 480, rng(3)).every((s) => s.x < 0)).toBe(true);
  });

  it('verso della strada', () => {
    const yaw = roadYaw(grid, -100, 0); // strada est-ovest
    expect(Math.abs(Math.sin(yaw))).toBeCloseTo(1, 1);
  });

  it('più veloci che a piedi; la bici soffre la salita più del monopattino', () => {
    expect(rideTarget('bike', 1, false, 0, false)).toBeGreaterThan(4.8);
    expect(rideTarget('bike', 1, true, 0, false)).toBeGreaterThan(rideTarget('bike', 1, false, 0, false));
    expect(rideTarget('bike', 1, false, 0.1, false)).toBeLessThan(rideTarget('scooter', 1, false, 0.1, false));
    expect(rideTarget('bike', 1, false, -0.1, false)).toBeGreaterThan(rideTarget('bike', 1, false, 0, false));
    expect(rideTarget('bike', 1, true, 0, true)).toBeLessThan(2);
    expect(rideTarget('bike', 0, false, -0.1, false)).toBeGreaterThan(0); // ruota libera in discesa
  });

  it('stamina: la bici stanca in salita, il monopattino no', () => {
    expect(rideStamina('bike', 5, 0.1, false)).toBeGreaterThan(0);
    expect(rideStamina('bike', 5, 0, false)).toBeLessThan(0);
    expect(rideStamina('scooter', 6, 0.15, true)).toBeLessThan(0);
  });
});

describe('parcheggio al centro della strada', () => {
  it('dal bordo si sposta in mezzo alla carreggiata', async () => {
    const { roadMiddle } = await import('../src/game/vehicles');
    const grid = new CoverGrid(200, 200);
    grid.fillPolygon([[[-200, -200], [200, -200], [200, 200], [-200, 200]]], Cover.GRASS);
    grid.strokeLine([[-200, 10], [200, 10]], 8, Cover.ROAD);
    const yaw = roadYaw(grid, 0, 13);
    const [x, z] = roadMiddle(grid, 0, 13, yaw);
    expect(Math.abs(z - 10)).toBeLessThan(1.2);
    expect(Math.abs(x)).toBeLessThan(0.5);
  });
});
