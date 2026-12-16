import * as THREE from 'three';
import type { Poi } from '../data/landmarks';
import { orientedBox } from './buildings';
import { hash2 } from './noise';

type XZ = [number, number];

/** Solidi a facce piatte con colori per vertice, raccolti in un'unica geometria. */
class Solids {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  private c = new THREE.Color();

  tri(a: number[], b: number[], c: number[], hex: number, hint: number[]): void {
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
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    this.c.setHex(hex, THREE.SRGBColorSpace);
    for (const p of [a, b, c]) {
      this.pos.push(p[0], p[1], p[2]);
      this.nor.push(nx, ny, nz);
      this.col.push(this.c.r, this.c.g, this.c.b);
    }
  }

  /** Solido tra due anelli con lo stesso numero di punti (quello in alto può ridursi a un punto). */
  loft(bottom: XZ[], y0: number, top: XZ[], y1: number, hex: number): void {
    const n = bottom.length;
    let cx = 0;
    let cz = 0;
    for (const [x, z] of bottom) {
      cx += x / n;
      cz += z / n;
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = [bottom[i][0], y0, bottom[i][1]];
      const b = [bottom[j][0], y0, bottom[j][1]];
      const c = [top[j][0], y1, top[j][1]];
      const d = [top[i][0], y1, top[i][1]];
      const hint = [(bottom[i][0] + bottom[j][0]) / 2 - cx, 0, (bottom[i][1] + bottom[j][1]) / 2 - cz];
      this.tri(a, b, c, hex, hint);
      this.tri(a, c, d, hex, hint);
    }
    for (let i = 1; i + 1 < n; i++) {
      this.tri([bottom[0][0], y0, bottom[0][1]], [bottom[i][0], y0, bottom[i][1]], [bottom[i + 1][0], y0, bottom[i + 1][1]], hex, [0, -1, 0]);
      this.tri([top[0][0], y1, top[0][1]], [top[i][0], y1, top[i][1]], [top[i + 1][0], y1, top[i + 1][1]], hex, [0, 1, 0]);
    }
  }

  /** Prisma (o tronco di cono, o cono se r1 = 0) a n lati. */
  prism(x: number, z: number, y0: number, y1: number, r0: number, r1: number, n: number, hex: number, rot = 0): void {
    const ring = (r: number): XZ[] =>
      Array.from({ length: n }, (_, k) => {
        const a = rot + (k / n) * Math.PI * 2;
        return [x + Math.cos(a) * r, z + Math.sin(a) * r];
      });
    this.loft(ring(r0), y0, ring(r1), y1, hex);
  }

  /** Parallelepipedo con semilati hx, hz ruotato di yaw; se top < 1 si restringe verso l'alto (piramide = 0). */
  box(x: number, z: number, y0: number, y1: number, hx: number, hz: number, yaw: number, hex: number, top = 1): void {
    this.loft(rect(x, z, hx, hz, yaw), y0, rect(x, z, hx * top, hz * top, yaw), y1, hex);
  }

  build(): THREE.BufferGeometry | null {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeBoundingSphere();
    return g;
  }
}

function rect(x: number, z: number, hx: number, hz: number, yaw: number): XZ[] {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [
    [-hx, -hz],
    [hx, -hz],
    [hx, hz],
    [-hx, hz],
  ].map(([u, v]) => [x + u * c - v * s, z + u * s + v * c] as XZ);
}

/** Punto a (u, v) dal centro nel riferimento ruotato di yaw. */
function local(p: Poi, u: number, v: number): XZ {
  const c = Math.cos(p.yaw);
  const s = Math.sin(p.yaw);
  return [p.x + u * c - v * s, p.z + u * s + v * c];
}

const STONE = 0xe4ddcc;
const IRON = 0x34302c;
const BRICKS = [0xa85a3c, 0xb46a46, 0x9c5236];
const PLASTER = [0xe8ddc6, 0xefe6d2, 0xdccdb0];
const SPIRES = [0xa0563a, 0x5f8f7a, 0x8c8f8e];

function cross(S: Solids, x: number, z: number, y: number, h: number, yaw: number, hex: number, t = 0.07): void {
  S.box(x, z, y, y + h, t, t, yaw, hex);
  S.box(x, z, y + h * 0.62, y + h * 0.62 + 2 * t, h * 0.28, t, yaw, hex);
}

