import * as THREE from 'three';
import { CROPS, farmLot, type CropKind, type FarmLot } from '../data/crops';
import type { Heightfield } from '../data/elevation';
import { Cover, type CoverGrid } from '../data/landcover';
import { hash2, rng } from './noise';

/**
 * Colture in 3D. Da lontano i campi di mais sono un blocco compatto alto due metri e mezzo, con le
 * piante dipinte sui fianchi: si vedono bene e chiudono la vista, come nella realtà. Vicino al giocatore
 * (entro ~35 m) ci sono le piante vere, in filari: mais, soia, frumento. Il blocco sfuma dove iniziano.
 */

/** Appezzamento nel punto (x, z), con lo stesso campionamento della texture del suolo. */
export function lotAt(grid: CoverGrid, x: number, z: number): FarmLot {
  const c = Math.floor((x + grid.half) / grid.cell);
  const r = Math.floor((z + grid.half) / grid.cell);
  return farmLot(c * grid.cell, r * grid.cell);
}

/** Coltura con piante nel punto, o null (fuori dai campi, sulle capezzagne, nei campi bassi). */
export function cropAt(grid: CoverGrid, x: number, z: number): CropKind | null {
  if (grid.at(x, z) !== Cover.FARMLAND) return null;
  const lot = lotAt(grid, x, z);
  return lot.edge ? null : lot.crop;
}

const MAIS_H = CROPS.mais.height;
/** Raggio delle piante vere attorno al giocatore (mais) e dei campi bassi. */
const NEAR_MAIS = 34;
const NEAR_LOW = 30;
/** Il blocco del mais sparisce entro questa distanza dalla camera (con una sfumatura di 7 m). */
const FADE = 27;
const TILE = 12;
/** Oltre questa distanza dal centro del riquadro le piante si diradano. */
const THIN = 14;

type Plant = 'mais' | 'soia' | 'frumento';
const PLANTS: Plant[] = ['mais', 'soia', 'frumento'];
/** Distanza tra i filari e tra le piante sul filare (m). */
const SPACING: Record<Plant, [number, number]> = { mais: [0.75, 0.5], soia: [0.6, 0.7], frumento: [0.5, 0.5] };
const CAPACITY: Record<Plant, number> = { mais: 14000, soia: 9000, frumento: 13000 };

// ---------- texture disegnate su canvas ----------

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

const greens = ['#4f7a2a', '#5d8a30', '#6a9636', '#48702a', '#76a03c'];

/** Una pianta di mais: fusto, foglie lunghe arcuate, pannocchia e pennacchio. */
function drawMaize(g: CanvasRenderingContext2D, x: number, base: number, h: number, w: number, rand: () => number, shade = 1): void {
  const col = (c: string) => {
    if (shade === 1) return c;
    const n = parseInt(c.slice(1), 16);
    const f = (k: number) => Math.round(((n >> k) & 255) * shade);
    return `rgb(${f(16)},${f(8)},${f(0)})`;
  };
  g.strokeStyle = col('#6b8c36');
  g.lineWidth = w * 0.06;
  g.beginPath();
  g.moveTo(x, base);
  g.lineTo(x + (rand() - 0.5) * w * 0.05, base - h * 0.86);
  g.stroke();
  // foglie lunghe e nastriformi, alternate, che si piegano verso il basso
  for (let i = 0; i < 11; i++) {
    const y = base - h * (0.1 + 0.068 * i);
    const side = i % 2 ? 1 : -1;
    const len = w * (0.32 + 0.14 * rand()) * (1 - i * 0.035);
    g.strokeStyle = col(greens[Math.floor(rand() * greens.length)]);
    g.lineWidth = w * (0.055 - i * 0.003);
    g.beginPath();
    g.moveTo(x, y);
    g.bezierCurveTo(x + side * len * 0.3, y - h * 0.12, x + side * len * 0.8, y - h * 0.08, x + side * len, y + h * (0.02 + 0.06 * rand()));
    g.stroke();
  }
  // pannocchia
  g.fillStyle = col('#a9b45a');
  g.beginPath();
  g.ellipse(x + w * 0.06, base - h * 0.48, w * 0.04, h * 0.07, 0.25, 0, Math.PI * 2);
  g.fill();
  // pennacchio: sottile, che si apre in cima
  g.strokeStyle = col('#b8a55e');
  g.lineWidth = Math.max(1.5, w * 0.014);
  for (let k = 0; k < 5; k++) {
    const tx = x + (k - 2) * w * 0.035;
    g.beginPath();
    g.moveTo(x, base - h * 0.85);
    g.quadraticCurveTo(tx, base - h * 0.93, tx + (k - 2) * w * 0.02, base - h * (0.92 + 0.05 * rand()));
    g.stroke();
  }
}

function maizeTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(256, 512);
  drawMaize(g, 128, 512, 505, 256, rng(5));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Fianco del campo di mais visto da fuori: una parete fitta di piante. */
function maizeWallTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(256, 256);
  g.fillStyle = '#2f4a1c';
  g.fillRect(0, 0, 256, 256);
  const rand = rng(11);
  for (const [shade, n] of [
    [0.55, 14],
    [0.75, 12],
    [1, 10],
  ] as [number, number][])
    for (let i = 0; i < n; i++) drawMaize(g, rand() * 256, 256, 230 + rand() * 26, 110, rand, shade);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** Cespuglio di soia: foglie trifogliate su un ciuffo a cupola. */
function soyTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(128, 128);
  const rand = rng(23);
  g.strokeStyle = '#5d7a2e';
  g.lineWidth = 2;
  for (let i = 0; i < 9; i++) {
    g.beginPath();
    g.moveTo(64, 128);
    g.lineTo(20 + rand() * 88, 30 + rand() * 60);
    g.stroke();
  }
  for (let i = 0; i < 55; i++) {
    const a = rand() * Math.PI;
    const r = 20 + rand() * 40;
    const x = 64 + Math.cos(a) * r * 1.1;
    const y = 120 - Math.sin(a) * r * 1.6;
    g.fillStyle = ['#5e9a34', '#6fae3c', '#4f8a2c', '#7ab648'][Math.floor(rand() * 4)];
    for (let k = 0; k < 3; k++) {
      g.beginPath();
      g.ellipse(x + (k - 1) * 5, y - (k === 1 ? 4 : 0), 5, 8, (k - 1) * 0.6, 0, Math.PI * 2);
      g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Ciuffo di frumento maturo: steli dorati con le spighe. */
function wheatTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(128, 128);
  const rand = rng(31);
  for (let i = 0; i < 70; i++) {
    const x = 6 + rand() * 116;
    const top = 8 + rand() * 30;
    const lean = (rand() - 0.5) * 14;
    g.strokeStyle = ['#c9a85a', '#d8b866', '#b8984e'][Math.floor(rand() * 3)];
    g.lineWidth = 1.4;
    g.beginPath();
    g.moveTo(x, 128);
    g.quadraticCurveTo(x, (128 + top) / 2, x + lean, top + 14);
    g.stroke();
    g.fillStyle = ['#e0c270', '#d2b05e', '#e8cc80'][Math.floor(rand() * 3)];
    g.beginPath();
    g.ellipse(x + lean, top + 7, 2.6, 8, lean * 0.03, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------- materiali ----------

/** Foglie: stessa luce sulle due facce (niente retro scuro), trasparenza a ritaglio. */
function leafMaterial(map: THREE.Texture): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ map, alphaTest: 0.4, side: THREE.DoubleSide, vertexColors: false });
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'),
    );
  };
  return mat;
}

