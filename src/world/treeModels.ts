import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Tree } from 'ez-tree-src/tree';
import { loadPreset } from 'ez-tree-src/presets/index';
import oakBarkColor from 'ez-tree-src/assets/bark/oak_color_1k.jpg';
import oakBarkNormal from 'ez-tree-src/assets/bark/oak_normal_1k.jpg';
import pineBarkColor from 'ez-tree-src/assets/bark/pine_color_1k.jpg';
import pineBarkNormal from 'ez-tree-src/assets/bark/pine_normal_1k.jpg';
import oakLeaf from 'ez-tree-src/assets/leaves/oak_color.png';
import ashLeaf from 'ez-tree-src/assets/leaves/ash_color.png';
import pineLeaf from 'ez-tree-src/assets/leaves/pine_color.png';
import { rng } from './noise';

/**
 * Modelli degli alberi. Querce, frassini, pioppi, pini, alberi da frutto e cespugli sono generati
 * proceduralmente con ez-tree (rami veri, corteccia con rilievo, foglie a ciuffi), alleggeriti per
 * poterne disegnare centinaia. Gli alberi scalabili hanno una forma propria, riconoscibile.
 */

export type TreeKind = 'broadleaf' | 'conifer' | 'bush' | 'fruit';
export type BarkTex = 'oak' | 'pine';
export type LeafTex = 'oak' | 'ash' | 'pine';

export interface TreeModel {
  id: string;
  kind: TreeKind;
  climbable: boolean;
  /** Geometrie con base del tronco nell'origine, già in metri. */
  bark: THREE.BufferGeometry;
  leaves: THREE.BufferGeometry;
  /** Versione alleggerita per la media distanza (stessa forma, meno rami e foglie più grandi). */
  midBark: THREE.BufferGeometry;
  midLeaves: THREE.BufferGeometry;
  barkTex: BarkTex;
  leafTex: LeafTex;
  /** Tinta delle foglie (moltiplica la texture). */
  leafTint: number;
  barkTint: number;
  height: number;
  /** Mezza larghezza massima della chioma (m). */
  radius: number;
}

/** Altezze dei modelli: coerenti con treeTop() in vegetation.ts. */
export const MODEL_HEIGHT: Record<TreeKind, number> = { broadleaf: 13.6, conifer: 14.75, fruit: 4.6, bush: 1.8 };

interface Def {
  id: string;
  kind: TreeKind;
  preset: string;
  seed: number;
  leafTex: LeafTex;
  leafTint: number;
  barkTex: BarkTex;
  barkTint: number;
  /** Quanto alleggerire: frazione di sezioni, lati e foglie mantenuti. */
  detail: number;
  tweak?: (o: Record<string, any>) => void;
}

const DEFS: Def[] = [
  { id: 'quercia', kind: 'broadleaf', preset: 'Oak Medium', seed: 35729, leafTex: 'oak', leafTint: 0xbfd6a0, barkTex: 'oak', barkTint: 0xd8cbb8, detail: 0.55 },
  { id: 'frassino', kind: 'broadleaf', preset: 'Ash Medium', seed: 4211, leafTex: 'ash', leafTint: 0xd8e8c0, barkTex: 'oak', barkTint: 0xc8bfb0, detail: 0.45 },
  {
    id: 'pioppo',
    kind: 'broadleaf',
    preset: 'Aspen Medium',
    seed: 977,
    leafTex: 'ash',
    leafTint: 0xc8e0a8,
    barkTex: 'oak',
    barkTint: 0xe6e0d4,
    detail: 0.7,
  },
  { id: 'pino', kind: 'conifer', preset: 'Pine Medium', seed: 1234, leafTex: 'pine', leafTint: 0xc0d0b0, barkTex: 'pine', barkTint: 0xffffff, detail: 0.5 },
  {
    id: 'abete',
    kind: 'conifer',
    preset: 'Pine Small',
    seed: 8121,
    leafTex: 'pine',
    leafTint: 0xa8c0a0,
    barkTex: 'pine',
    barkTint: 0xe0d8d0,
    detail: 0.45,
  },
  { id: 'frutto', kind: 'fruit', preset: 'Oak Small', seed: 551, leafTex: 'oak', leafTint: 0xd8eab8, barkTex: 'oak', barkTint: 0xc8b8a8, detail: 0.55 },
  { id: 'cespuglio', kind: 'bush', preset: 'Bush 2', seed: 77, leafTex: 'ash', leafTint: 0xc8dcb0, barkTex: 'oak', barkTint: 0xb0a090, detail: 0.6 },
];

