import * as THREE from 'three';
import type { Heightfield } from '../data/elevation';
import { Cover, type AreaFeature, type BuildingInfo, type BuildingStyle, type Feature, type Pt } from '../data/landcover';
import { BLANK_U, DOOR_SLOTS, FACADE_TILE, makeDoorTexture, makeFacadeTextures, makeFlatRoofTexture, makeMetalRoofTexture, makeRailingTexture, makeRoofTexture, makeStoneTexture, STONE_TILE, type Facade } from './facades';
import { hash2 } from './noise';
import { roofPlan, type RoofRect } from './roofplan';

/** Tinte tipiche: intonaci veneti, palazzine, capannoni, legno, pietra. */
const WALLS: Record<BuildingStyle, number[]> = {
  house: [0xf3dfb5, 0xe8b468, 0xeaa58a, 0xf3d68c, 0xe9b8a8, 0xd98b6f, 0xf2eee6, 0xe6c79a],
  block: [0xf0e6d2, 0xe6d3b5, 0xd9c4a5, 0xead2b0, 0xe3c0a0, 0xd8d2c8],
  industrial: [0xc8cbcd, 0xb7bcc0, 0xd9d6cf, 0x9aa5ad, 0xc7c0b2],
  shed: [0x8a6a4a, 0x9a7a55, 0xa8a29a, 0x7d6448],
  church: [0xe8dcc8, 0xdccfb6, 0xefe6d6],
};
/** Tinte per i materiali a vista (la texture fa i mattoni, le pietre, le assi…). */
const MATERIAL_TINTS: Partial<Record<Facade, number[]>> = {
  mattoni: [0xc27a55, 0xb86c4a, 0xcc8560, 0xa9603f],
  fienile: [0xc27a55, 0xb86c4a, 0xcc8560, 0xb5704e],
  pietra: [0xe0d6c4, 0xd6cab4, 0xcbbfa9, 0xd9cdb2],
  assi: [0x8a6a4a, 0x9a7a55, 0x7d6448, 0xa08060],
  pannelli: [0xe4e1da, 0xd9d5cc, 0xcfccc4, 0xe8e2d2],
  lamiera: [0xc8cbcd, 0x9aa5ad, 0x7f9c8a, 0xb7bcc0, 0x8e9aa8],
};
const COPPI = [0xb5562f, 0xa64b2a, 0xc0663b, 0x9c4a2e, 0xb86b48, 0xa8583a];
const FLAT_ROOFS = [0x8c8a86, 0x9a9895, 0x7d7b78, 0xa29d94];
const METAL_ROOFS = [0x8f9498, 0x7f878c, 0xa14a2c, 0x6f7a72];
const BARNS = new Set(['barn', 'farm_auxiliary', 'stable', 'cowshed']);
const GARAGES = new Set(['garage', 'garages', 'carport', 'service']);

/** Aspetto dei muri: dal materiale OSM se c'è, altrimenti dal tipo di edificio (con un po' di varietà). */
export function facadeOf(info: BuildingInfo, h: number): Facade {
  const m = info.material?.toLowerCase();
  const type = info.type ?? '';
  const barn = BARNS.has(type) && info.eave >= 4.5;
  if (info.style === 'church') return 'chiesa';
  if (m === 'brick') return barn ? 'fienile' : 'mattoni';
  if (m === 'stone' || m === 'sandstone' || m === 'limestone') return 'pietra';
  if (m === 'wood' || m === 'timber_framing') return 'assi';
  if (m === 'metal' || m === 'steel') return 'lamiera';
  if (m === 'concrete' || m === 'glass') return info.style === 'industrial' ? 'pannelli' : info.style === 'block' ? 'palazzina' : 'tapparelle';
  switch (info.style) {
    case 'industrial':
      return h < 0.65 ? 'pannelli' : 'lamiera';
    case 'block':
      return 'palazzina';
    case 'shed':
      if (barn) return 'fienile';
      return GARAGES.has(type) ? 'tapparelle' : 'assi';
    default:
      return h < 0.4 ? 'verdi' : h < 0.62 ? 'legno' : h < 0.9 ? 'tapparelle' : h < 0.96 ? 'mattoni' : 'pietra';
  }
}

type V3 = [number, number, number];
type V2 = [number, number];

/** Accumula triangoli (posizione, uv, colore) con normali piatte orientate secondo un "suggerimento". */
class MeshBuilder {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];

  /** Triangolo con la faccia rivolta dalla parte di `hint` (se il prodotto scalare è negativo, inverte). */
  tri(a: V3, b: V3, c: V3, ua: V2, ub: V2, uc: V2, color: THREE.Color, hint: V3): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) return;
    nx /= len;
    ny /= len;
    nz /= len;
    if (nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) {
      [b, c] = [c, b];
      [ub, uc] = [uc, ub];
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    for (const [p, t] of [
      [a, ua],
      [b, ub],
      [c, uc],
    ] as [V3, V2][]) {
      this.pos.push(...p);
      this.nor.push(nx, ny, nz);
      this.uv.push(...t);
      this.col.push(color.r, color.g, color.b);
    }
  }

  quad(a: V3, b: V3, c: V3, d: V3, ua: V2, ub: V2, uc: V2, ud: V2, color: THREE.Color, hint: V3): void {
    this.tri(a, b, c, ua, ub, uc, color, hint);
    this.tri(a, c, d, ua, uc, ud, color, hint);
  }

  build(): THREE.BufferGeometry | null {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeBoundingSphere();
    return g;
  }
}

