import { vegClass } from './undergrowth';
import * as THREE from 'three';
import type { Heightfield } from '../data/elevation';
import { Cover, type CoverGrid } from '../data/landcover';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash2, rng } from './noise';
import { barkMaterial, leafMaterial, OAK_TRUNK, texturesReady, treeModels, twoSidedLight, type TreeModel } from './treeModels';

const MAX_TREES = 45_000;
const CHUNK = 250; // lato dei blocchi (m) per il livello di dettaglio

export interface TreeSpot {
  x: number;
  z: number;
  y: number;
  kind: 'broadleaf' | 'conifer' | 'bush' | 'fruit';
  scale: number;
  /** Rotazione attorno all'asse verticale e allungamento verticale aggiuntivo. */
  rot: number;
  stretch: number;
  /** Alberi grandi con pioli di legno sul tronco: ci si può arrampicare. */
  climbable?: boolean;
}

/** Quota della cima rispetto alla base, coerente con makeGeometries(). */
export function treeTop(s: TreeSpot): number {
  const h = s.kind === 'broadleaf' ? 13.6 : s.kind === 'conifer' ? 14.75 : s.kind === 'fruit' ? 4.6 : 1.8;
  return h * s.scale * s.stretch;
}

/** Quota da cui parte la chioma: fin lì arrivano i pioli. */
export function crownBase(s: TreeSpot): number {
  const h = s.kind === 'broadleaf' ? 5.4 : s.kind === 'conifer' ? 3.0 : 1.0;
  return h * s.scale * s.stretch;
}

/** Quanti alberi scalabili al massimo, per le prestazioni dei pioli. */
const MAX_CLIMBABLE = 250;

/** Raggio del tronco (m) usato per le collisioni; i cespugli si attraversano. Coerente con makeParts(). */
export function trunkRadius(s: TreeSpot): number {
  // gli alberi scalabili hanno il tronco più grosso (vedi makeClimbGeometries)
  if (s.climbable && s.kind === 'broadleaf') return 0.38 * s.scale;
  if (s.climbable && s.kind === 'conifer') return 0.3 * s.scale;
  switch (s.kind) {
    case 'broadleaf':
      return 0.28 * s.scale;
    case 'conifer':
      return 0.24 * s.scale;
    case 'fruit':
      return 0.15 * s.scale;
    default:
      return 0;
  }
}

/** Densità (alberi per m²) e tipo di vegetazione per ogni suolo. */
function density(c: Cover): number {
  switch (c) {
    case Cover.FOREST:
      return 1 / 45;
    case Cover.SCRUB:
      return 1 / 30;
    case Cover.ORCHARD:
      return 1 / 40;
    case Cover.GRASS:
    case Cover.OPEN:
      return 1 / 2500;
    case Cover.FARMLAND:
      return 1 / 6000;
    case Cover.URBAN:
      return 1 / 1500;
    case Cover.WETLAND:
      return 1 / 300;
    default:
      return 0;
  }
}

