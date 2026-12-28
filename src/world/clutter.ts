import * as THREE from 'three';
import type { Heightfield } from '../data/elevation';
import { Cover, type CoverGrid } from '../data/landcover';
import { hash2, rng } from './noise';
import { fernTexture, flowerTexture, grassClumpTexture, groundDetailTexture, reedTexture } from './textures';
import { groundColor } from './terrain';
import { lotAt } from './crops';
import { vegClass } from './undergrowth';
import { barkMaterial, treeModels } from './treeModels';

/**
 * Dettagli del suolo vicino al giocatore: ciuffi d'erba, fiori, felci, sassi, tronchi caduti.
 * Vengono generati in modo deterministico per celle di 16 m attorno al giocatore
 * (sempre uguali tornando nello stesso punto) e rigenerati quando ci si sposta.
 */
const CELL = 16;
const RADIUS = 72;
/** Campioni per m²: le densità di ogni suolo sommano al massimo a questo. */
const SAMPLES = 3.2;
/** L'erba fitta solo vicino (oltre si vede la grana del terreno), sassi e tronchi più lontano. */
const KIND_RADIUS: Record<Kind, number> = { grass: 40, flower: 40, fern: 58, reed: 50, rock: 72, log: 72 };

type Kind = 'grass' | 'flower' | 'fern' | 'rock' | 'log' | 'reed';

/** Densità per m² di ogni dettaglio, per tipo di suolo. */
const DENSITY: Partial<Record<Cover, Partial<Record<Kind, number>>>> = {
  [Cover.GRASS]: { grass: 2.4, flower: 0.05, rock: 0.002 },
  [Cover.OPEN]: { grass: 1.8, flower: 0.015, rock: 0.006 },
  [Cover.FARMLAND]: { grass: 0.05, rock: 0.002 },
  [Cover.ORCHARD]: { grass: 2.0, flower: 0.015 },
  [Cover.URBAN]: { grass: 0.35 },
  [Cover.SCRUB]: { grass: 1.2, fern: 0.15, rock: 0.01 },
  [Cover.FOREST]: { fern: 0.12, grass: 0.18, rock: 0.012, log: 0.0025 },
  [Cover.ROCK]: { rock: 0.18, grass: 0.1 },
  [Cover.WETLAND]: { reed: 0.7, grass: 0.6 },
};
/** Sottobosco via via più fitto (corsa lenta, camminata, impenetrabile): felci, cespugli bassi, rami. */
const DENSE: Partial<Record<Cover, Partial<Record<Kind, number>>[]>> = {
  [Cover.FOREST]: [
    {},
    { fern: 0.45, grass: 0.3, rock: 0.012, log: 0.004 },
    { fern: 0.9, grass: 0.45, rock: 0.012, log: 0.006 },
    {},
  ],
  [Cover.SCRUB]: [
    {},
    { grass: 1.4, fern: 0.08, rock: 0.01 },
    { grass: 1.2, fern: 0.35, rock: 0.01 },
    { grass: 1.0, fern: 0.9, log: 0.004 },
  ],
};
/** Capezzagne erbose tra i campi. */
const FIELD_EDGE: Partial<Record<Kind, number>> = { grass: 1.6, flower: 0.03 };

/** Quadrati incrociati (piante su texture), con normali verso l'alto e uv. */
function cards(planes: number, w: number, h: number): THREE.BufferGeometry {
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

/** Sasso irregolare: icosaedro deformato col rumore, schiacciato. */
function rockGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(0.5, 2);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = 0.75 + 0.35 * hash2(Math.round(v.x * 9), Math.round(v.y * 9) + Math.round(v.z * 9) * 31, 5);
    v.multiplyScalar(n);
    pos.setXYZ(i, v.x, v.y * 0.55, v.z * 0.85);
  }
  g.computeVertexNormals();
  return g.translate(0, 0.1, 0);
}

function makeGeometry(kind: Kind): THREE.BufferGeometry {
  switch (kind) {
    case 'grass':
      return cards(3, 0.6, 0.38);
    case 'reed':
      return cards(2, 0.9, 1.6);
    case 'fern':
      return cards(2, 1.2, 0.75);
    case 'flower':
      // macchia di fiori misti (bianchi, gialli, lilla)
      return cards(2, 1.0, 0.26);
    case 'rock':
      return rockGeometry();
    case 'log':
      return new THREE.CylinderGeometry(0.22, 0.26, 4, 7).rotateZ(Math.PI / 2).translate(0, 0.18, 0);
  }
}

const COLORS: Record<Kind, number[]> = {
  grass: [0xffffff],
  reed: [0xc8d0b0, 0xd8dcb8, 0xb8c4a0],
  fern: [0x88a870, 0x94b078, 0x7c9c64],
  flower: [0xffffff],
  rock: [0xb4aea6, 0xc2bcb2, 0xa29e98],
  log: [0xd8ccc0, 0xc8b8a8, 0xb8a898],
};

const CAPACITY: Record<Kind, number> = { grass: 16000, reed: 6000, fern: 6000, flower: 3000, rock: 2500, log: 200 };

export class Clutter {
  readonly group = new THREE.Group();
  private meshes = new Map<Kind, THREE.InstancedMesh>();
  private lastCell = '';
  private readonly density: number;