/** Area con segno (formula di Gauss) nel piano (x, z). */
export function signedArea(r: Pt[]): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const [x1, z1] = r[i];
    const [x2, z2] = r[(i + 1) % r.length];
    a += x1 * z2 - x2 * z1;
  }
  return a / 2;
}

/** Toglie il punto di chiusura ripetuto e i punti doppi consecutivi. */
export function cleanRing(r: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of r) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.05) out.push(p);
  }
  if (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 0.05) out.pop();
  return out;
}

export interface OrientedBox {
  cx: number;
  cz: number;
  /** Asse lungo (versore). */
  ux: number;
  uz: number;
  /** Semilunghezza lungo l'asse lungo e semilarghezza. */
  L: number;
  W: number;
}

/** Rettangolo orientato di area minima che contiene il poligono (provando le direzioni dei lati). */
export function orientedBox(r: Pt[]): OrientedBox {
  let best: OrientedBox | null = null;
  let bestArea = Infinity;
  for (let i = 0; i < r.length; i++) {
    const [x1, z1] = r[i];
    const [x2, z2] = r[(i + 1) % r.length];
    const len = Math.hypot(x2 - x1, z2 - z1);
    if (len < 1e-6) continue;
    const ux = (x2 - x1) / len;
    const uz = (z2 - z1) / len;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [x, z] of r) {
      const u = x * ux + z * uz;
      const v = -x * uz + z * ux;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (area < bestArea) {
      bestArea = area;
      const cu = (minU + maxU) / 2;
      const cv = (minV + maxV) / 2;
      const box = { cx: cu * ux - cv * uz, cz: cu * uz + cv * ux, ux, uz, L: (maxU - minU) / 2, W: (maxV - minV) / 2 };
      // l'asse lungo diventa u
      best = box.L >= box.W ? box : { cx: box.cx, cz: box.cz, ux: -uz, uz: ux, L: box.W, W: box.L };
    }
  }
  return best!;
}

type RoofKind = 'flat' | 'gable' | 'hip';

/** Forma del tetto secondo i tag e lo stile (la pianta decide poi se si può fare a falde). */
function roofStyle(info: BuildingInfo, h: number): RoofKind {
  const s = info.roofShape;
  if (s === 'flat') return 'flat';
  if (s === 'gabled' || s === 'saltbox') return 'gable';
  if (s === 'hipped' || s === 'pyramidal' || s === 'half-hipped') return 'hip';
  switch (info.style) {
    case 'industrial':
      return h < 0.35 ? 'gable' : 'flat';
    case 'block':
      return h < 0.5 ? 'hip' : 'flat';
    case 'church':
    case 'shed':
      return 'gable';
    default:
      return h < 0.55 ? 'hip' : 'gable';
  }
}

const PITCH: Record<BuildingStyle, number> = { house: 0.55, block: 0.45, industrial: 0.22, shed: 0.35, church: 0.85 };

function parseColor(str: string | undefined, fallback: number): THREE.Color {
  const c = new THREE.Color(fallback);
  if (!str) return c;
  const s = str.trim().toLowerCase();
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(s) || s in THREE.Color.NAMES) c.setStyle(s);
  return c;
}

/** Una finestra da cui affacciarsi: centro sul muro e normale verso l'esterno. */
export interface WindowSpot {
  x: number;
  z: number;
  nx: number;
  nz: number;
  /** Punto cardinale verso cui guarda. */
  dir: string;
}