/** Distribuisce gli alberi in modo riproducibile, con un tetto massimo per le prestazioni. */
export function placeTrees(hf: Heightfield, grid: CoverGrid, seed = 7): TreeSpot[] {
  const rand = rng(seed);
  const step = 4; // campionamento su una griglia di 4 m con jitter
  const half = grid.half;
  const cells = Math.floor((2 * half) / step);
  // stima del totale per ridurre uniformemente la densità se si supera il tetto
  let expected = 0;
  for (let r = 0; r < cells; r += 4)
    for (let c = 0; c < cells; c += 4)
      expected += density(grid.at(-half + (c + 0.5) * step, -half + (r + 0.5) * step)) * step * step * 16;
  const thin = Math.min(1, MAX_TREES / Math.max(1, expected));

  const out: TreeSpot[] = [];
  for (let r = 0; r < cells; r++) {
    for (let c = 0; c < cells; c++) {
      const x = -half + (c + rand()) * step;
      const z = -half + (r + rand()) * step;
      const cover = grid.at(x, z);
      // sottobosco fitto (i verdi della carta): più arbusti
      const vc = vegClass(cover, x, z);
      const dense = cover === Cover.FOREST ? [1, 1.5, 2.1, 2.1][vc] : cover === Cover.SCRUB ? [1, 0.55, 1, 1.7][vc] : 1;
      const p = density(cover) * dense * step * step * thin;
      if (p <= 0 || rand() >= p) continue;
      const y = hf.heightAt(x, z);
      let kind: TreeSpot['kind'];
      if (cover === Cover.FOREST && vc > 0 && rand() < 0.3 * vc) kind = 'bush';
      else if (cover === Cover.SCRUB) kind = rand() < 0.75 ? 'bush' : 'broadleaf';
      else if (cover === Cover.ORCHARD) kind = 'fruit';
      else if (cover === Cover.WETLAND) kind = rand() < 0.5 ? 'bush' : 'broadleaf';
      else {
        // più conifere salendo di quota
        const pConifer = Math.min(0.95, Math.max(0.05, (y - 500) / 900));
        kind = rand() < pConifer ? 'conifer' : 'broadleaf';
      }
      const scale = 0.75 + rand() * 0.6;
      const rot = rand() * Math.PI * 2;
      const stretch = 0.85 + rand() * 0.35;
      // solo alcuni dei più grandi
      const climbable = (kind === 'broadleaf' || kind === 'conifer') && scale * stretch > 1.2 && rand() < 0.08;
      out.push({ x, z, y, kind, scale, rot, stretch, climbable });
      if (out.length >= MAX_TREES) break;
    }
    if (out.length >= MAX_TREES) break;
  }
  let n = 0;
  for (const t of out) if (t.climbable && ++n > MAX_CLIMBABLE) t.climbable = false;
  return out;
}

// ---------- sagome per gli alberi lontani ----------

const CELL_W = 256;
const SIDE_H = 512;
const TOP_H = 256;
const ATLAS_COLS = 5;

interface Atlas {
  target: THREE.WebGLRenderTarget;
  /** Per ogni modello: rettangoli uv [u0, v0, u1, v1] della vista di lato e dall'alto. */
  side: [number, number, number, number][];
  top: [number, number, number, number][];
}

function makeAtlas(models: TreeModel[]): Atlas {
  const rows = Math.ceil(models.length / ATLAS_COLS);
  const W = CELL_W * ATLAS_COLS;
  const H = (SIDE_H + TOP_H) * rows;
  const target = new THREE.WebGLRenderTarget(W, H, {
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
  });
  target.texture.colorSpace = THREE.SRGBColorSpace;
  target.texture.anisotropy = 4;
  const side: Atlas['side'] = [];
  const top: Atlas['top'] = [];
  models.forEach((_, i) => {
    const c = i % ATLAS_COLS;
    const r = Math.floor(i / ATLAS_COLS);
    const x0 = c * CELL_W;
    const y0 = r * (SIDE_H + TOP_H);
    side.push([x0 / W, y0 / H, (x0 + CELL_W) / W, (y0 + SIDE_H) / H]);
    top.push([x0 / W, (y0 + SIDE_H) / H, (x0 + CELL_W) / W, (y0 + SIDE_H + TOP_H) / H]);
  });
  return { target, side, top };
}