function campanile(S: Solids, p: Poi, g: number): void {
  const s = p.size;
  const h = hash2(p.seed, 1, 13);
  const wall = h < 0.65 ? BRICKS[p.seed % 3] : PLASTER[p.seed % 3];
  const hw = s / 2;
  const spireH = 1.7 * s;
  const belfry = 1.15 * s;
  const shaftTop = g + Math.max(8, p.height - spireH - belfry - 2.4);
  S.box(p.x, p.z, g - 1.5, g + 1.2, hw + 0.25, hw + 0.25, p.yaw, STONE); // zoccolo
  S.box(p.x, p.z, g + 1.2, shaftTop, hw, hw, p.yaw, wall);
  // lesene agli spigoli e feritoie
  for (const [u, v] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const [cx, cz] = local(p, u * (hw - 0.25), v * (hw - 0.25));
    S.box(cx, cz, g + 1.2, shaftTop, 0.32, 0.32, p.yaw, wall === BRICKS[p.seed % 3] ? 0x95503a : 0xd8cbb0);
  }
  for (const f of [0.42, 0.68])
    for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const [cx, cz] = local(p, u * (hw + 0.02), v * (hw + 0.02));
      const y = g + 1.2 + (shaftTop - g - 1.2) * f;
      S.box(cx, cz, y, y + 1.3, u ? 0.04 : 0.18, u ? 0.18 : 0.04, p.yaw, 0x2a2420);
    }
  // cella campanaria aperta: pilastri agli angoli, la campana in mezzo
  const b0 = shaftTop + 0.4;
  const b1 = b0 + belfry;
  S.box(p.x, p.z, shaftTop, b0, hw + 0.22, hw + 0.22, p.yaw, STONE);
  S.box(p.x, p.z, b0, b0 + 0.25, hw, hw, p.yaw, wall);
  const pw = s * 0.15;
  for (const [u, v] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const [cx, cz] = local(p, u * (hw - pw), v * (hw - pw));
    S.box(cx, cz, b0, b1, pw, pw, p.yaw, wall);
  }
  // archi: architravi sopra le aperture
  S.box(p.x, p.z, b1 - 0.5, b1, hw, hw, p.yaw, wall);
  S.prism(p.x, p.z, b0 + 0.5, b0 + 0.5 + s * 0.42, s * 0.24, s * 0.1, 10, 0x8a6a2a); // campana
  S.box(p.x, p.z, b1, b1 + 0.4, hw + 0.25, hw + 0.25, p.yaw, STONE);
  // cuspide: a piramide, conica su tamburo ottagonale, o piramide con quattro pinnacoli
  const top0 = b1 + 0.4;
  const spire = SPIRES[Math.floor(hash2(p.seed, 2, 17) * SPIRES.length)];
  const form = hash2(p.seed, 4, 19);
  let tip: number;
  if (form < 0.4) {
    S.box(p.x, p.z, top0, top0 + spireH, hw + 0.05, hw + 0.05, p.yaw, spire, 0);
    tip = top0 + spireH;
  } else if (form < 0.75) {
    const r = hw * 0.82;
    S.prism(p.x, p.z, top0, top0 + s * 0.7, r, r, 8, wall, p.yaw + Math.PI / 8);
    S.prism(p.x, p.z, top0 + s * 0.7, top0 + s * 0.7 + spireH, r + 0.1, 0, 8, spire, p.yaw + Math.PI / 8);
    tip = top0 + s * 0.7 + spireH;
  } else {
    S.box(p.x, p.z, top0, top0 + spireH * 1.1, hw * 0.8, hw * 0.8, p.yaw, spire, 0);
    for (const [u, v] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const [cx, cz] = local(p, u * (hw - 0.3), v * (hw - 0.3));
      S.prism(cx, cz, top0, top0 + s * 0.55, 0.32, 0, 6, spire);
    }
    tip = top0 + spireH * 1.1;
  }
  S.prism(p.x, p.z, tip - 0.1, tip + 0.25, 0.18, 0.18, 6, 0xb89a4a); // globo
  cross(S, p.x, p.z, tip + 0.2, 2.2, p.yaw, IRON, 0.08);
}

