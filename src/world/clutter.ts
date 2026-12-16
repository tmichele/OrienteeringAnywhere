import * as THREE from 'three';
import type { Heightfield } from '../data/elevation';
import { Cover, type CoverGrid } from '../data/landcover';
import { hash2, rng } from './noise';

/**
 * Dettagli del suolo vicino al giocatore: ciuffi d'erba, fiori, felci, sassi, tronchi caduti.
 * Vengono generati in modo deterministico per celle di 16 m attorno al giocatore
 * (sempre uguali tornando nello stesso punto) e rigenerati quando ci si sposta.
 */
const CELL = 16;
const RADIUS = 72;

type Kind = 'grass' | 'flower' | 'fern' | 'rock' | 'log' | 'reed';

/** Densità per m² di ogni dettaglio, per tipo di suolo. */
const DENSITY: Partial<Record<Cover, Partial<Record<Kind, number>>>> = {
  [Cover.GRASS]: { grass: 0.5, flower: 0.03, rock: 0.002 },
  [Cover.OPEN]: { grass: 0.35, flower: 0.01, rock: 0.006 },
  [Cover.FARMLAND]: { grass: 0.06, rock: 0.002 },
  [Cover.ORCHARD]: { grass: 0.4, flower: 0.01 },
  [Cover.URBAN]: { grass: 0.04 },
  [Cover.SCRUB]: { grass: 0.25, fern: 0.06, rock: 0.01 },
  [Cover.FOREST]: { fern: 0.09, grass: 0.06, rock: 0.012, log: 0.0025 },
  [Cover.ROCK]: { rock: 0.18, grass: 0.04 },
  [Cover.WETLAND]: { reed: 0.5, grass: 0.2 },
};

function blades(count: number, height: number, spread: number, width: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const rand = rng(count * 31 + Math.round(height * 100));
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rand() * 0.6;
    const lean = spread * (0.5 + rand() * 0.5);
    const h = height * (0.7 + rand() * 0.5);
    const bx = Math.cos(a) * 0.05;
    const bz = Math.sin(a) * 0.05;
    const px = -Math.sin(a) * width;
    const pz = Math.cos(a) * width;
    pos.push(bx - px, 0, bz - pz, bx + px, 0, bz + pz, bx + Math.cos(a) * lean, h, bz + Math.sin(a) * lean);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  // normali verso l'alto: l'erba prende la luce come il terreno, senza facce scure
  const nor = new Float32Array(pos.length);
  for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return g;
}

function makeGeometry(kind: Kind): THREE.BufferGeometry {
  switch (kind) {
    case 'grass':
      return blades(6, 0.4, 0.2, 0.03);
    case 'reed':
      return blades(9, 1.4, 0.15, 0.03);
    case 'fern':
      return blades(8, 0.55, 0.55, 0.12);
    case 'flower': {
      const g = blades(3, 0.3, 0.05, 0.05);
      const head = new THREE.OctahedronGeometry(0.06).translate(0, 0.3, 0);
      head.deleteAttribute('uv');
      const merged = new THREE.BufferGeometry();
      const a = g.attributes.position.array as Float32Array;
      const b = head.attributes.position.array as Float32Array; // già non indicizzata
      merged.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b], 3));
      merged.computeVertexNormals();
      return merged;
    }
    case 'rock':
      return new THREE.DodecahedronGeometry(0.5, 0).scale(1, 0.55, 0.8).translate(0, 0.1, 0);
    case 'log':
      return new THREE.CylinderGeometry(0.22, 0.26, 4, 7).rotateZ(Math.PI / 2).translate(0, 0.18, 0);
  }
}

const COLORS: Record<Kind, number[]> = {
  grass: [0x79a846, 0x86b04e, 0x93b857, 0x9aaa55],
  reed: [0x7d8f4a, 0x8f9a55, 0x6e8442],
  fern: [0x3f6b2a, 0x4b7a30, 0x557f2e],
  flower: [0xf2f0e6, 0xf0cf3c, 0xb98ad0, 0xe86a5a],
  rock: [0x8e8a84, 0x9c968e, 0x7d7a76],
  log: [0x5a4632, 0x6a5440, 0x4d3b2a],
};

const CAPACITY: Record<Kind, number> = { grass: 30000, reed: 6000, fern: 8000, flower: 3000, rock: 2500, log: 200 };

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
    for (const kind of Object.keys(CAPACITY) as Kind[]) {
      const side = kind === 'rock' || kind === 'log' ? THREE.FrontSide : THREE.DoubleSide;
      const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side, flatShading: kind === 'rock' });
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
        const samples = Math.round(CELL * CELL * 0.9 * this.density);
        for (let i = 0; i < samples; i++) {
          const x = ox + rand() * CELL;
          const z = oz + rand() * CELL;
          const r1 = rand();
          const r2 = rand();
          const r3 = rand();
          const d = Math.hypot(x - px, z - pz);
          if (d > RADIUS) continue;
          const table = DENSITY[this.grid.at(x, z)];
          if (!table) continue;
          // sceglie il tipo in base alle densità (somma ≤ 0.9 per campione)
          let acc = 0;
          let kind: Kind | null = null;
          for (const [k, dens] of Object.entries(table) as [Kind, number][]) {
            acc += dens / 0.9;
            if (r1 < acc) {
              kind = k;
              break;
            }
          }
          if (!kind) continue;
          const im = this.meshes.get(kind)!;
          const n = counts.get(kind)!;
          if (n >= im.instanceMatrix.count) continue;
          // si rimpiccioliscono verso il bordo: niente comparse improvvise
          const fade = Math.min(1, (RADIUS - d) / 15);
          const size = (kind === 'rock' ? 0.4 + r2 * 1.4 : kind === 'log' ? 0.8 + r2 * 0.5 : 0.7 + r2 * 0.6) * fade;
          e.set(kind === 'rock' ? r3 * 0.5 : 0, r3 * Math.PI * 2, 0);
          q.setFromEuler(e);
          s.set(size, kind === 'log' ? size : size * (0.8 + r3 * 0.4), size);
          m.compose(v.set(x, this.hf.heightAt(x, z) - (kind === 'rock' ? 0.15 * size : 0.02), z), q, s);
          im.setMatrixAt(n, m);
          const pal = COLORS[kind];
          col.setHex(pal[Math.floor(r2 * 997) % pal.length]);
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