/** Riduce sezioni, lati dei rami e numero di foglie (ingrandendole un po' per coprire come prima). */
function lighten(o: Record<string, any>, f: number): void {
  const b = o.branch;
  for (const k of Object.keys(b.sections)) b.sections[k] = Math.max(k === '0' ? 4 : 2, Math.round(b.sections[k] * f));
  for (const k of Object.keys(b.segments)) b.segments[k] = Math.max(3, Math.round(b.segments[k] * f));
  const before = o.leaves.count;
  o.leaves.count = Math.max(3, Math.round(before * f));
  o.leaves.size *= Math.sqrt(before / o.leaves.count);
}

/** Normali delle foglie che puntano fuori dalla chioma: luce morbida e volume, non foglietti piatti. */
function crownNormals(g: THREE.BufferGeometry, center: THREE.Vector3, sy: number): void {
  const pos = g.attributes.position as THREE.BufferAttribute;
  const nor = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).sub(center);
    v.y /= sy;
    v.y += 0.35 * v.length(); // un po' verso l'alto: le chiome sono più chiare in cima
    v.normalize();
    nor.set([v.x, v.y, v.z], i * 3);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
}

/** Genera l'albero con ez-tree e lo porta in metri, con la base del tronco nell'origine. */
function generate(d: Def, detail: number, mid = false): { bark: THREE.BufferGeometry; leaves: THREE.BufferGeometry } {
  const tree = new Tree();
  const o = loadPreset(d.preset);
  o.seed = d.seed;
  lighten(o, detail);
  if (mid && o.branch.levels > 1) {
    // senza l'ultimo livello di rametti: le foglie, più grandi, stanno sui rami del livello prima
    const last = String(o.branch.levels);
    o.branch.levels -= 1;
    o.leaves.count = Math.round(o.leaves.count * (o.branch.children[String(o.branch.levels)] ?? 3) * 0.45);
    o.leaves.size *= 1.5;
    delete o.branch.children[last];
  } else if (mid) {
    // conifere: metà dei palchi, foglie più grandi
    o.branch.children['0'] = Math.round(o.branch.children['0'] * 0.5);
    o.leaves.count = Math.max(3, Math.round(o.leaves.count * 0.7));
    o.leaves.size *= 1.45;
  }
  d.tweak?.(o);
  tree.loadFromJson(o);
  tree.generate();
  const bark = tree.branchesMesh.geometry.clone();
  const leaves = tree.leavesMesh.geometry.clone();
  tree.branchesMesh.geometry.dispose();
  tree.leavesMesh.geometry.dispose();
  // texture della corteccia ripetuta come in ez-tree
  const ts = o.bark.textureScale;
  const uv = bark.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * ts.x, uv.getY(i) / ts.y);
  bark.computeBoundingBox();
  leaves.computeBoundingBox();
  const top = Math.max(bark.boundingBox!.max.y, leaves.boundingBox!.max.y);
  const s = MODEL_HEIGHT[d.kind] / top;
  bark.scale(s, s, s);
  leaves.scale(s, s, s);
  bark.computeBoundingBox();
  leaves.computeBoundingBox();
  const lb = leaves.boundingBox!;
  const center = lb.getCenter(new THREE.Vector3());
  crownNormals(leaves, center, Math.max(0.5, (lb.max.y - lb.min.y) / Math.max(0.1, lb.max.x - lb.min.x)));
  return { bark, leaves };
}

function fromEzTree(d: Def): TreeModel {
  const hi = generate(d, d.detail);
  const mid = generate(d, d.detail * 0.6, true);
  const lb = hi.leaves.boundingBox!;
  const radius = Math.max(-lb.min.x, lb.max.x, -lb.min.z, lb.max.z, 0.5);
  return {
    id: d.id,
    kind: d.kind,
    climbable: false,
    bark: hi.bark,
    leaves: hi.leaves,
    midBark: mid.bark,
    midLeaves: mid.leaves,
    barkTex: d.barkTex,
    leafTex: d.leafTex,
    leafTint: d.leafTint,
    barkTint: d.barkTint,
    height: MODEL_HEIGHT[d.kind],
    radius,
  };
}

// ---------- alberi scalabili ----------

type V3 = [number, number, number];

/** Ramo: cilindro aperto da a a b, che si assottiglia da r0 a r1 (con uv per la corteccia). */
function limb(a: V3, b: V3, r0: number, r1: number, seg: number): THREE.BufferGeometry {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const dir = vb.clone().sub(va);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, Math.max(1, Math.round(len / 2)), true);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.max(1, r0 * 6), (uv.getY(i) * len) / 2.5);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  const mid = va.add(vb).multiplyScalar(0.5);
  return g.translate(mid.x, mid.y, mid.z);
}

