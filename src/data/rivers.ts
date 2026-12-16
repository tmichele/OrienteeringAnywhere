import { Heightfield } from './elevation';
import { Cover, CoverGrid, isWater, type Feature, type LineFeature, type Pt } from './landcover';

/**
 * Alvei: fiumi, canali e torrenti scorrono più in basso del piano campagna, tra due sponde in pendio.
 * Profondità sotto il piano e larghezza della sponda (m) oltre il bordo dell'acqua.
 */
type ChannelKind = typeof Cover.WATER | typeof Cover.STREAM;

export const CHANNEL: Record<ChannelKind, { depth: number; bank: number }> = {
  [Cover.WATER]: { depth: 2.4, bank: 6 },
  [Cover.STREAM]: { depth: 1.5, bank: 3.5 },
};

/** Profilo della sponda: piena profondità sull'acqua, poi sale dolcemente fino al piano. */
export function bankProfile(d: number, bank: number): number {
  if (d <= 0) return 1;
  if (d >= bank) return 0;
  const t = d / bank;
  return 1 - t * t * (3 - 2 * t);
}

/** Impalcato di un ponte: percorso (prolungato fin dove le sponde tornano al piano), larghezza, quote. */
export interface Deck {
  pts: Pt[];
  /** Lunghezza progressiva di ciascun punto. */
  cum: number[];
  width: number;
  /** Quota del piano stradale alle due estremità. */
  h0: number;
  h1: number;
  /** Gobba al centro (m), per lasciare luce sopra l'acqua. */
  arch: number;
  cover: Cover;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Quota del piano del ponte in (x, z), o -Infinity se il punto non è sul ponte. */
export function deckHeightAt(deck: Deck, x: number, z: number): number {
  const r = deck.width / 2;
  if (x < deck.minX - r || x > deck.maxX + r || z < deck.minZ - r || z > deck.maxZ + r) return -Infinity;
  const { pts, cum } = deck;
  const len = cum[cum.length - 1] || 1;
  let best = Infinity;
  let at = 0;
  const last = pts.length - 2;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i];
    const dx = pts[i + 1][0] - ax;
    const dz = pts[i + 1][1] - az;
    const l2 = dx * dx + dz * dz || 1e-9;
    let t = ((x - ax) * dx + (z - az) * dz) / l2;
    // oltre i due capi non c'è impalcato (lì si è già sul terreno)
    if ((i === 0 && t < 0) || (i === last && t > 1)) continue;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = ax + dx * t - x;
    const ez = az + dz * t - z;
    const d2 = ex * ex + ez * ez;
    if (d2 < best) {
      best = d2;
      at = cum[i] + (cum[i + 1] - cum[i]) * t;
    }
  }
  if (best > r * r) return -Infinity;
  const u = at / len;
  return deck.h0 + (deck.h1 - deck.h0) * u + deck.arch * Math.sin(Math.PI * u);
}

/** Ponti del mondo: il suolo calpestabile è il più alto tra terreno e impalcato. */
export class Bridges {
  constructor(readonly decks: Deck[]) {}

  /** Quota del ponte in (x, z), -Infinity se non c'è ponte. */
  deckAt(x: number, z: number): number {
    let h = -Infinity;
    for (const d of this.decks) {
      const v = deckHeightAt(d, x, z);
      if (v > h) h = v;
    }
    return h;
  }

  surfaceAt(hf: Heightfield, x: number, z: number): number {
    const t = hf.heightAt(x, z);
    if (!this.decks.length) return t;
    const d = this.deckAt(x, z);
    return d > t ? d : t;
  }
}

/** Griglia dei soli specchi e corsi d'acqua, senza i ponti disegnati sopra. */
export function paintWater(features: Feature[], size: number, half: number): CoverGrid {
  const g = new CoverGrid(size, half);
  // dove un torrente sbocca in un fiume vince il fiume (più largo e profondo)
  g.paint(features.filter((f) => f.cover === Cover.STREAM));
  g.paint(features.filter((f) => f.cover === Cover.WATER));
  return g;
}

/**
 * Scava gli alvei nel terreno (modifica hf sul posto): ogni vertice vicino all'acqua scende
 * secondo il profilo della sponda. Restituisce l'altimetria originale (il piano campagna).
 */
