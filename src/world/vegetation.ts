import * as THREE from 'three';
import type { Heightfield } from '../data/elevation';
import { Cover, type CoverGrid } from '../data/landcover';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng } from './noise';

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
      const p = density(cover) * step * step * thin;
      if (p <= 0 || rand() >= p) continue;
      const y = hf.heightAt(x, z);
      let kind: TreeSpot['kind'];
      if (cover === Cover.SCRUB) kind = rand() < 0.75 ? 'bush' : 'broadleaf';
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

/** Unisce più geometrie colorate (tronco marrone, chioma verde) in una sola, con colori per vertice. */
function colored(parts: [THREE.BufferGeometry, number][]): THREE.BufferGeometry {
  const c = new THREE.Color();
  const geos = parts.map(([g, hex]) => {
    const ng = g.index ? g.toNonIndexed() : g;
    ng.deleteAttribute('uv');
    c.setHex(hex);
    const cols = new Float32Array(ng.attributes.position.count * 3);
    for (let i = 0; i < cols.length; i += 3) c.toArray(cols, i);
    ng.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    return ng;
  });
  const merged = mergeGeometries(geos, false)!;
  merged.computeVertexNormals();
  return merged;
}

const BROWN = 0x5a4632;
const BARK = 0x857059;
/** Altezza del tronco (prima dei rami) dell'albero scalabile a foglie larghe. */
const OAK_TRUNK = 3.0;
const trunk = (h: number, r: number, seg: number) => new THREE.CylinderGeometry(r * 0.7, r, h, seg, 1, true).translate(0, h / 2, 0);

/** Geometrie per ogni tipo di albero: versione dettagliata (vicino) e semplificata (lontano). */
function makeGeometries(): Record<TreeSpot['kind'], { hi: THREE.BufferGeometry; lo: THREE.BufferGeometry }> {
  return {
    broadleaf: {
      hi: colored([
        [trunk(7, 0.28, 6), BROWN],
        [new THREE.IcosahedronGeometry(3.4, 1).scale(1, 1.2, 1).translate(0, 9.5, 0), 0x3f6b2a],
        [new THREE.IcosahedronGeometry(2.2, 0).translate(1.6, 7.6, 0.8), 0x46742e],
      ]),
      lo: colored([
        [trunk(7, 0.28, 3), BROWN],
        [new THREE.IcosahedronGeometry(3.6, 0).scale(1, 1.2, 1).translate(0, 9.5, 0), 0x3f6b2a],
      ]),
    },
    conifer: {
      hi: colored([
        [trunk(4, 0.24, 6), BROWN],
        [new THREE.ConeGeometry(2.8, 7, 8).translate(0, 6.5, 0), 0x24452a],
        [new THREE.ConeGeometry(2.2, 6, 8).translate(0, 9.5, 0), 0x27492c],
        [new THREE.ConeGeometry(1.4, 4.5, 8).translate(0, 12.5, 0), 0x2b4e2f],
      ]),
      lo: colored([
        [trunk(4, 0.24, 3), BROWN],
        [new THREE.ConeGeometry(2.6, 12, 5, 1, true).translate(0, 9, 0), 0x24452a],
      ]),
    },
    bush: {
      hi: colored([[new THREE.IcosahedronGeometry(1.3, 1).scale(1.2, 0.8, 1.2).translate(0, 0.8, 0), 0x4d6b2c]]),
      lo: colored([[new THREE.IcosahedronGeometry(1.3, 0).scale(1.2, 0.8, 1.2).translate(0, 0.8, 0), 0x4d6b2c]]),
    },
    fruit: {
      hi: colored([
        [trunk(1.6, 0.15, 5), BROWN],
        [new THREE.IcosahedronGeometry(1.8, 1).translate(0, 2.8, 0), 0x5b7d30],
      ]),
      lo: colored([
        [trunk(1.6, 0.15, 3), BROWN],
        [new THREE.IcosahedronGeometry(1.8, 0).translate(0, 2.8, 0), 0x5b7d30],
      ]),
    },
  };
}

type V3 = [number, number, number];