  constructor(
    private hf: Heightfield,
    private grid: CoverGrid,
    lowEnd: boolean,
  ) {
    this.group.name = 'clutter';
    this.density = lowEnd ? 0.5 : 1;
    const maps: Partial<Record<Kind, THREE.Texture>> = { grass: grassClumpTexture(), fern: fernTexture(), reed: reedTexture(), flower: flowerTexture() };
    for (const kind of Object.keys(CAPACITY) as Kind[]) {
      const side = kind === 'rock' || kind === 'log' ? THREE.FrontSide : THREE.DoubleSide;
      const map = maps[kind];
      const mat =
        kind === 'log'
          ? barkMaterial(treeModels()[0])
          : new THREE.MeshLambertMaterial({ color: 0xffffff, side, map: map ?? (kind === 'rock' ? groundDetailTexture(2) : null), alphaTest: map ? 0.45 : 0 });
      if (side === THREE.DoubleSide) {
        // fili d'erba e foglie: stessa luce su entrambe le facce (niente retro scuro)
        mat.onBeforeCompile = (sh) => {
          sh.fragmentShader = sh.fragmentShader.replace(
            '#include <normal_fragment_begin>',
            THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'),
          );
        };
      }
      const im = new THREE.InstancedMesh(makeGeometry(kind), mat, Math.round(CAPACITY[kind] * this.density));
      im.count = 0;
      im.frustumCulled = false;
      this.meshes.set(kind, im);
      this.group.add(im);
    }
  }

  /** Rigenera i dettagli se il giocatore è entrato in una nuova cella. */
  update(px: number, pz: number): void {
    const cx = Math.floor(px / CELL);
    const cz = Math.floor(pz / CELL);
    const key = `${cx},${cz}`;
    if (key === this.lastCell) return;
    this.lastCell = key;

    const counts = new Map<Kind, number>();
    for (const k of this.meshes.keys()) counts.set(k, 0);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const v = new THREE.Vector3();
    const s = new THREE.Vector3();
    const col = new THREE.Color();
    const span = Math.ceil(RADIUS / CELL);
    for (let dz = -span; dz <= span; dz++) {
      for (let dx = -span; dx <= span; dx++) {
        const gx = cx + dx;
        const gz = cz + dz;
        const ox = gx * CELL;
        const oz = gz * CELL;
        const dist = Math.hypot(ox + CELL / 2 - px, oz + CELL / 2 - pz);
        if (dist > RADIUS + CELL) continue;
        const rand = rng(Math.floor(hash2(gx, gz, 77) * 1e9));
        // campioni casuali nella cella: per ciascuno si decide cosa nasce lì
        const samples = Math.round(CELL * CELL * SAMPLES * this.density);
        for (let i = 0; i < samples; i++) {
          const x = ox + rand() * CELL;
          const z = oz + rand() * CELL;
          const r1 = rand();
          const r2 = rand();
          const r3 = rand();
          const d = Math.hypot(x - px, z - pz);
          if (d > RADIUS) continue;
          const cover = this.grid.at(x, z);
          let table = DENSITY[cover];
          if (cover === Cover.FARMLAND && lotAt(this.grid, x, z).edge) table = FIELD_EDGE;
          const vc = vegClass(cover, x, z);
          if (vc) table = DENSE[cover]?.[vc] ?? table;
          if (!table) continue;
          // sceglie il tipo in base alle densità (somma ≤ SAMPLES per m²)
          let acc = 0;
          let kind: Kind | null = null;
          for (const [k, dens] of Object.entries(table) as [Kind, number][]) {
            acc += dens / SAMPLES;
            if (r1 < acc) {
              kind = k;
              break;
            }
          }
          if (!kind) continue;
          const kr = KIND_RADIUS[kind];
          if (d > kr) continue;
          const im = this.meshes.get(kind)!;
          const n = counts.get(kind)!;
          if (n >= im.instanceMatrix.count) continue;
          // si rimpiccioliscono verso il bordo: niente comparse improvvise
          const fade = Math.min(1, (kr - d) / 12);
          const size = (kind === 'rock' ? 0.4 + r2 * 1.4 : kind === 'log' ? 0.8 + r2 * 0.5 : 0.7 + r2 * 0.6) * fade;
          e.set(kind === 'rock' ? r3 * 0.5 : 0, r3 * Math.PI * 2, 0);
          q.setFromEuler(e);
          s.set(size, kind === 'log' ? size : size * (0.8 + r3 * 0.4), size);
          m.compose(v.set(x, this.hf.heightAt(x, z) - (kind === 'rock' ? 0.15 * size : 0.02), z), q, s);
          im.setMatrixAt(n, m);
          if (kind === 'grass') {
            // l'erba prende il colore del suolo su cui cresce (un po' più chiaro in punta, dalla texture)
            const cell = this.grid.cell;
            const gc = Math.floor((x + this.grid.half) / cell);
            const gr = Math.floor((z + this.grid.half) / cell);
            const [cr, cg, cb] = groundColor(cover, gc * cell, gr * cell, gc, gr);
            const lum = (cr + cg + cb) / 3;
            const k = (v: number) => Math.min(1, (v * 0.75 + lum * 0.25) / 185);
            col.setRGB(k(cr), k(cg), k(cb), THREE.SRGBColorSpace);
          } else {
            const pal = COLORS[kind];
            col.setHex(pal[Math.floor(r2 * 997) % pal.length]);
          }
          im.setColorAt(n, col);
          counts.set(kind, n + 1);
        }
      }
    }
    for (const [k, im] of this.meshes) {
      im.count = counts.get(k)!;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
  }

  reset(): void {
    this.lastCell = '';
  }
}