export function carveChannels(hf: Heightfield, water: CoverGrid): Heightfield {
  const orig = new Heightfield(hf.n, hf.half, hf.heights.slice());
  const { size, cell, data } = water;
  // blocchi di celle con dell'acqua: i vertici lontani si saltano subito
  const B = 8;
  const nb = Math.ceil(size / B);
  const has = new Uint8Array(nb * nb);
  for (let r = 0; r < size; r++)
    for (let c = 0; c < size; c++) if (isWater(data[r * size + c] as Cover)) has[((r / B) | 0) * nb + ((c / B) | 0)] = 1;
  const reach = Math.max(CHANNEL[Cover.WATER].bank, CHANNEL[Cover.STREAM].bank) + cell;
  const n = hf.n;
  for (let i = 0; i < n; i++) {
    const z = -hf.half + i * hf.cell;
    for (let j = 0; j < n; j++) {
      const x = -hf.half + j * hf.cell;
      const c0 = Math.max(0, Math.floor((x - reach + water.half) / cell));
      const c1 = Math.min(size - 1, Math.floor((x + reach + water.half) / cell));
      const r0 = Math.max(0, Math.floor((z - reach + water.half) / cell));
      const r1 = Math.min(size - 1, Math.floor((z + reach + water.half) / cell));
      if (c1 < c0 || r1 < r0) continue;
      let any = false;
      for (let br = (r0 / B) | 0; br <= ((r1 / B) | 0) && !any; br++)
        for (let bc = (c0 / B) | 0; bc <= ((c1 / B) | 0); bc++)
          if (has[br * nb + bc]) {
            any = true;
            break;
          }
      if (!any) continue;
      const own = water.at(x, z);
      let carve: number;
      // dentro un fiume o un lago non serve cercare: è già il più profondo
      if (own === Cover.WATER) carve = CHANNEL[Cover.WATER].depth;
      else {
        let dw = Infinity;
        let ds = Infinity;
        for (let r = r0; r <= r1; r++) {
          const cz = -water.half + (r + 0.5) * cell - z;
          for (let c = c0; c <= c1; c++) {
            const k = data[r * size + c];
            if (k !== Cover.WATER && k !== Cover.STREAM) continue;
            const cx = -water.half + (c + 0.5) * cell - x;
            const d = cx * cx + cz * cz;
            if (k === Cover.WATER) {
              if (d < dw) dw = d;
            } else if (d < ds) ds = d;
          }
        }
        const edge = (d2: number) => Math.max(0, Math.sqrt(d2) - cell * 0.5);
        const w = CHANNEL[Cover.WATER];
        const s = CHANNEL[Cover.STREAM];
        carve = Math.max(
          dw < Infinity ? w.depth * bankProfile(edge(dw), w.bank) : 0,
          ds < Infinity ? s.depth * bankProfile(edge(ds), s.bank) : 0,
        );
      }
      if (carve > 0) hf.heights[i * n + j] -= carve;
    }
  }
  return orig;
}

const cumulative = (pts: Pt[]): number[] => {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return cum;
};

/**
 * Ponti sopra l'acqua: l'impalcato parte e arriva al piano campagna (le rampe sulle sponde scavate
 * sono comprese), con una leggera gobba se serve luce sopra l'acqua. I guadi restano a livello dell'acqua.
 */
export function makeDecks(features: Feature[], water: CoverGrid, hf: Heightfield, orig: Heightfield): Deck[] {
  const out: Deck[] = [];
  const dug = (x: number, z: number) => orig.heightAt(x, z) - hf.heightAt(x, z);
  for (const f of features) {
    if (f.kind !== 'line' || !f.bridge || f.ford || f.pts.length < 2) continue;
    const pts = f.pts.map((p) => [p[0], p[1]] as Pt);
    // passa sopra l'acqua?
    const over = sampleLine(pts, 1).some(([x, z]) => isWater(water.at(x, z)));
    if (!over) continue;
    extendEnd(pts, false, dug);
    extendEnd(pts, true, dug);
    const cum = cumulative(pts);
    const len = cum[cum.length - 1];
    const [sx, sz] = pts[0];
    const [ex, ez] = pts[pts.length - 1];
    const h0 = orig.heightAt(sx, sz) + 0.12;
    const h1 = orig.heightAt(ex, ez) + 0.12;
    // luce sopra l'acqua: almeno 1 m sopra il fondo dell'alveo
    let arch = Math.min(0.6, len * 0.012);
    for (const [x, z, at] of sampleLine(pts, 1)) {
      if (!isWater(water.at(x, z))) continue;
      const u = at / len;
      const s = Math.sin(Math.PI * u);
      const need = hf.heightAt(x, z) + 1 - (h0 + (h1 - h0) * u);
      if (need > arch * s && s > 0.2) arch = Math.min(2.5, need / s);
    }
    const xs = pts.map((p) => p[0]);
    const zs = pts.map((p) => p[1]);
    out.push({
      pts,
      cum,
      width: lineWidth(f),
      h0,
      h1,
      arch,
      cover: f.cover,
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minZ: Math.min(...zs),
      maxZ: Math.max(...zs),
    });
  }
  return out;
}

/** Larghezza dell'impalcato: la carreggiata più un margine per i parapetti. */
function lineWidth(f: LineFeature): number {
  return Math.max(2.4, f.width + 0.8);
}

/** Punti lungo la polilinea ogni `step` metri: [x, z, distanza dall'inizio]. */
export function sampleLine(pts: Pt[], step: number): [number, number, number][] {
  const out: [number, number, number][] = [];
  let acc = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const l = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(l / step));
    for (let k = i === 0 ? 0 : 1; k <= n; k++) {
      const t = k / n;
      out.push([ax + (bx - ax) * t, az + (bz - az) * t, acc + l * t]);
    }
    acc += l;
  }
  return out;
}

/** Allunga un capo del ponte finché il terreno sotto torna al piano campagna (al massimo 14 m). */
function extendEnd(pts: Pt[], atEnd: boolean, dug: (x: number, z: number) => number): void {
  const a = atEnd ? pts[pts.length - 1] : pts[0];
  const b = atEnd ? pts[pts.length - 2] : pts[1];
  const l = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
  const ux = (a[0] - b[0]) / l;
  const uz = (a[1] - b[1]) / l;
  let ext = 0;
  while (ext < 14 && dug(a[0] + ux * ext, a[1] + uz * ext) > 0.08) ext += 1;
  if (ext > 0) a.splice(0, 2, a[0] + ux * ext, a[1] + uz * ext);
}
