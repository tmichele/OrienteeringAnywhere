import { COVER_INFO, type Cover } from '../data/landcover';
import type { InputState } from './input';

export interface Ground {
  heightAt(x: number, z: number): number;
  coverAt(x: number, z: number): Cover;
  /** Raggio dell'area di gioco: il giocatore non può uscirne. */
  radius: number;
}

export const EYE_HEIGHT = 1.7;
export const WALK_SPEED = 1.6; // m/s
export const RUN_SPEED = 4.8; // m/s
const MAX_PITCH = (85 * Math.PI) / 180;

/** Fattore di velocità dovuto alla pendenza (grade = dislivello / distanza orizzontale). */
export function slopeFactor(grade: number): number {
  if (grade > 1.2) return 0; // troppo ripido da risalire
  if (grade > 0) return 1 / (1 + 3 * grade);
  if (grade < -0.25) return 1 / (1 + 1.5 * (-grade - 0.25));
  return 1;
}

export class Player {
  x = 0;
  z = 0;
  /** Quota degli occhi. */
  y = 0;
  /** 0 = guarda a nord (-z); positivo = ruota a sinistra. */
  yaw = 0;
  pitch = 0;
  distance = 0;
  private bobPhase = 0;
  bob = 0;
  speed = 0;

  constructor(private readonly ground: Ground) {}

  placeAt(x: number, z: number): void {
    this.x = x;
    this.z = z;
    this.y = this.ground.heightAt(x, z) + EYE_HEIGHT;
    this.distance = 0;
  }

  private passable(x: number, z: number): boolean {
    if (Math.hypot(x, z) > this.ground.radius) return false;
    return COVER_INFO[this.ground.coverAt(x, z)].speed > 0;
  }

  update(dt: number, inp: InputState): void {
    this.yaw += inp.lookYaw;
    this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch + inp.lookPitch));

    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    let dx = fx * inp.moveY + rx * inp.moveX;
    let dz = fz * inp.moveY + rz * inp.moveX;
    const amount = Math.hypot(dx, dz);
    const g = this.ground;
    let moved = 0;
    if (amount > 0.01) {
      dx /= amount;
      dz /= amount;
      const h0 = g.heightAt(this.x, this.z);
      const grade = g.heightAt(this.x + dx, this.z + dz) - h0;
      const cover = COVER_INFO[g.coverAt(this.x, this.z)].speed || 0.3; // se incastrato, lascia uscire piano
      const base = inp.run ? RUN_SPEED : WALK_SPEED;
      const v = base * amount * cover * slopeFactor(grade);
      const step = v * dt;
      const nx = this.x + dx * step;
      const nz = this.z + dz * step;
      if (this.passable(nx, nz)) {
        this.x = nx;
        this.z = nz;
        moved = step;
      } else if (this.passable(nx, this.z)) {
        // scivola lungo l'ostacolo
        moved = Math.abs(nx - this.x);
        this.x = nx;
      } else if (this.passable(this.x, nz)) {
        moved = Math.abs(nz - this.z);
        this.z = nz;
      }
    }
    this.speed = dt > 0 ? moved / dt : 0;
    this.distance += moved;

    // oscillazione della testa camminando
    this.bobPhase += moved * (inp.run ? 1.6 : 2.2);
    const targetBob = Math.sin(this.bobPhase * Math.PI) * Math.min(1, this.speed / RUN_SPEED) * 0.06;
    this.bob += (targetBob - this.bob) * Math.min(1, dt * 12);

    const eye = g.heightAt(this.x, this.z) + EYE_HEIGHT;
    // segue il terreno in modo morbido (gradini dei dati)
    this.y += (eye - this.y) * Math.min(1, dt * 15);
  }
}