/** Ramo: cilindro aperto da a a b, che si assottiglia da r0 a r1. */
function limb(a: V3, b: V3, r0: number, r1: number, seg: number): THREE.BufferGeometry {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const dir = vb.clone().sub(va);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1, true);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  const mid = va.add(vb).multiplyScalar(0.5);
  return g.translate(mid.x, mid.y, mid.z);
}

/**
 * Alberi scalabili, ben riconoscibili: una grande latifoglia ramificata (tronco grosso, cinque rami
 * aperti ciascuno con la sua chioma) e una vecchia conifera dal tronco nudo con palchi di rami secchi.
 * Cime alla stessa quota di treeTop().
 */
function makeClimbGeometries(): { broadleaf: { hi: THREE.BufferGeometry; lo: THREE.BufferGeometry }; conifer: { hi: THREE.BufferGeometry; lo: THREE.BufferGeometry } } {
  const oak = (detail: 0 | 1, seg: number) => {
    // corteccia più chiara degli altri alberi: si notano anche nel bosco fitto
    const parts: [THREE.BufferGeometry, number][] = [[trunk(OAK_TRUNK, 0.38, seg + 1), BARK]];
    parts.push([limb([0, OAK_TRUNK - 0.2, 0], [0.2, 9.6, -0.1], 0.26, 0.12, seg), BARK]);
    const greens = [0x3d6a2a, 0x47762f, 0x416f2b];
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + 0.3;
      // rami bassi e aperti, quasi all'altezza degli occhi
      const h0 = 2.2 + (k % 2) * 0.55;
      const elbow: V3 = [Math.cos(a) * 1.9, h0 + 1.3, Math.sin(a) * 1.9];
      const end: V3 = [Math.cos(a) * 3.5, 6.3 + (k % 3) * 0.5, Math.sin(a) * 3.5];
      parts.push([limb([Math.cos(a) * 0.2, h0, Math.sin(a) * 0.2], elbow, 0.24, 0.16, seg), BARK]);
      parts.push([limb(elbow, end, 0.16, 0.08, seg), BARK]);
      // rametti secondari
      for (const side of [-1, 1]) {
        const b = a + side * 0.9;
        parts.push([limb(elbow, [elbow[0] + Math.cos(b) * 1.5, elbow[1] + 1.6, elbow[2] + Math.sin(b) * 1.5], 0.08, 0.035, Math.max(3, seg - 2)), BARK]);
      }
      const r = 1.9 + (k % 2) * 0.35;
      parts.push([new THREE.IcosahedronGeometry(r, detail).translate(end[0], end[1] + 1.1, end[2]), greens[k % 3]]);
    }
    parts.push([new THREE.IcosahedronGeometry(2.6, detail).scale(1, 0.95, 1).translate(0.2, 11.1, -0.1), 0x447330]);
    return colored(parts);
  };
  const spruce = (seg: number, stubs: boolean) => {
    const parts: [THREE.BufferGeometry, number][] = [[trunk(12.5, 0.3, seg + 1), BROWN]];
    if (stubs)
      for (let l = 0; l < 5; l++) {
        const h = 1.9 + l * 0.85;
        const len = 1.7 - l * 0.12;
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2 + l * 0.7;
          const r = 0.27 * (1 - 0.3 * (h / 12.5));
          parts.push([limb([Math.cos(a) * r, h, Math.sin(a) * r], [Math.cos(a) * len, h - 0.35, Math.sin(a) * len], 0.06, 0.025, 4), 0x6b5843]);
        }
      }
    parts.push([new THREE.ConeGeometry(2.9, 5.5, 9).translate(0, 8.0, 0), 0x24452a]);
    parts.push([new THREE.ConeGeometry(2.2, 4.6, 9).translate(0, 10.6, 0), 0x27492c]);
    parts.push([new THREE.ConeGeometry(1.4, 4.3, 9).translate(0, 12.6, 0), 0x2b4e2f]);
    return colored(parts);
  };
  return {
    broadleaf: { hi: oak(1, 6), lo: oak(0, 3) },
    conifer: { hi: spruce(6, true), lo: spruce(3, false) },
  };
}