/** Edificio a più piani in cui si può entrare. */
export interface Enterable {
  outer: Pt[];
  ground: number;
  floors: number;
  windows: WindowSpot[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Numero di piani di un edificio dalla quota della gronda (3 m a piano). */
export function floorsOf(info: BuildingInfo): number {
  return Math.max(1, Math.floor((info.eave + 0.5) / 3));
}

const DIRS = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ovest', 'ovest', 'nord-ovest'];

/** Punto cardinale di una direzione nel piano (x = est, z = sud). */
export function cardinal(nx: number, nz: number): string {
  const ang = Math.atan2(nx, -nz); // 0 = nord, π/2 = est
  const k = Math.round((ang / (Math.PI * 2)) * 8);
  return DIRS[((k % 8) + 8) % 8];
}

/**
 * Finestre da cui affacciarsi: per ognuno dei quattro lati (rispetto ai punti cardinali)
 * il muro esterno più lungo, al suo centro. Ring con area negativa (muri verso l'esterno).
 */
export function windowSpots(outer: Pt[]): WindowSpot[] {
  const best: (WindowSpot & { len: number })[] = [];
  for (let i = 0; i < outer.length; i++) {
    const [x1, z1] = outer[i];
    const [x2, z2] = outer[(i + 1) % outer.length];
    const len = Math.hypot(x2 - x1, z2 - z1);
    if (len < 2) continue;
    const nx = -(z2 - z1) / len;
    const nz = (x2 - x1) / len;
    const side = ((Math.round(Math.atan2(nx, -nz) / (Math.PI / 2)) % 4) + 4) % 4;
    if (!best[side] || best[side].len < len)
      best[side] = { x: (x1 + x2) / 2, z: (z1 + z2) / 2, nx, nz, dir: cardinal(nx, nz), len };
  }
  return best.filter(Boolean).map(({ len: _len, ...w }) => w);
}

/** Ogni edificio, per segnaposto e mira: contorno, centro e quota del colmo (circa). */
export interface BuildingRef {
  outer: Pt[];
  cx: number;
  cz: number;
  top: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface Buildings {
  group: THREE.Group;
  enterable: Enterable[];
  all: BuildingRef[];
}

/** Scatola orientata (assi u, v nel piano): facce laterali e, a scelta, sopra e sotto. Per comignoli, balconi, cornici. */
function box(
  mb: MeshBuilder,
  cx: number,
  cz: number,
  ux: number,
  uz: number,
  hu: number,
  hv: number,
  y0: number,
  y1: number,
  color: THREE.Color,
  faces: { top?: boolean; bottom?: boolean; skip?: number } = { top: true },
): void {
  const vx = -uz;
  const vz = ux;
  const P = (a: number, b: number, y: number): V3 => [cx + a * hu * ux + b * hv * vx, y, cz + a * hu * uz + b * hv * vz];
  const uv = blankUv();
  // lati: +u, +v, −u, −v (skip: indice del lato da non disegnare, es. quello contro il muro)
  const sides: [number, number, number, number, V3][] = [
    [1, -1, 1, 1, [ux, 0, uz]],
    [1, 1, -1, 1, [vx, 0, vz]],
    [-1, 1, -1, -1, [-ux, 0, -uz]],
    [-1, -1, 1, -1, [-vx, 0, -vz]],
  ];
  sides.forEach(([a1, b1, a2, b2, n], i) => {
    if (i === faces.skip) return;
    mb.quad(P(a1, b1, y0), P(a2, b2, y0), P(a2, b2, y1), P(a1, b1, y1), uv[0], uv[1], uv[2], uv[3], color, n);
  });
  if (faces.top) mb.quad(P(-1, -1, y1), P(1, -1, y1), P(1, 1, y1), P(-1, 1, y1), uv[0], uv[1], uv[2], uv[3], color, [0, 1, 0]);
  if (faces.bottom) mb.quad(P(-1, -1, y0), P(1, -1, y0), P(1, 1, y0), P(-1, 1, y0), uv[0], uv[1], uv[2], uv[3], color, [0, -1, 0]);
}

/** Coordinate uv di un tratto di muro liscio della texture di facciata (per parti senza aperture). */
function blankUv(): [V2, V2, V2, V2] {
  const [a, b] = BLANK_U;
  return [[a, 0.02], [b, 0.02], [b, 0.08], [a, 0.08]];
}

/** Colmo o displuvio: listello di coppi lungo la linea a → b (a sezione triangolare). */
function ridgeLine(mb: MeshBuilder, a: V3, b: V3, color: THREE.Color): void {
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const len = Math.hypot(dx, dz);
  if (len < 0.05) return;
  const px = (-dz / len) * 0.15;
  const pz = (dx / len) * 0.15;
  const up = (p: V3, d: number): V3 => [p[0], p[1] + d, p[2]];
  const side = (p: V3, s: number): V3 => [p[0] + px * s, p[1] - 0.03, p[2] + pz * s];
  const L = Math.hypot(len, b[1] - a[1]);
  for (const s of [1, -1]) mb.quad(up(a, 0.1), up(b, 0.1), side(b, s), side(a, s), [0, 0.4], [L, 0.4], [L, 0.6], [0, 0.6], color, [0, 1, 0]);
}

/** Costruisce tutti gli edifici: muri con finestre, porte e tetti. */
export function makeBuildings(features: Feature[], hf: Heightfield): Buildings | null {
  const enterable: Enterable[] = [];
  const all: BuildingRef[] = [];
  const walls = new Map<Facade, MeshBuilder>();
  const roofsTiled = new MeshBuilder();
  const roofsMetal = new MeshBuilder();
  const roofsFlat = new MeshBuilder();
  const doors = new MeshBuilder();
  const railings = new MeshBuilder();
  const basements = new MeshBuilder();
  const wall = (s: Facade) => {
    let b = walls.get(s);
    if (!b) walls.set(s, (b = new MeshBuilder()));
    return b;
  };
  const white = new THREE.Color(0xffffff);
  const dark = new THREE.Color(0x2b2622);
  const wood = new THREE.Color(0x5a4632);
  let idx = 0;

  for (const f of features) {
    if (f.kind !== 'area' || f.cover !== Cover.BUILDING || !f.building) continue;
    const info = (f as AreaFeature).building!;
    if (info.landmark) continue; // campanili e torri: modello a parte
    let outer = cleanRing(f.rings[0] ?? []);
    if (outer.length < 3) continue;
    const area = signedArea(outer);
    if (Math.abs(area) < 4) continue;
    if (area > 0) outer = outer.slice().reverse(); // area negativa: (a, b, c) dei muri guarda fuori
    const holes = f.rings.slice(1).map(cleanRing).filter((r) => r.length >= 3);

    const h1 = hash2(idx, 3);
    const h2 = hash2(idx, 4);
    const h3 = hash2(idx, 6);
    const h4 = hash2(idx, 7);
    idx++;
    const style = info.style;
    const type = info.type ?? '';
    const facade = facadeOf(info, h3);
    // quota del piano terra: la più alta lungo il perimetro (il terreno non copre mai porte e
    // finestre); i muri scendono sotto la più bassa, così a valle non resta una fessura
    let ground = -Infinity;
    let lowest = Infinity;
    for (let i = 0; i < outer.length; i++) {
      const [x1, z1] = outer[i];
      const [x2, z2] = outer[(i + 1) % outer.length];
      const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, z2 - z1)));
      for (let s = 0; s < steps; s++) {
        const h = hf.heightAt(x1 + ((x2 - x1) * s) / steps, z1 + ((z2 - z1) * s) / steps);
        ground = Math.max(ground, h);
        lowest = Math.min(lowest, h);
      }
    }
    const bottom = lowest - 1.5;
    const eaveY = ground + info.eave;
    const tints = MATERIAL_TINTS[facade] ?? WALLS[style];
    const wallColor = parseColor(info.wallColor, tints[Math.floor(h1 * tints.length)]);
    const plastered = facade === 'verdi' || facade === 'legno' || facade === 'tapparelle' || facade === 'palazzina';
    // cornici e cornicione: intonaco più chiaro; nei rustici travi di legno a vista
    const trim =
      plastered || facade === 'chiesa'
        ? wallColor.clone().lerp(white, 0.45)
        : facade === 'pietra'
          ? wallColor.clone().lerp(white, 0.25)
          : facade === 'pannelli' || facade === 'lamiera'
            ? wallColor.clone().multiplyScalar(0.9)
            : wood;
    const [tw, th] = FACADE_TILE[facade];
    const wb = wall(facade);
    // garage, rimesse: niente finestre
    const windows = !GARAGES.has(type) && !(style === 'shed' && facade === 'tapparelle');

    {
      const xs = outer.map((p) => p[0]);
      const zs = outer.map((p) => p[1]);
      const cx = xs.reduce((a, b) => a + b, 0) / xs.length;
      const cz = zs.reduce((a, b) => a + b, 0) / zs.length;
      all.push({ outer, cx, cz, top: eaveY + 2.5, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) });
    }
    const floors = floorsOf(info);
    if (floors >= 2 && (style === 'house' || style === 'block')) {
      const ws = windowSpots(outer);
      if (ws.length) {
        const xs = outer.map((p) => p[0]);
        const zs = outer.map((p) => p[1]);
        enterable.push({
          outer, ground, floors, windows: ws,
          minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs),
        });
      }
    }

    // muri (anche verso i cortili interni): un numero intero di finestre per muro, così nessuna
    // finestra resta tagliata negli spigoli; i muri troppo corti restano pieni
    const slots: number[] = [];
    const addWalls = (ring: Pt[], top: number, record: boolean) => {
      for (let i = 0; i < ring.length; i++) {
        const [x1, z1] = ring[i];
        const [x2, z2] = ring[(i + 1) % ring.length];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (record) slots.push(0);
        if (len < 0.05) continue;
        const n = windows ? Math.floor(len / tw + 0.3) : 0;
        if (record) slots[i] = n;
        const nrm: V3 = [-(z2 - z1) / len, 0, (x2 - x1) / len];
        const [u0, u1] = n >= 1 ? [0, n] : BLANK_U;
        // all'esterno la facciata parte dal piano terra: sotto c'è il basamento
        const from = !record ? bottom : lowest > ground - 0.35 ? lowest - 0.3 : ground - 0.3;
        const v0 = (from - ground) / th;
        const v1 = (top - ground) / th;
        wb.quad([x1, from, z1], [x2, from, z2], [x2, top, z2], [x1, top, z1], [u0, v0], [u1, v0], [u1, v1], [u0, v1], wallColor, nrm);
      }
    };
    addWalls(outer, eaveY, true);
    // i cortili hanno verso opposto: area positiva, così i muri guardano dentro il cortile
    for (const h of holes) addWalls(signedArea(h) < 0 ? h.slice().reverse() : h, eaveY, false);

    // zoccolo: fascia più scura alla base dei muri intonacati, appena sporgente; sui pendii diventa
    // il basamento in pietra che scende fino al terreno a valle (in tutti gli edifici)
    const zocc = plastered || facade === 'chiesa';
    {
      const zh = !zocc ? 0.02 : facade === 'palazzina' ? 0.9 : 0.6;
      const stone = new THREE.Color(h3 < 0.5 ? 0xb4ac9c : 0xc2b6a2);
      const zc = !zocc ? stone : h4 < 0.5 ? wallColor.clone().multiplyScalar(0.8) : new THREE.Color(0xbdb7ab);
      const uv = blankUv();
      for (let i = 0; i < outer.length; i++) {
        const [x1, z1] = outer[i];
        const [x2, z2] = outer[(i + 1) % outer.length];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.05) continue;
        const ex = (x2 - x1) / len;
        const ez = (z2 - z1) / len;
        const d = 0.035;
        const a: V3 = [x1 - ex * d - ez * d, bottom, z1 - ez * d + ex * d];
        const b: V3 = [x2 + ex * d - ez * d, bottom, z2 + ez * d + ex * d];
        const nrm: V3 = [-ez, 0, ex];
        if (zocc) wb.quad([a[0], ground - 0.3, a[2]], [b[0], ground - 0.3, b[2]], [b[0], ground + zh, b[2]], [a[0], ground + zh, a[2]], uv[0], uv[1], uv[2], uv[3], zc, nrm);
        // sotto il piano terra: basamento in pietra, visibile a valle sui pendii
        if (lowest > ground - 0.35) continue; // in piano il basamento resta sottoterra
        const s = 0.06;
        const top = ground - 0.25;
        const a2: V3 = [a[0] - ez * s, bottom, a[2] + ex * s];
        const b2: V3 = [b[0] - ez * s, bottom, b[2] + ex * s];
        const u0 = (x1 * ex + z1 * ez) / STONE_TILE;
        const u1 = u0 + (len + 2 * d) / STONE_TILE;
        const v0 = bottom / STONE_TILE;
        const v1 = top / STONE_TILE;
        basements.quad(a2, b2, [b2[0], top, b2[2]], [a2[0], top, a2[2]], [u0, v0], [u1, v0], [u1, v1], [u0, v1], stone, nrm);
        // copertina del basamento
        wb.quad([a2[0], top, a2[2]], [b2[0], top, b2[2]], [b[0], top, b[2]], [a[0], top, a[2]], uv[0], uv[1], uv[2], uv[3], zocc ? zc : stone, [0, 1, 0]);
      }
    }

    // porta sul lato più lungo, tra due finestre (dove il muro è pieno)
    let best = -1;
    let bestLen = 0;
    for (let i = 0; i < outer.length; i++) {
      const [x1, z1] = outer[i];
      const [x2, z2] = outer[(i + 1) % outer.length];
      const len = Math.hypot(x2 - x1, z2 - z1);
      if (len > bestLen) {
        bestLen = len;
        best = i;
      }
    }
    const big = style === 'industrial';
    const garage = GARAGES.has(type);
    const barnOpen = facade === 'fienile'; // la barchessa è aperta: niente porta
    const dw = big ? 3.6 : garage ? 2.4 : style === 'shed' ? 1.8 : 1.15;
    const dh = big ? 3.6 : garage ? 2.1 : style === 'shed' ? 2.0 : 2.25;
    const slot = big ? DOOR_SLOTS.serranda : garage ? DOOR_SLOTS.garage : DOOR_SLOTS.casa;
    let doorT = -1;
    let doorFrame: { mx: number; mz: number; ex: number; ez: number; nx: number; nz: number; n: number } | null = null;
    if (best >= 0 && !barnOpen && bestLen > dw + 1 && info.eave > dh + 0.3) {
      const [x1, z1] = outer[best];
      const [x2, z2] = outer[(best + 1) % outer.length];
      const ex = (x2 - x1) / bestLen;
      const ez = (z2 - z1) / bestLen;
      const nx = -ez;
      const nz = ex;
      const n = slots[best];
      doorT = n >= 2 ? (1 + Math.floor(h1 * (n - 1))) / n : 0.3 + 0.4 * h1;
      const mx = x1 + (x2 - x1) * doorT + nx * 0.04;
      const mz = z1 + (z2 - z1) * doorT + nz * 0.04;
      doorFrame = { mx, mz, ex, ez, nx, nz, n };
      const y0 = hf.heightAt(mx + nx, mz + nz) - 0.1;
      doors.quad(
        [mx - ex * dw / 2, y0, mz - ez * dw / 2],
        [mx + ex * dw / 2, y0, mz + ez * dw / 2],
        [mx + ex * dw / 2, y0 + dh, mz + ez * dw / 2],
        [mx - ex * dw / 2, y0 + dh, mz - ez * dw / 2],
        [slot / 4, 0], [(slot + 1) / 4, 0], [(slot + 1) / 4, 1], [slot / 4, 1],
        white,
        [nx, 0, nz],
      );
    }

    // poggiolo: un balconcino con la ringhiera al primo piano, sopra l'ingresso, in molte case
    if (doorFrame && style === 'house' && floors >= 2 && (facade === 'verdi' || facade === 'legno' || facade === 'mattoni') && h4 > 0.45) {
      const { mx, mz, ex, ez, nx, nz, n } = doorFrame;
      // davanti alla finestra a sinistra della porta (al centro di una ripetizione)
      const shift = n >= 2 ? -(bestLen / n) / 2 : 0;
      const cx = mx + ex * shift + nx * 0.45;
      const cz = mz + ez * shift + nz * 0.45;
      const y = ground + 3;
      box(wb, cx, cz, ex, ez, 1.1, 0.45, y - 0.16, y, trim, { top: true, bottom: true, skip: 3 });
      railingAround(railings, cx, cz, ex, ez, 1.1, 0.45, y, y + 0.95);
    }

    // balconi delle palazzine: ai piani alti, sui muri lunghi
    if (facade === 'palazzina' && floors >= 2) {
      const solid = h4 < 0.6;
      const pc = wallColor.clone().lerp(white, 0.3);
      for (let i = 0; i < outer.length; i++) {
        const n = slots[i];
        if (n < 2) continue;
        const [x1, z1] = outer[i];
        const [x2, z2] = outer[(i + 1) % outer.length];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 6) continue;
        const ex = (x2 - x1) / len;
        const ez = (z2 - z1) / len;
        const nx = -ez;
        const nz = ex;
        // da una finestra all'altra, lasciando libere le due di testata nei muri lunghi
        const s0 = n >= 4 ? 1 : 0;
        const s1 = n >= 4 ? n - 1 : n;
        const t0 = (s0 / n) * len + 0.25;
        const t1 = (s1 / n) * len - 0.25;
        const hu = (t1 - t0) / 2;
        const depth = 1.05;
        const cx = x1 + ex * (t0 + hu) + nx * depth / 2;
        const cz = z1 + ez * (t0 + hu) + nz * depth / 2;
        for (let fl = 1; fl < floors; fl++) {
          const y = ground + fl * 3;
          box(wb, cx, cz, ex, ez, hu, depth / 2, y - 0.14, y, pc, { top: true, bottom: true, skip: 3 });
          if (solid) {
            // parapetto pieno: davanti e ai lati
            box(wb, cx + nx * (depth / 2 - 0.05), cz + nz * (depth / 2 - 0.05), ex, ez, hu, 0.05, y, y + 0.95, pc, { top: true });
            for (const s of [1, -1])
              box(wb, cx + ex * s * (hu - 0.05) - nx * 0.05, cz + ez * s * (hu - 0.05) - nz * 0.05, ex, ez, 0.05, depth / 2 - 0.05, y, y + 0.95, pc, { top: true });
          } else railingAround(railings, cx, cz, ex, ez, hu, depth / 2, y, y + 1);
        }
      }
    }

    // chiesa: portale ad arco al centro della facciata (la testata dove il modello mette il rosone)
    const obox = orientedBox(outer);
    if (style === 'church' && obox.W > 2.5) {
      const { cx, cz, ux, uz, L } = obox;
      const fx = cx + ux * (L + 0.05);
      const fz = cz + uz * (L + 0.05);
      const pw = Math.min(3, obox.W * 0.5);
      const ph = pw * 1.75;
      const vx = -uz;
      const vz = ux;
      const y0 = hf.heightAt(fx + ux, fz + uz) - 0.1;
      const s = DOOR_SLOTS.portale;
      doors.quad(
        [fx + vx * pw / 2, y0, fz + vz * pw / 2],
        [fx - vx * pw / 2, y0, fz - vz * pw / 2],
        [fx - vx * pw / 2, y0 + ph, fz - vz * pw / 2],
        [fx + vx * pw / 2, y0 + ph, fz + vz * pw / 2],
        [s / 4, 0], [(s + 1) / 4, 0], [(s + 1) / 4, 1], [s / 4, 1],
        white,
        [ux, 0, uz],
      );
    }

    // tetto: a falde su piante rettangolari e su quelle ad angoli retti (a L, a T, a U), piano sulle altre
    const fill = Math.abs(area) / (4 * obox.L * obox.W);
    const baseKind = holes.length ? 'flat' : roofStyle(info, hash2(idx, 5));
    const tagged = info.roofShape !== undefined && info.roofShape !== 'flat';
    let rects: RoofRect[] = [];
    if (baseKind !== 'flat') {
      const single: RoofRect[] = [{ ...obox, pitch: 1, hidden: [false, false] }];
      rects = fill >= 0.9 ? single : (roofPlan(outer, obox) ?? (fill >= 0.82 || tagged ? single : []));
      if (!tagged && rects.some((r) => r.W > 14)) rects = [];
    }
    const kind: RoofKind = rects.length ? baseKind : 'flat';
    const metal = info.roofMaterial === 'metal' || (info.roofMaterial !== 'roof_tiles' && (style === 'industrial' || (style === 'shed' && facade === 'assi' && h2 > 0.5)));
    if (kind === 'flat') {
      const roofColor = parseColor(info.roofColor, FLAT_ROOFS[Math.floor(h2 * FLAT_ROOFS.length)]);
      const contour = outer.map(([x, z]) => new THREE.Vector2(x, z));
      const holeV = holes.map((h) => h.map(([x, z]) => new THREE.Vector2(x, z)));
      const pts = [...contour, ...holeV.flat()];
      let tris: number[][] = [];
      try {
        tris = THREE.ShapeUtils.triangulateShape(contour, holeV);
      } catch {
        tris = [];
      }
      const up: V3 = [0, 1, 0];
      for (const [a, b, c] of tris) {
        const P = (k: number): V3 => [pts[k].x, eaveY, pts[k].y];
        const U = (k: number): V2 => [pts[k].x / 4, pts[k].y / 4];
        roofsFlat.tri(P(a), P(b), P(c), U(a), U(b), U(c), roofColor, up);
      }
      // cornicione: muretto basso sul bordo, con la copertina più chiara
      const parapet = style === 'house' ? 0.25 : 0.7;
      const uv = blankUv();
      for (let i = 0; i < outer.length; i++) {
        const [x1, z1] = outer[i];
        const [x2, z2] = outer[(i + 1) % outer.length];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.05) continue;
        const nrm: V3 = [-(z2 - z1) / len, 0, (x2 - x1) / len];
        wb.quad([x1, eaveY, z1], [x2, eaveY, z2], [x2, eaveY + parapet, z2], [x1, eaveY + parapet, z1], uv[0], uv[1], uv[2], uv[3], trim, nrm);
        // lato interno del muretto
        wb.quad([x2, eaveY, z2], [x1, eaveY, z1], [x1, eaveY + parapet, z1], [x2, eaveY + parapet, z2], uv[0], uv[1], uv[2], uv[3], trim, [-nrm[0], 0, -nrm[2]]);
      }
    } else {
      const roofPal = metal ? METAL_ROOFS : COPPI;
      const roofColor = parseColor(info.roofColor, roofPal[Math.floor(h2 * roofPal.length)]);
      const rb = metal ? roofsMetal : roofsTiled;
      // sporto di gronda: le case venete hanno la "linda" larga
      const o = style === 'industrial' ? 0.3 : style === 'shed' ? 0.45 : style === 'church' ? 0.4 : style === 'block' ? 0.6 : 0.75;
      const fh = metal ? 0.1 : 0.18;
      const uvb = blankUv();
      const up: V3 = [0, 1, 0];
      const ridgeColor = roofColor.clone().multiplyScalar(0.88);
      const soffit = (a: V3, b: V3, c: V3, d: V3) => wb.quad(a, b, c, d, uvb[0], uvb[1], uvb[2], uvb[3], trim, [0, -1, 0]);
      rects.forEach((rect, ri) => {
        const tan = PITCH[style] * rect.pitch;
        const { cx, cz, ux, uz, L, W } = rect;
        const vx = -uz;
        const vz = ux;
        const P = (u: number, v: number, y: number): V3 => [cx + u * ux + v * vx, y, cz + u * uz + v * vz];
        const ye = eaveY - tan * o;
        const yr = eaveY + tan * W;
        const slope = Math.sqrt(1 + tan * tan); // lunghezza della falda per metro orizzontale
        // testate: a capanna (timpano) o a padiglione; quelle dentro un'altra falda sempre a padiglione
        const gableEnd = (k: 0 | 1) => kind === 'gable' && !rect.hidden[k];
        const R0 = gableEnd(0) ? L + o : Math.max(0, L - W);
        const R1 = gableEnd(1) ? L + o : Math.max(0, L - W);
        for (const sv of [1, -1]) {
          // falde lunghe (trapezi nel tetto a padiglione, rettangoli in quello a capanna)
          const e1 = P(-L - o, sv * (W + o), ye);
          const e2 = P(L + o, sv * (W + o), ye);
          const r2 = P(R1, 0, yr);
          const r1 = P(-R0, 0, yr);
          const sl = (W + o) * slope;
          rb.quad(e1, e2, r2, r1, [-L - o, 0], [L + o, 0], [R1, sl], [-R0, sl], roofColor, up);
          // cornicione sotto la gronda: sottogronda piano e frontalino
          soffit(P(-L - o, sv * W, ye - fh), P(L + o, sv * W, ye - fh), P(L + o, sv * (W + o), ye - fh), P(-L - o, sv * (W + o), ye - fh));
          const a = P(-L - o, sv * (W + o), ye - fh);
          const b = P(L + o, sv * (W + o), ye - fh);
          wb.quad(a, b, [b[0], ye, b[2]], [a[0], ye, a[2]], uvb[0], uvb[1], uvb[2], uvb[3], trim, [sv * vx, 0, sv * vz]);
        }
        for (const k of [0, 1] as const) {
          const su = k ? 1 : -1;
          const R = k ? R1 : R0;
          if (!gableEnd(k)) {
            const e1 = P(su * (L + o), -(W + o), ye);
            const e2 = P(su * (L + o), W + o, ye);
            const r = P(su * R, 0, yr);
            const sl = (L + o - R) * slope;
            rb.tri(e1, e2, r, [-(W + o), 0], [W + o, 0], [0, sl], roofColor, up);
            if (rect.hidden[k]) continue; // testata nascosta sotto l'altra falda
            soffit(P(su * L, -(W + o), ye - fh), P(su * L, W + o, ye - fh), P(su * (L + o), W + o, ye - fh), P(su * (L + o), -(W + o), ye - fh));
            const a = P(su * (L + o), -(W + o), ye - fh);
            const b = P(su * (L + o), W + o, ye - fh);
            wb.quad(a, b, [b[0], ye, b[2]], [a[0], ye, a[2]], uvb[0], uvb[1], uvb[2], uvb[3], trim, [su * ux, 0, su * uz]);
            // displuvi: i coppi di colmo scendono fino agli angoli
            if (!metal) for (const sv of [1, -1]) ridgeLine(rb, P(su * (L + o), sv * (W + o), ye), r, ridgeColor);
          } else {
            // timpano: triangolo di muro alla testata
            const a = P(su * L, -W, eaveY);
            const b = P(su * L, W, eaveY);
            const c = P(su * L, 0, yr);
            const v0 = (eaveY - ground) / th;
            const v1 = (yr - ground) / th;
            wb.tri(a, b, c, [0, v0], [(2 * W) / tw, v0], [W / tw, v1], wallColor, [su * ux, 0, su * uz]);
            // tavole di testata lungo le falde (sotto il bordo del tetto)
            for (const sv of [1, -1]) {
              const e = P(su * (L + o), sv * (W + o), ye);
              const r = P(su * (L + o), 0, yr);
              wb.quad(e, r, [r[0], yr - fh, r[2]], [e[0], ye - fh, e[2]], uvb[0], uvb[1], uvb[2], uvb[3], trim, [su * ux, 0, su * uz]);
            }
          }
        }
        if (!metal) ridgeLine(rb, P(-R0, 0, yr), P(R1, 0, yr), ridgeColor);

        // comignoli: nelle case e nelle palazzine, sulla falda del corpo principale vicino al colmo
        if (ri === 0 && !metal && (style === 'house' || style === 'block')) {
          const count = style === 'block' ? 2 : L > 7 && h3 > 0.5 ? 2 : 1;
          const Rm = Math.min(R0, R1);
          for (let c = 0; c < count; c++) {
            const hk = hash2(idx, 20 + c);
            const sv = hash2(idx, 30 + c) < 0.5 ? 1 : -1;
            const vv = sv * W * (0.25 + 0.25 * hk);
            const span = kind === 'hip' ? Rm + (W - Math.abs(vv)) : L;
            const uu = (count === 2 ? (c ? 0.55 : -0.55) : hk - 0.5) * span * 0.8;
            const yRoof = yr - tan * Math.abs(vv);
            const s = style === 'block' ? 0.35 : 0.28;
            const top = Math.max(yr + 0.5, yRoof + 1.1);
            const [ccx, , ccz] = P(uu, vv, 0);
            box(wb, ccx, ccz, ux, uz, s, s, yRoof - 0.4, top, wallColor, { top: false });
            // aperture sotto il cappello e cappello di coppi
            box(wb, ccx, ccz, ux, uz, s * 0.98, s * 0.98, top, top + 0.22, dark, { top: false });
            box(rb, ccx, ccz, ux, uz, s + 0.12, s + 0.12, top + 0.22, top + 0.32, roofColor, { top: true, bottom: true });
          }
        }
      });
    }
  }

  const group = new THREE.Group();
  group.name = 'buildings';
  const facades = makeFacadeTextures();
  for (const [facade, b] of walls) {
    const g = b.build();
    if (g) group.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: facades[facade], vertexColors: true })));
  }
  const tiled = roofsTiled.build();
  if (tiled)
    group.add(new THREE.Mesh(tiled, new THREE.MeshLambertMaterial({ map: makeRoofTexture(), vertexColors: true, side: THREE.DoubleSide })));
  const metalRoofs = roofsMetal.build();
  if (metalRoofs)
    group.add(new THREE.Mesh(metalRoofs, new THREE.MeshLambertMaterial({ map: makeMetalRoofTexture(), vertexColors: true, side: THREE.DoubleSide })));
  const flat = roofsFlat.build();
  if (flat) group.add(new THREE.Mesh(flat, new THREE.MeshLambertMaterial({ map: makeFlatRoofTexture(), vertexColors: true })));
  const base = basements.build();
  if (base) group.add(new THREE.Mesh(base, new THREE.MeshLambertMaterial({ map: makeStoneTexture(), vertexColors: true })));
  const rail = railings.build();
  if (rail)
    group.add(new THREE.Mesh(rail, new THREE.MeshLambertMaterial({ map: makeRailingTexture(), alphaTest: 0.5, side: THREE.DoubleSide })));
  const d = doors.build();
  if (d) {
    const mat = new THREE.MeshLambertMaterial({ map: makeDoorTexture(), alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    group.add(new THREE.Mesh(d, mat));
  }
  return group.children.length ? { group, enterable, all } : null;
}

/** Ringhiera sui tre lati liberi di un balcone (il quarto, −v, è contro il muro). */
function railingAround(mb: MeshBuilder, cx: number, cz: number, ux: number, uz: number, hu: number, hv: number, y0: number, y1: number): void {
  const vx = -uz;
  const vz = ux;
  const P = (a: number, b: number, y: number): V3 => [cx + a * hu * ux + b * hv * vx, y, cz + a * hu * uz + b * hv * vz];
  const white = new THREE.Color(0xffffff);
  const h = y1 - y0;
  const seg = (a1: number, b1: number, a2: number, b2: number, len: number, n: V3) =>
    mb.quad(P(a1, b1, y0), P(a2, b2, y0), P(a2, b2, y1), P(a1, b1, y1), [0, 0], [len, 0], [len, h], [0, h], white, n);
  seg(-1, 1, 1, 1, 2 * hu, [vx, 0, vz]);
  seg(1, -1, 1, 1, 2 * hv, [ux, 0, uz]);
  seg(-1, 1, -1, -1, 2 * hv, [-ux, 0, -uz]);
}