/** Disegna ogni modello di lato e dall'alto nella texture delle sagome. */
function bakeAtlas(renderer: THREE.WebGLRenderer, models: TreeModel[], atlas: Atlas): void {
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xeaf2ff, 0x667050, 1.6));
  const sun = new THREE.DirectionalLight(0xfff1dc, 1.6);
  sun.position.set(0.3, 1, 0.8);
  scene.add(sun);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  const prevTarget = renderer.getRenderTarget();
  const prevClear = renderer.getClearColor(new THREE.Color());
  const prevAlpha = renderer.getClearAlpha();
  const prevAuto = renderer.autoClear;
  const prevShadow = renderer.shadowMap.enabled;
  renderer.shadowMap.enabled = false;
  renderer.setRenderTarget(atlas.target);
  // fondo trasparente ma del colore delle chiome: niente aloni scuri ai bordi nelle mipmap
  renderer.setClearColor(0x3a4a2a, 0);
  renderer.autoClear = false;
  renderer.clear();
  const W = atlas.target.width;
  const H = atlas.target.height;
  const opaque = (m: THREE.Material) => {
    const c = (m as THREE.MeshLambertMaterial).clone();
    c.onBeforeCompile = (sh) => {
      m.onBeforeCompile.call(m, sh, renderer);
      // dopo il ritaglio la sagoma è piena: alfa 1
      sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\ndiffuseColor.a = 1.0;');
    };
    c.customProgramCacheKey = () => `bake|${m.customProgramCacheKey()}`;
    return c;
  };
  models.forEach((m, i) => {
    const bark = new THREE.Mesh(m.bark, opaque(barkMaterial(m)));
    const leaves = new THREE.Mesh(m.leaves, opaque(leafMaterial(m)));
    scene.add(bark, leaves);
    const r = m.radius * 1.04;
    // di lato
    const [su0, sv0] = atlas.side[i];
    cam.left = -r;
    cam.right = r;
    cam.bottom = 0;
    cam.top = m.height * 1.02;
    cam.position.set(0, 0, 100);
    cam.up.set(0, 1, 0);
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    // (viewport e scissor della texture, non quelli del canvas)
    atlas.target.viewport.set(su0 * W, sv0 * H, CELL_W, SIDE_H);
    atlas.target.scissor.set(su0 * W, sv0 * H, CELL_W, SIDE_H);
    atlas.target.scissorTest = true;
    renderer.setRenderTarget(atlas.target);
    renderer.render(scene, cam);
    // dall'alto
    const [tu0, tv0] = atlas.top[i];
    cam.left = -r;
    cam.right = r;
    cam.bottom = -r;
    cam.top = r;
    cam.position.set(0, 120, 0);
    cam.up.set(0, 0, -1);
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    atlas.target.viewport.set(tu0 * W, tv0 * H, CELL_W, TOP_H);
    atlas.target.scissor.set(tu0 * W, tv0 * H, CELL_W, TOP_H);
    renderer.setRenderTarget(atlas.target);
    renderer.render(scene, cam);
    scene.remove(bark, leaves);
    (bark.material as THREE.Material).dispose();
    (leaves.material as THREE.Material).dispose();
  });
  atlas.target.scissorTest = false;
  atlas.target.viewport.set(0, 0, W, H);
  atlas.target.scissor.set(0, 0, W, H);
  renderer.setRenderTarget(prevTarget);
  renderer.setClearColor(prevClear, prevAlpha);
  renderer.autoClear = prevAuto;
  renderer.shadowMap.enabled = prevShadow;
  // le mipmap vanno rigenerate dopo aver disegnato nella texture
  atlas.target.texture.needsUpdate = true;
  renderer.initRenderTarget(atlas.target);
}

/** Sagoma: due rettangoli incrociati con la vista di lato e uno orizzontale con quella dall'alto. */
function impostorGeometry(m: TreeModel, side: number[], top: number[]): THREE.BufferGeometry {
  const r = m.radius * 1.04;
  const h = m.height * 1.02;
  const pos: number[] = [];
  const uv: number[] = [];
  const [su0, sv0, su1, sv1] = side;
  for (const a of [0, Math.PI / 2]) {
    const cx = Math.cos(a) * r;
    const cz = -Math.sin(a) * r;
    pos.push(-cx, 0, -cz, cx, 0, cz, cx, h, cz, -cx, 0, -cz, cx, h, cz, -cx, h, -cz);
    uv.push(su0, sv0, su1, sv0, su1, sv1, su0, sv0, su1, sv1, su0, sv1);
  }
  // la vista dall'alto, all'altezza media della chioma
  const [tu0, tv0, tu1, tv1] = top;
  const y = h * (m.kind === 'conifer' ? 0.45 : 0.62);
  pos.push(-r, y, r, r, y, r, r, y, -r, -r, y, r, r, y, -r, -r, y, -r);
  uv.push(tu0, tv0, tu1, tv0, tu1, tv1, tu0, tv0, tu1, tv1, tu0, tv1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const nor = new Float32Array(pos.length);
  for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.computeBoundingSphere();
  return g;
}

/** Materiale delle sagome di un modello: sparisce entro uHi metri dalla camera, dove c'è l'albero vero. */
function impostorMaterial(map: THREE.Texture, uHi: { value: number }): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ map, alphaTest: 0.42, side: THREE.DoubleSide, color: 0xe8e8e8 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uHi = uHi;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uHi;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
#ifdef USE_INSTANCING
{
  vec3 ip = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  transformed *= step(uHi, distance(ip, cameraPosition));
}
#endif`,
    );
  };
  twoSidedLight(mat);
  return mat;
}