function chiesa(S: Solids, p: Poi, g: number): void {
  const ring = p.ring!;
  const box = orientedBox(ring);
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, z1] = ring[i];
    const [x2, z2] = ring[(i + 1) % ring.length];
    area += x1 * z2 - x2 * z1;
  }
  const fill = Math.abs(area / 2) / (4 * box.L * box.W);
  const gable = fill >= 0.82 && box.W <= 14;
  // croce sul colmo della facciata (stessa pendenza dei tetti delle chiese)
  const fx = box.cx + box.ux * box.L;
  const fz = box.cz + box.uz * box.L;
  const y = g + p.height + (gable ? 0.85 * box.W : 0.6);
  const yaw = Math.atan2(box.uz, box.ux) + Math.PI / 2;
  cross(S, fx, fz, y - 0.1, Math.max(2, box.W * 0.4), yaw, IRON, 0.1);
  // rosone in facciata: vetro scuro con cornice di pietra, appena davanti al muro
  if (gable && box.W > 3.5) {
    const ry = g + p.height + 0.1;
    const nx = box.ux;
    const nz = box.uz;
    const r = Math.min(1.6, box.W * 0.22);
    const P = (a: number, rr: number, d: number) => [fx + nx * d - nz * Math.cos(a) * rr, ry + Math.sin(a) * rr, fz + nz * d + nx * Math.cos(a) * rr];
    const out = [nx, 0, nz];
    const segs = 12;
    for (let k = 0; k < segs; k++) {
      const a0 = (k / segs) * Math.PI * 2;
      const a1 = ((k + 1) / segs) * Math.PI * 2;
      S.tri(P(0, 0, 0.06), P(a0, r * 0.8, 0.06), P(a1, r * 0.8, 0.06), 0x2f3440, out);
      S.tri(P(a0, r * 0.8, 0.07), P(a0, r, 0.07), P(a1, r, 0.07), STONE, out);
      S.tri(P(a0, r * 0.8, 0.07), P(a1, r, 0.07), P(a1, r * 0.8, 0.07), STONE, out);
    }
  }
}

function torre(S: Solids, p: Poi, g: number): void {
  const hw = p.size / 2;
  const wall = hash2(p.seed, 3, 3) < 0.5 ? 0xb9ae9a : BRICKS[p.seed % 3];
  S.box(p.x, p.z, g - 1.5, g + p.height - 1.6, hw, hw, p.yaw, wall);
  S.box(p.x, p.z, g + p.height - 1.6, g + p.height - 0.9, hw + 0.35, hw + 0.35, p.yaw, wall);
  // merli
  const n = Math.max(2, Math.round(p.size / 1.6));
  for (let i = 0; i < n; i++) {
    const t = -hw + 0.4 + ((2 * hw - 0.8) * i) / (n - 1);
    for (const [u, v] of [[t, hw], [t, -hw], [hw, t], [-hw, t]]) {
      const [cx, cz] = local(p, u, v);
      S.box(cx, cz, g + p.height - 0.9, g + p.height, 0.3, 0.3, p.yaw, wall);
    }
  }
  for (const f of [0.35, 0.6])
    for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const [cx, cz] = local(p, u * (hw + 0.02), v * (hw + 0.02));
      S.box(cx, cz, g + p.height * f, g + p.height * f + 1.4, u ? 0.04 : 0.2, u ? 0.2 : 0.04, p.yaw, 0x2a2420);
    }
}

function serbatoio(S: Solids, p: Poi, g: number): void {
  const R = Math.max(3, p.size / 2);
  const r = Math.max(1.6, R * 0.36);
  const H = p.height;
  const concrete = 0xd8d3c8;
  S.prism(p.x, p.z, g - 1.5, g + H - 7, r, r, 12, concrete);
  S.prism(p.x, p.z, g + H - 7, g + H - 4.6, r, R, 16, 0xcdc7bb);
  S.prism(p.x, p.z, g + H - 4.6, g + H - 1.3, R, R, 16, 0xece8de);
  S.prism(p.x, p.z, g + H - 1.6, g + H - 1.2, R + 0.15, R + 0.15, 16, 0x9a958c);
  S.prism(p.x, p.z, g + H - 1.2, g + H, R + 0.1, 0.5, 16, 0x9a958c);
}

function antenna(S: Solids, p: Poi, g: number): void {
  const H = p.height;
  const r0 = Math.max(1.2, p.size / 2);
  const bands = 7;
  S.box(p.x, p.z, g - 1, g + 0.6, r0 + 0.6, r0 + 0.6, p.yaw, 0xa9a59c);
  for (let i = 0; i < bands; i++) {
    const y0 = g + 0.6 + ((H - 5) * i) / bands;
    const y1 = g + 0.6 + ((H - 5) * (i + 1)) / bands;
    const ra = r0 + (0.3 - r0) * (i / bands);
    const rb = r0 + (0.3 - r0) * ((i + 1) / bands);
    S.box(p.x, p.z, y0, y1, ra, ra, p.yaw, i % 2 ? 0xf0f0ee : 0xc8322a, rb / ra);
  }
  S.prism(p.x, p.z, g + H - 4.4, g + H, 0.12, 0.08, 6, IRON);
  // parabole
  for (const k of [0, 2]) {
    const [cx, cz] = local(p, k ? 0 : 0.9, k ? 0.9 : 0);
    S.prism(cx, cz, g + H * 0.62, g + H * 0.62 + 1.1, 0.55, 0.55, 10, 0xe6e6e2);
  }
}

