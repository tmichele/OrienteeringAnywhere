import * as THREE from 'three';
import type { Heightfield } from '../data/elevation';
import { Cover, type CoverGrid } from '../data/landcover';
import { rng } from './noise';

const MAX_TREES = 45_000;
const CHUNK = 200; // lato dei blocchi (m) usati per nascondere la vegetazione lontana

export interface TreeSpot {
  x: number;
  z: number;
  y: number;
  kind: 'broadleaf' | 'conifer' | 'bush' | 'fruit';
  scale: number;
}

/** Raggio del tronco (m) usato per le collisioni; i cespugli si attraversano. Coerente con makeParts(). */
export function trunkRadius(s: TreeSpot): number {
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
      out.push({ x, z, y, kind, scale: 0.75 + rand() * 0.6 });
      if (out.length >= MAX_TREES) return out;
    }
  }
  return out;
}

interface Part {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  base: THREE.Color;
}

function makeParts(): Record<TreeSpot['kind'], Part[]> {
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const leafMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  const trunk = (h: number, r: number) => new THREE.CylinderGeometry(r * 0.7, r, h, 5).translate(0, h / 2, 0);
  const brown = new THREE.Color(0x5a4632);
  return {
    broadleaf: [
      { geo: trunk(7, 0.28), mat: trunkMat, base: brown },
      {
        geo: new THREE.IcosahedronGeometry(3.4, 1).scale(1, 1.2, 1).translate(0, 9.5, 0),
        mat: leafMat,
       
        base: new THREE.Color(0x3f6b2a),
      },
    ],
    conifer: [
      { geo: trunk(4, 0.24), mat: trunkMat, base: brown },
      {
        geo: new THREE.ConeGeometry(2.6, 12, 7).translate(0, 9, 0),
        mat: leafMat,
       
        base: new THREE.Color(0x24452a),
      },
    ],
    bush: [
      {
        geo: new THREE.IcosahedronGeometry(1.3, 0).scale(1.2, 0.8, 1.2).translate(0, 0.8, 0),
        mat: leafMat,
       
        base: new THREE.Color(0x4d6b2c),
      },
    ],
    fruit: [
      { geo: trunk(1.6, 0.15), mat: trunkMat, base: brown },
      {
        geo: new THREE.IcosahedronGeometry(1.8, 0).translate(0, 2.8, 0),
        mat: leafMat,
       
        base: new THREE.Color(0x5b7d30),
      },
    ],
  };
}

/** Vegetazione: InstancedMesh raggruppate a blocchi, così quelli lontani (oltre la nebbia) si possono nascondere. */
export class Vegetation {
  readonly group = new THREE.Group();
  private chunks: { center: THREE.Vector3; group: THREE.Group }[] = [];

  constructor(spots: TreeSpot[], half: number) {
    this.group.name = 'vegetation';
    const parts = makeParts();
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
      const g = new THREE.Group();
      const cx = (k % nChunks) * CHUNK - half + CHUNK / 2;
      const cz = Math.floor(k / nChunks) * CHUNK - half + CHUNK / 2;
      let sumY = 0;
      for (const kind of ['broadleaf', 'conifer', 'bush', 'fruit'] as const) {
        const items = list.filter((s) => s.kind === kind);
        if (!items.length) continue;
        for (const part of parts[kind]) {
          const im = new THREE.InstancedMesh(part.geo, part.mat, items.length);
          const rand = rng(seed++);
          items.forEach((s, i) => {
            q.setFromAxisAngle(up, rand() * Math.PI * 2);
            sc.set(s.scale, s.scale * (0.85 + rand() * 0.35), s.scale);
            m.compose(v.set(s.x, s.y - 0.2, s.z), q, sc);
            im.setMatrixAt(i, m);
            const hsl = { h: 0, s: 0, l: 0 };
            part.base.getHSL(hsl);
            col.setHSL(hsl.h + (rand() - 0.5) * 0.05, hsl.s * (0.8 + rand() * 0.4), hsl.l * (0.8 + rand() * 0.4));
            im.setColorAt(i, col);
          });
          im.instanceMatrix.needsUpdate = true;
          if (im.instanceColor) im.instanceColor.needsUpdate = true;
          im.computeBoundingSphere();
          g.add(im);
        }
        sumY += items.reduce((a, s) => a + s.y, 0);
      }
      this.group.add(g);
      this.chunks.push({ center: new THREE.Vector3(cx, sumY / list.length, cz), group: g });
    }
  }

  /** Mostra solo i blocchi entro la distanza indicata dalla camera. */
  updateVisibility(cam: THREE.Vector3, maxDist: number): void {
    const lim = maxDist + CHUNK * 0.75;
    for (const c of this.chunks) {
      const dx = c.center.x - cam.x;
      const dz = c.center.z - cam.z;
      c.group.visible = dx * dx + dz * dz < lim * lim;
    }
  }
}
