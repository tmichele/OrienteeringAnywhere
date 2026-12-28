import { COVER_INFO, Cover } from '../data/landcover';
import { valueNoise } from './noise';

/**
 * Percorribilità della vegetazione, con le classi della carta ISOM:
 * 0 = bosco percorribile (bianco), 1 = corsa lenta (406, verde 20%),
 * 2 = camminata (408, verde 50%), 3 = impenetrabile, si passa a fatica (410, verde 100%).
 * OpenStreetMap non dice quanto è fitto il sottobosco: le macchie sono ricavate da un rumore fisso,
 * uguale per mappa, velocità del giocatore e vegetazione 3D.
 */
export type VegClass = 0 | 1 | 2 | 3;

export function vegClass(c: Cover, x: number, z: number): VegClass {
  if (c !== Cover.FOREST && c !== Cover.SCRUB) return 0;
  const n = valueNoise(x / 60, z / 60, 911) * 0.65 + valueNoise(x / 18, z / 18, 912) * 0.35;
  if (c === Cover.FOREST) return n > 0.73 ? 2 : n > 0.6 ? 1 : 0;
  return n < 0.32 ? 1 : n > 0.7 ? 3 : 2;
}

/** Velocità (frazione della corsa in piano) per classe; la classe 0 usa quella del suolo. */
const CLASS_SPEED = [0, 0.48, 0.32, 0.15];

/** Fattore da applicare alla velocità del suolo in (x, z). */
export function vegSpeedFactor(c: Cover, x: number, z: number): number {
  const k = vegClass(c, x, z);
  return k === 0 ? 1 : CLASS_SPEED[k] / COVER_INFO[c].speed;
}