function ciminiera(S: Solids, p: Poi, g: number): void {
  const r = Math.max(1.2, p.size / 2);
  S.box(p.x, p.z, g - 1.5, g + 2.5, r + 0.6, r + 0.6, p.yaw, 0x8f8a80);
  S.prism(p.x, p.z, g + 2.5, g + p.height - 1.2, r, r * 0.6, 12, 0xa4553a);
  S.prism(p.x, p.z, g + p.height - 1.2, g + p.height, r * 0.64, r * 0.62, 12, 0x4a3a32);
}

function capitello(S: Solids, p: Poi, g: number): void {
  S.box(p.x, p.z, g - 0.6, g + 0.3, 0.55, 0.55, p.yaw, 0xa9a39a);
  S.box(p.x, p.z, g + 0.3, g + 2.2, 0.4, 0.4, p.yaw, 0xefe9dc);
  // nicchia con l'immagine sacra, sul davanti
  const [nx, nz] = local(p, 0.41, 0);
  S.box(nx, nz, g + 1.25, g + 1.95, 0.02, 0.24, p.yaw, 0x2c4a7a);
  const [mx, mz] = local(p, 0.43, 0);
  S.box(mx, mz, g + 1.4, g + 1.8, 0.02, 0.09, p.yaw, 0xd9b86a);
  S.box(p.x, p.z, g + 2.2, g + 2.32, 0.62, 0.62, p.yaw, 0xd8cfbf);
  S.box(p.x, p.z, g + 2.32, g + 2.8, 0.64, 0.64, p.yaw, 0xb5562f, 0.05);
  cross(S, p.x, p.z, g + 2.75, 0.5, p.yaw + Math.PI / 2, IRON, 0.025);
}

function croce(S: Solids, p: Poi, g: number): void {
  S.box(p.x, p.z, g - 0.4, g + 0.35, 0.45, 0.45, p.yaw, 0xa9a39a);
  cross(S, p.x, p.z, g + 0.35, p.height - 0.35, p.yaw, 0x5a3d26, 0.09);
}

function vetta(S: Solids, p: Poi, g: number): void {
  // ometto di pietre
  S.box(p.x, p.z, g - 0.4, g + 0.55, 0.85, 0.75, p.yaw, 0x9d9890, 0.85);
  S.box(p.x, p.z, g + 0.55, g + 1.05, 0.6, 0.55, p.yaw + 0.6, 0x8c877f, 0.8);
  S.box(p.x, p.z, g + 1.05, g + 1.6, 0.4, 0.4, p.yaw + 1.1, 0xa6a198, 0.2);
  if (p.cross) {
    const [cx, cz] = local(p, 1.8, 0);
    S.box(cx, cz, g - 0.3, g + 0.3, 0.5, 0.5, p.yaw, 0x8c877f);
    cross(S, cx, cz, g + 0.3, 6, p.yaw, 0x8a8d90, 0.12);
  }
}

function monumento(S: Solids, p: Poi, g: number): void {
  const H = Math.max(3.5, p.height);
  S.box(p.x, p.z, g - 0.5, g + 0.5, 1.35, 1.35, p.yaw, 0xcfc8b8);
  S.box(p.x, p.z, g + 0.5, g + 1.6, 0.85, 0.85, p.yaw, 0xd8d2c4);
  S.box(p.x, p.z, g + 1.6, g + H - 0.6, 0.5, 0.5, p.yaw, 0xe2dccf, 0.62);
  S.box(p.x, p.z, g + H - 0.6, g + H, 0.31, 0.31, p.yaw, 0xe2dccf, 0);
}

const MODELS: Record<Poi['kind'], (S: Solids, p: Poi, g: number) => void> = {
  chiesa,
  campanile,
  torre,
  serbatoio,
  antenna,
  ciminiera,
  capitello,
  croce,
  vetta,
  monumento,
};

/** Quota del suolo sotto il punto di riferimento: la più bassa sotto la sua base. */
export function poiGround(p: Poi, heightAt: (x: number, z: number) => number): number {
  if (p.ring) {
    let m = Infinity;
    for (const [x, z] of p.ring) m = Math.min(m, heightAt(x, z));
    return m;
  }
  const r = p.size / 2;
  let m = heightAt(p.x, p.z);
  for (const [u, v] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) m = Math.min(m, heightAt(p.x + u * r, p.z + v * r));
  return m;
}

/** Tutti i punti di riferimento in un'unica mesh. */
export function makePoiModels(pois: Poi[], heightAt: (x: number, z: number) => number): THREE.Mesh | null {
  const S = new Solids();
  for (const p of pois) MODELS[p.kind](S, p, poiGround(p, heightAt));
  const g = S.build();
  if (!g) return null;
  const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  mesh.name = 'landmarks';
  return mesh;
}