/** Ciuffo di foglie: quadrati incrociati sparsi in un ellissoide, con normali verso l'esterno. */
function leafBall(c: V3, r: number, count: number, size: number, rand: () => number, sy = 1): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const corners = [
    [-0.5, 1],
    [-0.5, 0],
    [0.5, 0],
    [0.5, 1],
  ];
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let k = 0; k < count; k++) {
    // punto nell'ellissoide, più fitto verso la superficie
    const u = rand() * 2 - 1;
    const a = rand() * Math.PI * 2;
    const rr = r * Math.cbrt(0.35 + 0.65 * rand());
    const s = Math.sqrt(1 - u * u);
    const p = new THREE.Vector3(Math.cos(a) * s * rr, u * rr * sy, Math.sin(a) * s * rr);
    n.copy(p).normalize();
    n.y += 0.35;
    n.normalize();
    const sz = size * (0.7 + 0.6 * rand());
    e.set((rand() - 0.5) * 1.4, rand() * Math.PI * 2, (rand() - 0.5) * 1.4);
    for (const rot of [0, Math.PI / 2]) {
      q.setFromEuler(e).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot));
      const base = pos.length / 3;
      for (const [x, y] of corners) {
        v.set(x * sz, (y - 0.5) * sz, 0).applyQuaternion(q).add(p);
        pos.push(v.x + c[0], v.y + c[1], v.z + c[2]);
        nor.push(n.x, n.y, n.z);
      }
      uvs.push(0, 1, 0, 0, 1, 0, 1, 1);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  return g;
}

/** Altezza del tronco (prima dei rami) della quercia scalabile: usata anche per i pioli. */
export const OAK_TRUNK = 3.0;

const merge = (gs: THREE.BufferGeometry[]) => {
  const m = mergeGeometries(gs.map((g) => (g.index ? g.toNonIndexed() : g)), false)!;
  return m;
};

/**
 * Grande quercia ramificata (tronco grosso, cinque rami aperti quasi all'altezza degli occhi) e vecchio
 * abete dal tronco nudo con palchi di rami secchi. Stesse proporzioni dei pioli in makeClimbSteps().
 */
function climbModels(): TreeModel[] {
  const rand = rng(91);
  const oakBark: THREE.BufferGeometry[] = [limb([0, 0, 0], [0, OAK_TRUNK, 0], 0.38, 0.38 * 0.7, 10)];
  oakBark.push(limb([0, OAK_TRUNK - 0.2, 0], [0.2, 9.6, -0.1], 0.26, 0.12, 8));
  const oakLeaves: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + 0.3;
    const h0 = 2.2 + (k % 2) * 0.55;
    const elbow: V3 = [Math.cos(a) * 1.9, h0 + 1.3, Math.sin(a) * 1.9];
    const end: V3 = [Math.cos(a) * 3.5, 6.3 + (k % 3) * 0.5, Math.sin(a) * 3.5];
    oakBark.push(limb([Math.cos(a) * 0.2, h0, Math.sin(a) * 0.2], elbow, 0.24, 0.16, 7));
    oakBark.push(limb(elbow, end, 0.16, 0.08, 6));
    for (const side of [-1, 1]) {
      const b = a + side * 0.9;
      oakBark.push(limb(elbow, [elbow[0] + Math.cos(b) * 1.5, elbow[1] + 1.6, elbow[2] + Math.sin(b) * 1.5], 0.08, 0.035, 5));
    }
    oakLeaves.push(leafBall([end[0], end[1] + 1.1, end[2]], 1.9 + (k % 2) * 0.35, 46, 1.25, rand));
  }
  oakLeaves.push(leafBall([0.2, 11.1, -0.1], 2.6, 70, 1.35, rand, 0.95));

  const spruceBark: THREE.BufferGeometry[] = [limb([0, 0, 0], [0, 12.5, 0], 0.3, 0.3 * 0.7, 10)];
  for (let l = 0; l < 5; l++) {
    const h = 1.9 + l * 0.85;
    const len = 1.7 - l * 0.12;
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + l * 0.7;
      const r = 0.27 * (1 - 0.3 * (h / 12.5));
      spruceBark.push(limb([Math.cos(a) * r, h, Math.sin(a) * r], [Math.cos(a) * len, h - 0.35, Math.sin(a) * len], 0.06, 0.025, 4));
    }
  }
  // palchi di rami verdi a cono, dall'alto del tronco nudo
  const spruceLeaves: THREE.BufferGeometry[] = [];
  for (const [y, r, hh, n] of [
    [8.0, 2.9, 5.5, 90],
    [10.6, 2.2, 4.6, 70],
    [12.6, 1.4, 4.3, 45],
  ] as [number, number, number, number][]) {
    for (let k = 0; k < 6; k++) {
      const t = k / 6;
      spruceLeaves.push(leafBall([0, y - hh / 2 + t * hh, 0], r * (1 - t * 0.85), Math.round(n / 6), 1.1, rand, 0.35));
    }
  }
  const make = (id: string, kind: TreeKind, barkParts: THREE.BufferGeometry[], leafParts: THREE.BufferGeometry[], barkTex: BarkTex, leafTex: LeafTex, leafTint: number, barkTint: number, radius: number): TreeModel => {
    const bark = merge(barkParts);
    const leaves = merge(leafParts);
    return { id, kind, climbable: true, bark, leaves, midBark: bark, midLeaves: leaves, barkTex, leafTex, leafTint, barkTint, height: MODEL_HEIGHT[kind], radius };
  };
  return [
    // corteccia più chiara degli altri alberi: si notano anche nel bosco fitto
    make('quercia-scalabile', 'broadleaf', oakBark, oakLeaves, 'oak', 'oak', 0xc4dca4, 0xfff4e0, 5.6),
    make('abete-scalabile', 'conifer', spruceBark, spruceLeaves, 'pine', 'pine', 0xb8d0a8, 0xf0e4d8, 3.2),
  ];
}

