import { Cover, type CoverGrid } from '../data/landcover';

/**
 * Biciclette e monopattini in libero uso, parcheggiati lungo le strade.
 * In sella si va solo su strada (asfalto, ponti compresi); altrove bisogna scendere.
 */

export type VehicleKind = 'bike' | 'scooter';

export interface VehicleInfo {
  name: string;
  /** "sulla bicicletta", "sul monopattino". */
  onIt: string;
  /** Velocità di crociera e massima (correndo / spingendo) in piano, m/s. */
  cruise: number;
  sprint: number;
  /** Quota degli occhi in sella. */
  eye: number;
}

export const VEHICLE_INFO: Record<VehicleKind, VehicleInfo> = {
  bike: { name: 'bicicletta', onIt: 'sulla bicicletta', cruise: 6.5, sprint: 9, eye: 1.85 },
  scooter: { name: 'monopattino', onIt: 'sul monopattino', cruise: 6, sprint: 6, eye: 1.86 },
};

/** Solo strade vere: non carrarecce, sentieri o prati. */
export function canRide(c: Cover): boolean {
  return c === Cover.ROAD;
}

/**
 * Velocità a cui si tende (m/s) dati acceleratore (-1..1), corsa e pendenza (positiva in salita).
 * La bici rallenta molto in salita e corre in discesa; il monopattino elettrico risente meno della salita.
 * Senza fiato in bici si procede solo piano.
 */
export function rideTarget(kind: VehicleKind, throttle: number, run: boolean, grade: number, exhausted: boolean): number {
  const info = VEHICLE_INFO[kind];
  if (throttle < -0.1) return -1.2; // indietro, piano
  if (throttle < 0.1) {
    // a ruota libera: in discesa si continua ad andare
    return grade < -0.03 ? Math.min(info.cruise, -grade * 40) : 0;
  }
  let v = (run && !exhausted ? info.sprint : info.cruise) * throttle;
  if (grade > 0) v /= 1 + (kind === 'bike' ? 7 : 3) * grade;
  else v *= 1 + Math.min(kind === 'bike' ? 0.45 : 0.2, -grade * 2.5);
  if (exhausted && kind === 'bike') v = Math.min(v, 1.6);
  return v;
}

/** Stamina al secondo in bici (positiva = consumo): si fatica in salita e correndo, si recupera pedalando piano. */
export function rideStamina(kind: VehicleKind, speed: number, grade: number, run: boolean): number {
  if (kind === 'scooter') return -6; // elettrico: si sta in piedi fermi, si riprende fiato
  if (speed < 0.3) return -6;
  let r = -2.5;
  if (grade > 0.02) r = 1.4 * (1 + 12 * grade) * Math.min(1, speed / 4);
  if (run) r += 1.4;
  return r;
}

export interface VehicleSpot {
  x: number;
  z: number;
  /** Direzione del manubrio: 0 = verso nord (-z), come la visuale del giocatore. */
  yaw: number;
  kind: VehicleKind;
}

/** Direzione della strada in un punto: l'angolo lungo cui ci sono più celle di strada entro ±8 m. */
export function roadYaw(grid: CoverGrid, x: number, z: number): number {
  let best = 0;
  let bestScore = -1;
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    let score = 0;
    for (const d of [-8, -6, -4, -2, 2, 4, 6, 8]) if (canRide(grid.at(x + dx * d, z + dz * d))) score++;
    if (score > bestScore) {
      bestScore = score;
      best = a;
    }
  }
  // avanti = (cos a, sin a) → yaw tale che (-sin yaw, -cos yaw) = avanti
  return Math.atan2(-Math.cos(best), -Math.sin(best));
}

/** Centro della carreggiata passante per (x, z), di traverso rispetto al verso yaw. */
export function roadMiddle(grid: CoverGrid, x: number, z: number, yaw: number): [number, number] {
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  const reach = (sgn: number) => {
    let d = 0;
    while (d < 10 && canRide(grid.at(x + rx * sgn * (d + 0.5), z + rz * sgn * (d + 0.5)))) d += 0.5;
    return d;
  };
  const off = (reach(1) - reach(-1)) / 2;
  return [x + rx * off, z + rz * off];
}

/**
 * Sparge i mezzi sulle strade raggiungibili: circa uno ogni 300 m di strada (da 3 a 24),
 * ad almeno 90 m l'uno dall'altro, ben dentro l'area di gioco.
 */
export function placeVehicles(
  grid: CoverGrid,
  ok: (x: number, z: number) => boolean,
  radius: number,
  rand: () => number,
  max = 24,
): VehicleSpot[] {
  const step = Math.max(1, Math.round(4 / grid.cell));
  const sm = step * grid.cell;
  const cand: [number, number][] = [];
  for (let r = 0; r < grid.size; r += step)
    for (let c = 0; c < grid.size; c += step) {
      if (!canRide(grid.data[r * grid.size + c] as Cover)) continue;
      const x = -grid.half + (c + 0.5) * grid.cell;
      const z = -grid.half + (r + 0.5) * grid.cell;
      if (Math.hypot(x, z) > radius - 15 || !ok(x, z)) continue;
      cand.push([x, z]);
    }
  if (!cand.length) return [];
  const roadLength = (cand.length * sm * sm) / 7; // larghezza media delle strade ~7 m
  const n = Math.min(max, Math.max(3, Math.round(roadLength / 300)));
  // mescola
  for (let i = cand.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [cand[i], cand[j]] = [cand[j], cand[i]];
  }
  const out: VehicleSpot[] = [];
  for (const [cx, cz] of cand) {
    if (out.length >= n) break;
    if (out.some((v) => Math.hypot(v.x - cx, v.z - cz) < 90)) continue;
    const yaw = roadYaw(grid, cx, cz) + (rand() < 0.5 ? Math.PI : 0);
    const [x, z] = roadMiddle(grid, cx, cz, yaw);
    if (!ok(x, z)) continue;
    out.push({ x, z, yaw, kind: rand() < 0.55 ? 'bike' : 'scooter' });
  }
  return out;
}