// ---------- vegetazione ----------

/** Distanza (m) entro cui gli alberi sono veri modelli 3D; oltre, sagome. */
const HI_DIST = 75;
const HI_DIST_LOW = 48;
/** Di quanto ci si può spostare prima di ricalcolare gli alberi vicini. */
const STEP = 6;
const GRID = 32;
/** Raggio dei veri modelli rispetto a HI_DIST per tipo (i cespugli sono tanti e piccoli). */
const KIND_DIST: Record<TreeSpot['kind'], number> = { broadleaf: 1, conifer: 1, fruit: 0.8, bush: 0.6 };

/** Modello di ogni albero: varianti alternate in modo riproducibile. */
function modelIndex(models: TreeModel[], s: TreeSpot): number {
  const options = models.map((m, i) => [m, i] as const).filter(([m]) => m.kind === s.kind && m.climbable === !!s.climbable);
  if (!options.length) return 0;
  const h = hash2(Math.round(s.x * 3), Math.round(s.z * 3), 71);
  // pini e abeti più in alto, pioppi vicino all'acqua e in pianura: qui basta l'alternanza
  return options[Math.floor(h * options.length)][1];
}

interface HiSet {
  bark: THREE.InstancedMesh;
  leaves: THREE.InstancedMesh;
  midBark: THREE.InstancedMesh;
  midLeaves: THREE.InstancedMesh;
  uHi: { value: number };
  kindDist: number;
}

/**
 * Vegetazione. Ogni albero ha la sua sagoma (InstancedMesh a blocchi di 250 m, usata anche per la mira);
 * attorno alla camera le sagome lasciano il posto ai modelli 3D con rami e foglie, che proiettano ombra.
 */
export class Vegetation {
  readonly group = new THREE.Group();
  /** Mesh per la mira (raycast): userData.spots = alberi delle istanze. */
  readonly pickables: THREE.InstancedMesh[] = [];
  private models: TreeModel[];
  private spots: TreeSpot[];
  private modelOf: Uint8Array;
  private tint: Float32Array;
  private grid = new Map<number, number[]>();
  private hi: HiSet[] = [];
  private last = new THREE.Vector3(Infinity, 0, 0);
  private lastRange = 0;
  private readonly hiDist: number;
  private readonly nearDist: number;
  private atlas: Atlas;
  /** Le sagome sono pronte (texture caricate e disegnate). */
  ready: Promise<void>;