/** Il blocco lontano sparisce (sfumando a punti) vicino alla camera, dove ci sono le piante vere. */
function fadeNear(mat: THREE.MeshLambertMaterial, near: { value: number }): void {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNear = near;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCropPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCropPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCropPos;\nuniform float uNear;')
      .replace(
        'void main() {',
        `void main() {
  float cropD = distance(vCropPos, cameraPosition);
  if (cropD < uNear) discard;
  float cropN = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453);
  if (cropD < uNear + 7.0 && cropN > (cropD - uNear) / 7.0) discard;`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'),
      );
  };
}

// ---------- geometrie delle piante ----------

/** Due (o tre) quadrati incrociati alti h e larghi w, con le normali verso l'alto. */
function crossed(w: number, h: number, planes: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  for (let p = 0; p < planes; p++) {
    const a = (p / planes) * Math.PI;
    const cx = (Math.cos(a) * w) / 2;
    const cz = (Math.sin(a) * w) / 2;
    pos.push(-cx, 0, -cz, cx, 0, cz, cx, h, cz, -cx, 0, -cz, cx, h, cz, -cx, h, -cz);
    uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const nor = new Float32Array(pos.length);
  for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return g;
}

export class Crops {
  readonly group = new THREE.Group();
  /** Distanza entro cui il blocco lontano sparisce: 0 finché si è in volo. */
  readonly near = { value: 0 };
  private plants = new Map<Plant, THREE.InstancedMesh>();
  private lastTile = '';
  private readonly density: number;
  /** Sui dispositivi modesti le piante vere arrivano meno lontano. */
  private readonly reach: number;

  constructor(
    private hf: Heightfield,
    private grid: CoverGrid,
    lowEnd: boolean,
  ) {
    this.group.name = 'crops';
    this.density = lowEnd ? 0.6 : 1;
    this.reach = lowEnd ? 0.75 : 1;
    const canopy = this.makeCanopy();
    if (canopy) this.group.add(...canopy);
    const geo: Record<Plant, THREE.BufferGeometry> = {
      mais: crossed(1.1, MAIS_H, 2),
      soia: crossed(0.9, CROPS.soia.height, 3),
      frumento: crossed(0.8, CROPS.frumento.height, 3),
    };
    const tex: Record<Plant, () => THREE.Texture> = { mais: maizeTexture, soia: soyTexture, frumento: wheatTexture };
    for (const k of PLANTS) {
      const im = new THREE.InstancedMesh(geo[k], leafMaterial(tex[k]()), Math.round(CAPACITY[k] * this.density));
      im.count = 0;
      im.frustumCulled = false;
      im.name = `crop-${k}`;
      this.plants.set(k, im);
      this.group.add(im);
    }
  }

  /** Piante vere attivate (a terra) o no (in volo, il blocco si vede ovunque). */
  setNear(on: boolean): void {
    this.near.value = on ? FADE * this.reach : 0;
    for (const im of this.plants.values()) im.visible = on;
  }

  /**
   * Blocco dei campi di mais: tetto a 2,6 m sopra il suolo e fianchi verso ciò che non è mais,
   * campionati ogni 2 m (di più sulle aree grandi), con i tetti uniti a strisce.
   */
  private makeCanopy(): THREE.Mesh[] | null {
    const { grid, hf } = this;
    const half = grid.half;
    let step = 2;
    // aree molto grandi: campionamento più rado per restare leggeri
    while (((2 * half) / step) ** 2 > 1.2e6) step *= 1.5;
    const n = Math.floor((2 * half) / step);
    const filled = new Uint8Array(n * n);
    let any = false;
    for (let r = 0; r < n; r++)
      for (let c = 0; c < n; c++) {
        const x = -half + (c + 0.5) * step;
        const z = -half + (r + 0.5) * step;
        if (cropAt(grid, x, z) === 'mais') {
          filled[r * n + c] = 1;
          any = true;
        }
      }
    if (!any) return null;
    const at = (c: number, r: number) => (c >= 0 && r >= 0 && c < n && r < n ? filled[r * n + c] : 0);
    const X = (c: number) => -half + c * step;
    const Y = (x: number, z: number, top: number) => hf.heightAt(x, z) + top;
    const top: number[] = [];
    const topCol: number[] = [];
    const wall: number[] = [];
    const wallUv: number[] = [];
    const col = new THREE.Color();
    const H = MAIS_H - 0.1;
    // tetti: strisce lungo x lunghe al massimo 8 campioni
    for (let r = 0; r < n; r++) {
      let c = 0;
      while (c < n) {
        if (!filled[r * n + c]) {
          c++;
          continue;
        }
        let e = c;
        while (e + 1 < n && filled[r * n + e + 1] && e - c < 7) e++;
        const x0 = X(c);
        const x1 = X(e + 1);
        const z0 = X(r);
        const z1 = X(r + 1);
        const p = [
          [x0, Y(x0, z0, H), z0],
          [x1, Y(x1, z0, H), z0],
          [x1, Y(x1, z1, H), z1],
          [x0, Y(x0, z1, H), z1],
        ];
        for (const k of [0, 2, 1, 0, 3, 2]) top.push(...p[k]);
        const v = 0.85 + 0.25 * hash2(c, r, 3);
        col.setRGB(0.2 * v, 0.33 * v, 0.12 * v, THREE.SRGBColorSpace);
        for (let k = 0; k < 6; k++) topCol.push(col.r, col.g, col.b);
        c = e + 1;
      }
    }
    // fianchi: un riquadro di piante per ogni lato di campione che dà su un non-mais
    const side = (xa: number, za: number, xb: number, zb: number, u0: number) => {
      const ya = hf.heightAt(xa, za);
      const yb = hf.heightAt(xb, zb);
      const u1 = u0 + step / 2.2;
      const q = [
        [xa, ya - 0.2, za, u0, 0],
        [xb, yb - 0.2, zb, u1, 0],
        [xb, yb + H, zb, u1, 1],
        [xa, ya + H, za, u0, 1],
      ];
      for (const k of [0, 1, 2, 0, 2, 3]) {
        wall.push(q[k][0], q[k][1], q[k][2]);
        wallUv.push(q[k][3], q[k][4]);
      }
    };
    for (let r = 0; r < n; r++)
      for (let c = 0; c < n; c++) {
        if (!filled[r * n + c]) continue;
        const u = hash2(c, r, 5) * 4;
        if (!at(c, r - 1)) side(X(c), X(r), X(c + 1), X(r), u);
        if (!at(c, r + 1)) side(X(c + 1), X(r + 1), X(c), X(r + 1), u);
        if (!at(c - 1, r)) side(X(c), X(r + 1), X(c), X(r), u);
        if (!at(c + 1, r)) side(X(c + 1), X(r), X(c + 1), X(r + 1), u);
      }
    const up = (g: THREE.BufferGeometry, count: number) => {
      const nor = new Float32Array(count * 3);
      for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    };
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.Float32BufferAttribute(top, 3));
    tg.setAttribute('color', new THREE.Float32BufferAttribute(topCol, 3));
    up(tg, top.length / 3);
    tg.computeBoundingSphere();
    const topMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    fadeNear(topMat, this.near);
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wall, 3));
    wg.setAttribute('uv', new THREE.Float32BufferAttribute(wallUv, 2));
    up(wg, wall.length / 3);
    wg.computeBoundingSphere();
    const wallMat = new THREE.MeshLambertMaterial({ map: maizeWallTexture(), side: THREE.DoubleSide });
    fadeNear(wallMat, this.near);
    const tm = new THREE.Mesh(tg, topMat);
    const wm = new THREE.Mesh(wg, wallMat);
    tm.name = 'maize-canopy-top';
    wm.name = 'maize-canopy-side';
    return [tm, wm];
  }

  reset(): void {
    this.lastTile = '';
  }

  /** Rigenera le piante vicine quando il giocatore cambia riquadro. */
  update(px: number, pz: number): void {
    const tx = Math.floor(px / TILE);
    const tz = Math.floor(pz / TILE);
    const key = `${tx},${tz}`;
    if (key === this.lastTile) return;
    this.lastTile = key;
    const cx = (tx + 0.5) * TILE;
    const cz = (tz + 0.5) * TILE;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const v = new THREE.Vector3();
    const yAxis = new THREE.Vector3(0, 1, 0);
    const color = new THREE.Color();
    const counts: Record<Plant, number> = { mais: 0, soia: 0, frumento: 0 };
    const caps: Record<Plant, number> = { mais: 0, soia: 0, frumento: 0 };
    for (const k of PLANTS) caps[k] = this.plants.get(k)!.instanceMatrix.count;
    // a riquadri di 4 m: la coltura si legge al centro, le singole piante controllano bordi e capezzagne
    const R = NEAR_MAIS * this.reach + TILE;
    const B = 4;
    for (let bz = Math.floor((cz - R) / B); bz <= Math.floor((cz + R) / B); bz++)
      for (let bx = Math.floor((cx - R) / B); bx <= Math.floor((cx + R) / B); bx++) {
        const ox = bx * B;
        const oz = bz * B;
        const dist = Math.hypot(ox + B / 2 - cx, oz + B / 2 - cz);
        if (dist > R) continue;
        // la coltura ai quattro angoli: se è dappertutto la stessa basta un controllo, altrimenti pianta per pianta
        const corners = [cropAt(this.grid, ox, oz), cropAt(this.grid, ox + B, oz), cropAt(this.grid, ox, oz + B), cropAt(this.grid, ox + B, oz + B)];
        const mixed = corners.some((c) => c !== corners[0]);
        const kinds = new Set(corners.filter((c): c is Plant => c === 'mais' || c === 'soia' || c === 'frumento'));
        for (const kind of kinds) {
          const lim = (kind === 'mais' ? NEAR_MAIS : NEAR_LOW) * this.reach + TILE / 2;
          if (dist > lim) continue;
          const lot = lotAt(this.grid, ox + B / 2, oz + B / 2);
          const [rowGap, gap0] = SPACING[kind];
          const gap = gap0 / this.density;
          // filari continui da un riquadro all'altro: allineati alla griglia del mondo
          const across0 = Math.ceil((lot.alongX ? ox : oz) / rowGap);
          const across1 = Math.floor(((lot.alongX ? ox : oz) + B) / rowGap);
          for (let a = across0; a <= across1; a++) {
            const along0 = Math.ceil((lot.alongX ? oz : ox) / gap);
            const along1 = Math.floor(((lot.alongX ? oz : ox) + B) / gap);
            for (let b = along0; b <= along1; b++) {
              if (counts[kind] >= caps[kind]) break;
              const h = hash2(a, b, 41);
              const across = a * rowGap + (h - 0.5) * rowGap * 0.25;
              const along = b * gap + (hash2(b, a, 43) - 0.5) * gap * 0.6;
              const x = lot.alongX ? across : along;
              const z = lot.alongX ? along : across;
              // più lontano dal giocatore le piante si diradano: le coprono quelle davanti
              const pd = Math.hypot(x - cx, z - cz);
              if (pd > THIN && hash2(b, a, 59) > THIN / pd) continue;
              if (mixed && cropAt(this.grid, x, z) !== kind) continue;
              const scale = 0.82 + 0.3 * hash2(a, b, 47);
              q.setFromAxisAngle(yAxis, h * Math.PI * 2);
              v.set(x, this.hf.heightAt(x, z) - 0.05, z);
              s.set(1, scale, 1);
              m.compose(v, q, s);
              const im = this.plants.get(kind)!;
              im.setMatrixAt(counts[kind], m);
              const t = 0.85 + 0.25 * hash2(a, b, 53);
              color.setRGB(t, t, t * (kind === 'frumento' ? 0.95 : 1));
              im.setColorAt(counts[kind], color);
              counts[kind]++;
            }
          }
        }
      }
    for (const k of PLANTS) {
      const im = this.plants.get(k)!;
      im.count = counts[k];
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
  }
}
