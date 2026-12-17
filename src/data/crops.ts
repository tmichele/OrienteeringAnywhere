import { hash2, valueNoise } from '../world/noise';

/**
 * Colture dei campi veneti, in estate: mais (il più diffuso, alto oltre due metri), soia, frumento,
 * erba medica, terra appena arata e stoppie. Ogni appezzamento (~110×85 m, bordi irregolari) ha la sua
 * coltura e la direzione dei filari; il colore del suolo e le piante in 3D vengono dalla stessa scelta.
 */
export type CropKind = 'mais' | 'soia' | 'frumento' | 'medica' | 'arato' | 'stoppie';

export interface CropInfo {
  name: string;
  /** Colore del suolo visto dall'alto. */
  color: [number, number, number];
  /** Contrasto e passo (m) delle righe dei filari nella texture. */
  rows: number;
  period: number;
  /** Altezza delle piante (m), 0 = niente piante. */
  height: number;
  /** Quanto rallenta il passo (1 = per niente). */
  speed: number;
  /** Frequenza nella pianura veneta. */
  share: number;
}

export const CROPS: Record<CropKind, CropInfo> = {
  mais: { name: 'mais', color: [78, 118, 46], rows: 0.16, period: 2.5, height: 2.6, speed: 0.5, share: 0.32 },
  soia: { name: 'soia', color: [112, 156, 62], rows: 0.14, period: 1.5, height: 0.75, speed: 0.85, share: 0.2 },
  frumento: { name: 'frumento', color: [200, 178, 98], rows: 0.05, period: 1.2, height: 0.9, speed: 0.9, share: 0.16 },
  medica: { name: 'erba medica', color: [104, 150, 66], rows: 0.06, period: 4, height: 0, speed: 1, share: 0.1 },
  arato: { name: 'terra arata', color: [128, 100, 72], rows: 0.12, period: 3, height: 0, speed: 0.85, share: 0.1 },
  stoppie: { name: 'stoppie', color: [182, 166, 112], rows: 0.07, period: 4, height: 0, speed: 1, share: 0.12 },
};

const ORDER = Object.keys(CROPS) as CropKind[];

/** Coltura a partire da un numero in [0, 1), secondo la frequenza di ciascuna. */
export function cropFromHash(h: number): CropKind {
  let acc = 0;
  for (const k of ORDER) {
    acc += CROPS[k].share;
    if (h < acc) return k;
  }
  return ORDER[ORDER.length - 1];
}

export interface FarmLot {
  crop: CropKind;
  /** true: i filari corrono lungo z (le righe variano con x). */
  alongX: boolean;
  /** Capezzagna erbosa al bordo dell'appezzamento: niente coltura. */
  edge: boolean;
}

const LOT_U = 110;
const LOT_V = 85;
const N = (x: number, z: number, scale: number, seed: number) => valueNoise(x / scale, z / scale, seed);

/**
 * Appezzamento nel punto (wx, wz), in metri dall'angolo nord-ovest del mondo (x + half, z + half):
 * lo stesso riferimento della texture del suolo.
 */
export function farmLot(wx: number, wz: number): FarmLot {
  const u = (wx + 18 * N(wx, wz, 90, 6)) / LOT_U;
  const v = (wz + 18 * N(wx, wz, 90, 7)) / LOT_V;
  const lu = Math.floor(u);
  const lv = Math.floor(v);
  const crop = cropFromHash(hash2(lu, lv, 8));
  const alongX = hash2(lu, lv, 10) < 0.5;
  const edge = Math.min(u - lu, 1 - (u - lu)) * LOT_U < 1.6 || Math.min(v - lv, 1 - (v - lv)) * LOT_V < 1.6;
  return { crop, alongX, edge };
}