  constructor(spots: TreeSpot[], half: number, renderer: THREE.WebGLRenderer, lowEnd = false) {
    this.group.name = 'vegetation';
    this.spots = spots;
    this.hiDist = lowEnd ? HI_DIST_LOW : HI_DIST;
    this.nearDist = lowEnd ? 16 : 26;
    const models = (this.models = treeModels());
    this.modelOf = new Uint8Array(spots.length);
    this.tint = new Float32Array(spots.length * 3);
    const col = new THREE.Color();
    const rand = rng(1);
    spots.forEach((s, i) => {
      this.modelOf[i] = modelIndex(models, s);
      // variazione di tinta e luminosità per albero
      col.setHSL(0.22 + (rand() - 0.5) * 0.08, 0.15 + rand() * 0.2, 0.82 + rand() * 0.16);
      this.tint.set([col.r * 1.12, col.g * 1.12, col.b * 1.12], i * 3);
      const k = Math.floor((s.z + half) / GRID) * 4096 + Math.floor((s.x + half) / GRID);
      let cell = this.grid.get(k);
      if (!cell) this.grid.set(k, (cell = []));
      cell.push(i);
    });
    this.half = half;

    this.atlas = makeAtlas(models);
    const impostorGeos = models.map((m, i) => impostorGeometry(m, this.atlas.side[i], this.atlas.top[i]));
    const impostorMats: THREE.MeshLambertMaterial[] = [];
    // modelli veri: capienza per tipo
    models.forEach((m) => {
      const uHi = { value: 0 };
      impostorMats.push(impostorMaterial(this.atlas.target.texture, uHi));
      const cap = Math.round((m.climbable ? 60 : m.kind === 'bush' ? 900 : 1100) * (lowEnd ? 0.6 : 1));
      const hiCap = Math.round(cap * 0.3);
      const bark = new THREE.InstancedMesh(m.bark, barkMaterial(m), hiCap);
      const leaves = new THREE.InstancedMesh(m.leaves, leafMaterial(m), hiCap);
      const midBark = new THREE.InstancedMesh(m.midBark, barkMaterial(m), cap);
      const midLeaves = new THREE.InstancedMesh(m.midLeaves, leafMaterial(m), cap);
      for (const im of [bark, leaves, midBark, midLeaves]) {
        im.count = 0;
        im.frustumCulled = false;
        im.castShadow = true;
        im.receiveShadow = true;
        im.name = `tree-${m.id}`;
        this.group.add(im);
      }
      this.hi.push({ bark, leaves, midBark, midLeaves, uHi, kindDist: KIND_DIST[m.kind] });
    });

    // sagome a blocchi
    const nChunks = Math.ceil((2 * half) / CHUNK);
    const buckets = new Map<number, number[]>();
    spots.forEach((s, i) => {
      const cx = Math.min(nChunks - 1, Math.floor((s.x + half) / CHUNK));
      const cz = Math.min(nChunks - 1, Math.floor((s.z + half) / CHUNK));
      const k = (cz * nChunks + cx) * 32 + this.modelOf[i];
      let b = buckets.get(k);
      if (!b) buckets.set(k, (b = []));
      b.push(i);
    });
    const m4 = new THREE.Matrix4();
    for (const [k, list] of buckets) {
      const mi = k % 32;
      const im = new THREE.InstancedMesh(impostorGeos[mi], impostorMats[mi], list.length);
      im.userData.spots = list.map((i) => spots[i]);
      list.forEach((si, j) => {
        im.setMatrixAt(j, this.matrix(si, m4));
        im.setColorAt(j, col.fromArray(this.tint, si * 3));
      });
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      im.receiveShadow = true;
      im.name = 'tree-impostors';
      this.pickables.push(im);
      this.group.add(im);
    }
    this.ready = texturesReady().then(() => bakeAtlas(renderer, models, this.atlas));
  }

  private half: number;

  private matrix(i: number, m: THREE.Matrix4): THREE.Matrix4 {
    const s = this.spots[i];
    _q.setFromAxisAngle(_up, s.rot);
    _s.set(s.scale, s.scale * s.stretch, s.scale);
    return m.compose(_v.set(s.x, s.y - 0.2, s.z), _q, _s);
  }

