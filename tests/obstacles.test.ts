import { describe, expect, it } from 'vitest';
import { Cover } from '../src/data/landcover';
import type { InputState } from '../src/game/input';
import { CircleObstacles } from '../src/game/obstacles';
import { Player, PLAYER_RADIUS } from '../src/game/player';
import { stickFromDrag } from '../src/game/touch';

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

describe('CircleObstacles', () => {
  const obs = new CircleObstacles([
    { x: 0, z: 0, r: 0.3 },
    { x: 10.5, z: -3.9, r: 0.3 }, // vicino al bordo di una cella
  ]);

  it('rileva le compenetrazioni, anche tra celle diverse', () => {
    expect(obs.hits(0.5, 0, 0.3)).toBe(true);
    expect(obs.hits(0.7, 0, 0.3)).toBe(false);
    expect(obs.hits(10.5, -4.3, 0.3)).toBe(true);
  });

  it('spinge fuori lungo la normale', () => {
    const [x, z] = obs.resolve(0.2, 0.1, 0.3);
    expect(Math.hypot(x, z)).toBeCloseTo(0.6, 6);
    expect(z / x).toBeCloseTo(0.5, 6); // stessa direzione
    expect(obs.resolve(5, 5, 0.3)).toEqual([5, 5]);
  });
});

describe('Player e alberi', () => {
  const ground = (trees: { x: number; z: number; r: number }[]) => ({
    heightAt: () => 0,
    coverAt: () => Cover.FOREST,
    radius: 500,
    obstacles: new CircleObstacles(trees),
  });

  it('non attraversa un tronco e ci gira attorno se lo prende di striscio', () => {
    // albero 5 m a nord, leggermente a est della traiettoria
    const tree = { x: 0.15, z: -5, r: 0.3 };
    const p = new Player(ground([tree]));
    p.placeAt(0, 0);
    for (let i = 0; i < 400; i++) {
      p.update(0.05, input({ moveY: 1 }));
      expect(Math.hypot(p.x - tree.x, p.z - tree.z)).toBeGreaterThanOrEqual(tree.r + PLAYER_RADIUS - 1e-6);
    }
    expect(p.z).toBeLessThan(-8); // l'ha superato scivolando di lato
  });

  it('se atterra dentro un tronco viene spostato fuori', () => {
    const p = new Player(ground([{ x: 0, z: 0, r: 0.4 }]));
    p.placeAt(0.1, 0);
    expect(Math.hypot(p.x, p.z)).toBeGreaterThanOrEqual(0.7 - 1e-6);
  });
});

describe('joypad virtuale', () => {
  it('limita la levetta al cerchio e mantiene la direzione', () => {
    expect(stickFromDrag(0, 0)).toEqual({ x: 0, y: 0 });
    const half = stickFromDrag(30, 0, 60);
    expect(half.x).toBeCloseTo(0.5);
    const far = stickFromDrag(300, 400, 60);
    expect(Math.hypot(far.x, far.y)).toBeCloseTo(1);
    expect(far.y / far.x).toBeCloseTo(4 / 3);
  });
});