let cache: TreeModel[] | null = null;

/** Tutti i modelli (generati una volta sola). */
export function treeModels(): TreeModel[] {
  if (!cache) cache = [...DEFS.map(fromEzTree), ...climbModels()];
  return cache;
}

// ---------- materiali ----------

const loader = new THREE.TextureLoader();
const texCache = new Map<string, THREE.Texture>();
function tex(url: string, srgb: boolean, repeat: boolean): THREE.Texture {
  let t = texCache.get(url);
  if (!t) {
    t = loader.load(url);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    texCache.set(url, t);
  }
  return t;
}

const BARK: Record<BarkTex, [string, string]> = { oak: [oakBarkColor, oakBarkNormal], pine: [pineBarkColor, pineBarkNormal] };
const LEAF: Record<LeafTex, string> = { oak: oakLeaf, ash: ashLeaf, pine: pineLeaf };

/** Tutte le texture usate dagli alberi, per sapere quando sono pronte. */
export function treeTextures(): THREE.Texture[] {
  return [...Object.values(BARK).flatMap(([c, n]) => [tex(c, true, true), tex(n, false, true)]), ...Object.values(LEAF).map((u) => tex(u, true, false))];
}

export function texturesReady(): Promise<void> {
  return Promise.all(
    treeTextures().map(
      (t) =>
        new Promise<void>((res) => {
          const img = t.image as HTMLImageElement | undefined;
          if (img && img.complete && img.naturalWidth) return res();
          const check = () => {
            const im = t.image as HTMLImageElement | undefined;
            if (im && im.complete && im.naturalWidth) res();
            else setTimeout(check, 30);
          };
          check();
        }),
    ),
  ).then(() => undefined);
}

/** Luce uguale sulle due facce (le foglie non hanno un retro scuro). */
export function twoSidedLight(mat: THREE.Material): void {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'),
    );
  };
}

/** Le foglie ondeggiano un poco al vento (più in alto e più all'esterno della chioma). */
export const windTime = { value: 0 };
function sway(mat: THREE.Material): void {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    sh.uniforms.uWind = windTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWind;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
{
  vec3 wp = position;
  #ifdef USE_INSTANCING
  vec3 io = instanceMatrix[3].xyz;
  #else
  vec3 io = vec3(0.0);
  #endif
  float ph = dot(io.xz, vec2(0.13, 0.17)) + dot(wp, vec3(0.9, 0.4, 0.7));
  float amp = 0.035 * max(0.0, wp.y) * (1.0 - uv.y * 0.3);
  transformed.x += amp * (sin(uWind * 1.7 + ph) + 0.4 * sin(uWind * 4.1 + ph * 1.9));
  transformed.z += amp * 0.6 * cos(uWind * 1.3 + ph * 1.3);
}`,
      );
  };
}

const matCache = new Map<string, THREE.MeshLambertMaterial>();

export function barkMaterial(m: TreeModel): THREE.MeshLambertMaterial {
  const key = `bark:${m.barkTex}:${m.barkTint}`;
  let mat = matCache.get(key);
  if (!mat) {
    const [c, n] = BARK[m.barkTex];
    mat = new THREE.MeshLambertMaterial({ map: tex(c, true, true), normalMap: tex(n, false, true), color: m.barkTint });
    matCache.set(key, mat);
  }
  return mat;
}

export function leafMaterial(m: TreeModel): THREE.MeshLambertMaterial {
  const key = `leaf:${m.leafTex}:${m.leafTint}`;
  let mat = matCache.get(key);
  if (!mat) {
    mat = new THREE.MeshLambertMaterial({ map: tex(LEAF[m.leafTex], true, false), color: m.leafTint, alphaTest: 0.5, side: THREE.DoubleSide });
    twoSidedLight(mat);
    sway(mat);
    matCache.set(key, mat);
  }
  return mat;
}