  /** Alberi veri attorno alla camera; range > 1 col binocolo (arrivano più lontano). */
  updateLod(cam: THREE.Vector3, range = 1): void {
    if (this.last.distanceTo(cam) < STEP && Math.abs(range - this.lastRange) < 0.05) return;
    this.last.copy(cam);
    this.lastRange = range;
    const base = Math.min(220, this.hiDist * range);
    const R = base + STEP;
    // candidati vicini, per modello, con la distanza
    const near: [number, number][][] = this.models.map(() => []);
    const half = this.half;
    const c0 = Math.floor((cam.x - R + half) / GRID);
    const c1 = Math.floor((cam.x + R + half) / GRID);
    const r0 = Math.floor((cam.z - R + half) / GRID);
    const r1 = Math.floor((cam.z + R + half) / GRID);
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const cell = this.grid.get(r * 4096 + c);
        if (!cell) continue;
        for (const i of cell) {
          const s = this.spots[i];
          const mi = this.modelOf[i];
          const d = Math.hypot(s.x - cam.x, s.y - 0.2 - cam.y, s.z - cam.z);
          if (d < base * this.hi[mi].kindDist + STEP) near[mi].push([i, d]);
        }
      }
    const m4 = new THREE.Matrix4();
    const col = new THREE.Color();
    near.forEach((list, mi) => {
      const h = this.hi[mi];
      const cap = h.midBark.instanceMatrix.count;
      let dist = base * h.kindDist;
      list.sort((a, b) => a[1] - b[1]);
      if (list.length > cap) {
        list.length = cap;
        dist = Math.max(0, list[cap - 1][1] - STEP);
      }
      h.uHi.value = dist;
      // i più vicini con tutti i rametti, gli altri alleggeriti
      const nearD = this.nearDist * h.kindDist;
      let nHi = 0;
      let nMid = 0;
      for (const [i, d] of list) {
        this.matrix(i, m4);
        col.fromArray(this.tint, i * 3);
        if (d < nearD && nHi < h.bark.instanceMatrix.count) {
          h.bark.setMatrixAt(nHi, m4);
          h.leaves.setMatrixAt(nHi, m4);
          h.leaves.setColorAt(nHi++, col);
        } else {
          h.midBark.setMatrixAt(nMid, m4);
          h.midLeaves.setMatrixAt(nMid, m4);
          h.midLeaves.setColorAt(nMid++, col);
        }
      }
      h.bark.count = h.leaves.count = nHi;
      h.midBark.count = h.midLeaves.count = nMid;
      for (const im of [h.bark, h.leaves, h.midBark, h.midLeaves]) {
        im.instanceMatrix.needsUpdate = true;
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
      }
    });
  }

  /** Forza il ricalcolo al prossimo updateLod (es. dopo un teletrasporto). */
  reset(): void {
    this.last.set(Infinity, 0, 0);
  }
}

const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _v = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/** Lato del tronco su cui stanno i pioli (radianti, nel piano x-z). */
export function stepsSide(s: TreeSpot): number {
  return s.rot * 1.7 + 0.4;
}

/** Pioli di legno inchiodati al tronco degli alberi scalabili, in un'unica mesh. */
export function makeClimbSteps(spots: TreeSpot[]): THREE.Mesh | null {
  const plank = new THREE.BoxGeometry(0.46, 0.05, 0.1);
  const parts: THREE.BufferGeometry[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (const s of spots) {
    if (!s.climbable) continue;
    const a = stepsSide(s);
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    const vs = s.scale * s.stretch;
    const top = crownBase(s) + 1;
    q.setFromAxisAngle(up, -a);
    for (let h = 0.55; h < top; h += 0.42) {
      // raggio del tronco a quella quota, come in makeClimbGeometries()
      const hh = h / vs;
      const rm =
        s.kind === 'broadleaf'
          ? hh < OAK_TRUNK
            ? 0.38 * (1 - 0.3 * (hh / OAK_TRUNK))
            : Math.max(0.12, 0.26 - (0.14 * (hh - OAK_TRUNK + 0.2)) / (9.8 - OAK_TRUNK))
          : 0.3 * (1 - 0.3 * Math.min(1, hh / 12.5));
      const r = rm * s.scale + 0.04;
      m.compose(new THREE.Vector3(s.x + dx * r, s.y - 0.2 + h, s.z + dz * r), q, new THREE.Vector3(1, 1, 1));
      // la tavoletta è lunga lungo la tangente del tronco
      parts.push(plank.clone().rotateY(Math.PI / 2).applyMatrix4(m));
    }
  }
  if (!parts.length) return null;
  const geo = mergeGeometries(parts, false)!;
  return new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0xc9a467 }));
}
