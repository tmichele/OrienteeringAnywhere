import * as THREE from 'three';
import type { Heightfield } from '../data/elevation';
import { Cover, type AreaFeature, type BuildingInfo, type BuildingStyle, type Feature, type Pt } from '../data/landcover';
import { FACADE_TILE, makeDoorTexture, makeFacadeTextures, makeRoofTexture } from './facades';
import { hash2 } from './noise';

/** Tinte tipiche: intonaci veneti, palazzine, capannoni, legno, pietra. */
const WALLS: Record<BuildingStyle, number[]> = {
  house: [0xf3dfb5, 0xe8b468, 0xeaa58a, 0xf3d68c, 0xe9b8a8, 0xd98b6f, 0xf2eee6, 0xe6c79a],
  block: [0xf0e6d2, 0xe6d3b5, 0xd9c4a5, 0xead2b0, 0xe3c0a0, 0xd8d2c8],
  industrial: [0xc8cbcd, 0xb7bcc0, 0xd9d6cf, 0x9aa5ad, 0xc7c0b2],
  shed: [0x8a6a4a, 0x9a7a55, 0xa8a29a, 0x7d6448],
  church: [0xe8dcc8, 0xdccfb6, 0xefe6d6],
};
const COPPI = [0xb5562f, 0xa64b2a, 0xc0663b, 0x9c4a2e, 0xb86b48];
const FLAT_ROOFS = [0x8c8a86, 0x9a9895, 0x7d7b78, 0xa29d94];
const METAL_ROOFS = [0x8f9498, 0x7f878c, 0xa14a2c];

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