/** Distanza (m) dal centro del blocco entro cui si usano gli alberi dettagliati. */
const HI_DIST = 330;

interface Chunk {
  center: THREE.Vector3;
  hi: THREE.Group;
  lo: THREE.Group;
}

/**
 * Vegetazione: InstancedMesh raggruppate a blocchi. I blocchi vicini usano alberi dettagliati,
 * quelli lontani una versione semplificata: così il bosco resta visibile anche da lontano.
 */
export class Vegetation {
  readonly group = new THREE.Group();
  private chunks: Chunk[] = [];
  /** Mesh semplificate da usare per la mira (raycast): userData.spots = alberi delle istanze. */
  readonly pickables: THREE.InstancedMesh[] = [];

  constructor(spots: TreeSpot[], half: number) {
    this.group.name = 'vegetation';
    const geos = makeGeometries();
    const climbGeos = makeClimbGeometries();
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    const nChunks = Math.ceil((2 * half) / CHUNK);
    const buckets = new Map<number, TreeSpot[]>();
    for (const s of spots) {
      const cx = Math.min(nChunks - 1, Math.floor((s.x + half) / CHUNK));
      const cz = Math.min(nChunks - 1, Math.floor((s.z + half) / CHUNK));
      const k = cz * nChunks + cx;
      let b = buckets.get(k);
      if (!b) buckets.set(k, (b = []));
      b.push(s);
    }
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const v = new THREE.Vector3();
    const sc = new THREE.Vector3();
    const col = new THREE.Color();
    const up = new THREE.Vector3(0, 1, 0);
    let seed = 1;
    for (const [k, list] of buckets) {
      const hi = new THREE.Group();
      const lo = new THREE.Group();
      const cx = (k % nChunks) * CHUNK - half + CHUNK / 2;
      const cz = Math.floor(k / nChunks) * CHUNK - half + CHUNK / 2;
      const variants = [
        ...(['broadleaf', 'conifer', 'bush', 'fruit'] as const).map((kind) => ({
          geo: geos[kind],
          items: list.filter((s) => s.kind === kind && !s.climbable),
        })),
        ...(['broadleaf', 'conifer'] as const).map((kind) => ({
          geo: climbGeos[kind],
          items: list.filter((s) => s.kind === kind && s.climbable),
        })),
      ];
      for (const { geo, items } of variants) {
        if (!items.length) continue;
        const ims = [new THREE.InstancedMesh(geo.hi, mat, items.length), new THREE.InstancedMesh(geo.lo, mat, items.length)];
        ims[1].userData.spots = items;
        this.pickables.push(ims[1]);
        const rand = rng(seed++);
        items.forEach((s, i) => {
          q.setFromAxisAngle(up, s.rot);
          sc.set(s.scale, s.scale * s.stretch, s.scale);
          m.compose(v.set(s.x, s.y - 0.2, s.z), q, sc);
          // variazione di tinta e luminosità per albero
          col.setHSL(0.22 + (rand() - 0.5) * 0.1, rand() * 0.25, 0.78 + rand() * 0.2);
          for (const im of ims) {
            im.setMatrixAt(i, m);
            im.setColorAt(i, col);
          }
        });
        for (const im of ims) {
          im.instanceMatrix.needsUpdate = true;
          if (im.instanceColor) im.instanceColor.needsUpdate = true;
          im.computeBoundingSphere();
        }
        hi.add(ims[0]);
        lo.add(ims[1]);
      }
      const y = list.reduce((a, s) => a + s.y, 0) / list.length;
      this.group.add(hi, lo);
      this.chunks.push({ center: new THREE.Vector3(cx, y, cz), hi, lo });
    }
  }

  /** Sceglie per ogni blocco la versione dettagliata o semplificata in base alla distanza dalla camera. */
  updateLod(cam: THREE.Vector3, range = 1): void {
    for (const c of this.chunks) {
      const near = c.center.distanceTo(cam) < HI_DIST * range;
      c.hi.visible = near;
      c.lo.visible = !near;
    }
  }
}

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
