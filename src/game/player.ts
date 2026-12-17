import { COVER_INFO, type Cover } from '../data/landcover';
import type { InputState } from './input';

export interface Ground {
  heightAt(x: number, z: number): number;
  coverAt(x: number, z: number): Cover;
  /** Raggio dell'area di gioco: il giocatore non può uscirne. */
  radius: number;
  /** Ostacoli puntuali (tronchi): il giocatore ci gira intorno. */
  obstacles?: { resolve(x: number, z: number, r: number): [number, number] };
  /** Rallentamento dovuto a ciò che si attraversa (mais alto, terra arata): 1 = nessuno. */
  speedFactor?(x: number, z: number): number;
}

export const EYE_HEIGHT = 1.7;
export const PLAYER_RADIUS = 0.3;
export const WALK_SPEED = 1.6; // m/s
export const RUN_SPEED = 4.8; // m/s
const MAX_PITCH = (85 * Math.PI) / 180;

/**
 * Fattore di velocità dovuto alla pendenza (grade = dislivello / distanza orizzontale, positivo in salita).
 * In salita si rallenta; in discesa moderata si va più veloci (fino a +24% al 30%), poi di nuovo più piano.
 */
export function slopeFactor(grade: number): number {
  if (grade > 1.2) return 0; // troppo ripido da risalire
  if (grade > 0) return 1 / (1 + 3 * grade);
  const down = -grade;
  if (down <= 0.3) return 1 + 0.8 * down;
  return 1.24 / (1 + 2 * (down - 0.3));
}

export const STAMINA_MAX = 100;
/** Sotto questa soglia, dopo essere rimasti senza fiato, non si riparte. */
export const STAMINA_RESUME = 30;

/**
 * Consumo (positivo) o recupero (negativo) di stamina al secondo.
 * Correndo: in piano si esaurisce in ~70 s, in discesa a metà velocità, in salita molto più in fretta.
 * Camminando si recupera, da fermi si recupera più in fretta.
 */
export function staminaRate(state: 'run' | 'walk' | 'still', grade: number): number {
  if (state === 'still') return -6;
  if (state === 'walk') return -2.5;
  if (grade > 0.02) return 1.4 * (1 + 12 * grade);
  if (grade < -0.02) return 0.7;
  return 1.4;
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
  stamina = STAMINA_MAX;
  /** Rimasto senza fiato: fermo finché la stamina non torna a STAMINA_RESUME. */
  exhausted = false;
  /** Pendenza nella direzione di marcia, smussata. */
  private grade = 0;
  private breathPhase = 0;

  constructor(private readonly ground: Ground) {}

  placeAt(x: number, z: number): void {
    [x, z] = this.collide(x, z);
    this.x = x;
    this.z = z;
    this.y = this.ground.heightAt(x, z) + EYE_HEIGHT;
    this.distance = 0;
    this.stamina = STAMINA_MAX;
    this.exhausted = false;
  }

  private passable(x: number, z: number): boolean {
    if (Math.hypot(x, z) > this.ground.radius) return false;
    return COVER_INFO[this.ground.coverAt(x, z)].speed > 0;
  }

  /** Spinge la posizione fuori dai tronchi. */
  private collide(x: number, z: number): [number, number] {
    return this.ground.obstacles ? this.ground.obstacles.resolve(x, z, PLAYER_RADIUS) : [x, z];
  }

  /** Solo rotazione della visuale (su un albero, dentro un edificio). */
  look(inp: InputState): void {
    this.yaw += inp.lookYaw;
    this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch + inp.lookPitch));
  }

  /** In sella: sposta il giocatore (senza le regole del cammino), conta la distanza, alza la visuale. */
  ride(x: number, z: number, dt: number, eye: number): void {
    const moved = Math.hypot(x - this.x, z - this.z);
    this.distance += moved;
    this.speed = dt > 0 ? moved / dt : 0;
    this.x = x;
    this.z = z;
    const target = this.ground.heightAt(x, z) + eye;
    this.y += (target - this.y) * Math.min(1, dt * 12);
    this.bob *= Math.max(0, 1 - dt * 8);
  }

  /** Mette il giocatore in (x, z) senza azzerare stamina e distanza (scendendo da un mezzo). */
  setPosition(x: number, z: number): void {
    [x, z] = this.collide(x, z);
    this.x = x;
    this.z = z;
  }

  /** Fermi: si recupera fiato. */
  rest(dt: number): void {
    this.setStamina(this.stamina - staminaRate('still', 0) * dt);
    this.bob *= Math.max(0, 1 - dt * 8);
  }

  /** Consumo di stamina per uno sforzo (arrampicarsi, salire le scale). */
  spend(amount: number): void {
    this.setStamina(this.stamina - amount);
  }

  private setStamina(v: number): void {
    this.stamina = Math.max(0, Math.min(STAMINA_MAX, v));
    if (this.stamina <= 0) this.exhausted = true;
    else if (this.exhausted && this.stamina >= STAMINA_RESUME) this.exhausted = false;
  }

  update(dt: number, inp: InputState): void {
    this.look(inp);

    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    let dx = fx * inp.moveY + rx * inp.moveX;
    let dz = fz * inp.moveY + rz * inp.moveX;
    // senza fiato non ci si muove: ci si può solo guardare intorno
    const amount = this.exhausted ? 0 : Math.hypot(dx, dz);
    const running = inp.run && amount > 0.01;
    const g = this.ground;
    let moved = 0;
    if (amount > 0.01) {
      dx /= amount;
      dz /= amount;
      const h0 = g.heightAt(this.x, this.z);
      const grade = g.heightAt(this.x + dx, this.z + dz) - h0;
      this.grade += (grade - this.grade) * Math.min(1, dt * 5);
      const cover = (COVER_INFO[g.coverAt(this.x, this.z)].speed || 0.3) * (g.speedFactor?.(this.x, this.z) ?? 1); // se incastrato, lascia uscire piano
      const base = running ? RUN_SPEED : WALK_SPEED;
      const v = base * amount * cover * slopeFactor(grade);
      const step = v * dt;
      // prova il passo pieno, poi solo lungo x o solo lungo z (scivola lungo rive e muri)
      const tries: [number, number][] = [
        [this.x + dx * step, this.z + dz * step],
        [this.x + dx * step, this.z],
        [this.x, this.z + dz * step],
      ];
      for (const [tx, tz] of tries) {
        const [nx, nz] = this.collide(tx, tz);
        if (this.passable(nx, nz)) {
          moved = Math.hypot(nx - this.x, nz - this.z);
          this.x = nx;
          this.z = nz;
          break;
        }
      }
    }
    this.speed = dt > 0 ? moved / dt : 0;
    this.distance += moved;

    // stamina
    const state = moved > 0 ? (running ? 'run' : 'walk') : 'still';
    this.setStamina(this.stamina - staminaRate(state, this.grade) * dt);

    // oscillazione della testa camminando, affanno quando si è senza fiato
    this.bobPhase += moved * (running ? 1.6 : 2.2);
    this.breathPhase += dt * (this.exhausted ? 9 : 0);
    const pant = this.exhausted ? Math.sin(this.breathPhase) * 0.035 : 0;
    const targetBob = Math.sin(this.bobPhase * Math.PI) * Math.min(1, this.speed / RUN_SPEED) * 0.06 + pant;
    this.bob += (targetBob - this.bob) * Math.min(1, dt * 12);

    const eye = g.heightAt(this.x, this.z) + EYE_HEIGHT;
    // segue il terreno in modo morbido (gradini dei dati)
    this.y += (eye - this.y) * Math.min(1, dt * 15);
  }
}