function chooseRoof(info: BuildingInfo, fill: number, box: OrientedBox, h: number): RoofKind {
  const s = info.roofShape;
  if (s === 'flat') return 'flat';
  if (s === 'gabled' || s === 'saltbox') return 'gable';
  if (s === 'hipped' || s === 'pyramidal' || s === 'half-hipped') return 'hip';
  // un tetto a falde serve una pianta abbastanza rettangolare e non enorme
  if (fill < 0.82 || box.W > 14) return 'flat';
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

/** Costruisce tutti gli edifici: muri con finestre, porte e tetti. */
export function makeBuildings(features: Feature[], hf: Heightfield): Buildings | null {
  const enterable: Enterable[] = [];
  const all: BuildingRef[] = [];
  const walls = new Map<BuildingStyle, MeshBuilder>();
  const roofsTiled = new MeshBuilder();
  const roofsFlat = new MeshBuilder();
  const doors = new MeshBuilder();
  const wall = (s: BuildingStyle) => {
    let b = walls.get(s);
    if (!b) walls.set(s, (b = new MeshBuilder()));
    return b;
  };
  const white = new THREE.Color(0xffffff);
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
    idx++;
    const style = info.style;
    let ground = Infinity;
    for (const [x, z] of outer) ground = Math.min(ground, hf.heightAt(x, z));
    const bottom = ground - 1.5;
    const eaveY = ground + info.eave;
    const wallColor = parseColor(info.wallColor, WALLS[style][Math.floor(h1 * WALLS[style].length)]);
    const [tw, th] = FACADE_TILE[style];
    const wb = wall(style);

    {
      const xs = outer.map((p) => p[0]);
      const zs = outer.map((p) => p[1]);
      const cx = xs.reduce((a, b) => a + b, 0) / xs.length;
      const cz = zs.reduce((a, b) => a + b, 0) / zs.length;
      all.push({ outer, cx, cz, top: eaveY + 2.5, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) });
    }
    const floors = floorsOf(info);
    if (floors >= 2 && (style === 'house' || style === 'block')) {
      const windows = windowSpots(outer);
      if (windows.length) {
        const xs = outer.map((p) => p[0]);
        const zs = outer.map((p) => p[1]);
        enterable.push({
          outer, ground, floors, windows,
          minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs),
        });
      }
    }

    // muri (anche verso i cortili interni)
    const addWalls = (ring: Pt[], top: number) => {
      let acc = h2 * tw; // sfasa le finestre tra edifici
      for (let i = 0; i < ring.length; i++) {
        const [x1, z1] = ring[i];
        const [x2, z2] = ring[(i + 1) % ring.length];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.05) continue;
        const nrm: V3 = [-(z2 - z1) / len, 0, (x2 - x1) / len];
        const u0 = acc / tw;
        const u1 = (acc + len) / tw;
        const v0 = (bottom - ground) / th;
        const v1 = (top - ground) / th;
        wb.quad([x1, bottom, z1], [x2, bottom, z2], [x2, top, z2], [x1, top, z1], [u0, v0], [u1, v0], [u1, v1], [u0, v1], wallColor, nrm);
        acc += len;
      }
    };
    addWalls(outer, eaveY);
    // i cortili hanno verso opposto: area positiva, così i muri guardano dentro il cortile
    for (const h of holes) addWalls(signedArea(h) < 0 ? h.slice().reverse() : h, eaveY);

    // porta sul lato più lungo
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
    const dw = big ? 3.6 : style === 'shed' ? 1.8 : 1.15;
    const dh = big ? 3.6 : style === 'shed' ? 2.0 : 2.25;
    if (best >= 0 && bestLen > dw + 1 && info.eave > dh + 0.3) {
      const [x1, z1] = outer[best];
      const [x2, z2] = outer[(best + 1) % outer.length];
      const ex = (x2 - x1) / bestLen;
      const ez = (z2 - z1) / bestLen;
      const nx = -ez;
      const nz = ex;
      const t = 0.3 + 0.4 * h1;
      const mx = x1 + (x2 - x1) * t + nx * 0.04;
      const mz = z1 + (z2 - z1) * t + nz * 0.04;
      const y0 = hf.heightAt(mx + nx, mz + nz) - 0.1;
      const ua = big ? 0.5 : 0;
      const ub = big ? 1 : 0.5;
      doors.quad(
        [mx - ex * dw / 2, y0, mz - ez * dw / 2],
        [mx + ex * dw / 2, y0, mz + ez * dw / 2],
        [mx + ex * dw / 2, y0 + dh, mz + ez * dw / 2],
        [mx - ex * dw / 2, y0 + dh, mz - ez * dw / 2],
        [ua, 0], [ub, 0], [ub, 1], [ua, 1],
        white,
        [nx, 0, nz],
      );
    }

    // tetto
    const box = orientedBox(outer);
    const fill = Math.abs(area) / (4 * box.L * box.W);
    const kind = holes.length ? 'flat' : chooseRoof(info, fill, box, hash2(idx, 5));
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
        const U = (k: number): V2 => [pts[k].x / 3, pts[k].y / 3];
        roofsFlat.tri(P(a), P(b), P(c), U(a), U(b), U(c), roofColor, up);
      }
      // cornicione: muretto basso sul bordo
      const parapet = style === 'house' ? 0 : 0.6;
      if (parapet) {
        for (let i = 0; i < outer.length; i++) {
          const [x1, z1] = outer[i];
          const [x2, z2] = outer[(i + 1) % outer.length];
          const len = Math.hypot(x2 - x1, z2 - z1);
          if (len < 0.05) continue;
          const nrm: V3 = [-(z2 - z1) / len, 0, (x2 - x1) / len];
          wb.quad([x1, eaveY, z1], [x2, eaveY, z2], [x2, eaveY + parapet, z2], [x1, eaveY + parapet, z1], [0, 0.98], [0.01, 0.98], [0.01, 0.99], [0, 0.99], wallColor, nrm);
        }
      }
    } else {
      const roofPal = style === 'industrial' ? METAL_ROOFS : COPPI;
      const roofColor = parseColor(info.roofColor, roofPal[Math.floor(h2 * roofPal.length)]);
      const tan = PITCH[style];
      const o = style === 'industrial' || style === 'shed' ? 0.3 : 0.55;
      const { cx, cz, ux, uz, L, W } = box;
      const vx = -uz;
      const vz = ux;
      const P = (u: number, v: number, y: number): V3 => [cx + u * ux + v * vx, y, cz + u * uz + v * vz];
      const ye = eaveY - tan * o;
      const yr = eaveY + tan * W;
      const slope = Math.sqrt(1 + tan * tan); // lunghezza della falda per metro orizzontale
      const R = kind === 'gable' ? L + o : Math.max(0, L - W);
      const up: V3 = [0, 1, 0];
      for (const sv of [1, -1]) {
        // falde lunghe (trapezi nel tetto a padiglione, rettangoli in quello a capanna)
        const e1 = P(-L - o, sv * (W + o), ye);
        const e2 = P(L + o, sv * (W + o), ye);
        const r2 = P(R, 0, yr);
        const r1 = P(-R, 0, yr);
        const sl = (W + o) * slope;
        roofsTiled.quad(e1, e2, r2, r1, [(-L - o) / 1, 0], [(L + o) / 1, 0], [R, sl], [-R, sl], roofColor, up);
      }
      if (kind === 'hip') {
        for (const su of [1, -1]) {
          const e1 = P(su * (L + o), -(W + o), ye);
          const e2 = P(su * (L + o), W + o, ye);
          const r = P(su * R, 0, yr);
          const sl = (L + o - R) * slope;
          roofsTiled.tri(e1, e2, r, [-(W + o), 0], [W + o, 0], [0, sl], roofColor, up);
        }
      } else {
        // timpani: triangoli di muro alle due testate
        for (const su of [1, -1]) {
          const a = P(su * L, -W, eaveY);
          const b = P(su * L, W, eaveY);
          const c = P(su * L, 0, yr);
          const v0 = (eaveY - ground) / th;
          const v1 = (yr - ground) / th;
          wb.tri(a, b, c, [0, v0], [(2 * W) / tw, v0], [W / tw, v1], wallColor, [su * ux, 0, su * uz]);
        }
      }
    }
  }

  const group = new THREE.Group();
  group.name = 'buildings';
  const facades = makeFacadeTextures();
  for (const [style, b] of walls) {
    const g = b.build();
    if (g) group.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: facades[style], vertexColors: true })));
  }
  const tiled = roofsTiled.build();
  if (tiled)
    group.add(new THREE.Mesh(tiled, new THREE.MeshLambertMaterial({ map: makeRoofTexture(), vertexColors: true, side: THREE.DoubleSide })));
  const flat = roofsFlat.build();
  if (flat) group.add(new THREE.Mesh(flat, new THREE.MeshLambertMaterial({ vertexColors: true })));
  const d = doors.build();
  if (d) {
    const mat = new THREE.MeshLambertMaterial({ map: makeDoorTexture(), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    group.add(new THREE.Mesh(d, mat));
  }
  return group.children.length ? { group, enterable, all } : null;
}
