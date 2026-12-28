/**
 * Tipi di suolo. L'ordine numerico non conta: la priorità di disegno è in COVER_INFO.
 */
export const Cover = {
  OPEN: 0, // terreno aperto generico (default dove OSM non dice nulla)
  FARMLAND: 1,
  GRASS: 2,
  ORCHARD: 3,
  URBAN: 4,
  SCRUB: 5,
  FOREST: 6,
  ROCK: 7,
  SNOW: 8,
  WETLAND: 9,
  WATER: 10,
  STREAM: 11,
  ROAD: 12,
  TRACK: 13,
  PATH: 14,
  CLIFF: 15,
  BUILDING: 16,
} as const;
export type Cover = (typeof Cover)[keyof typeof Cover];

export interface CoverInfo {
  name: string;
  /** Moltiplicatore della velocità del giocatore. 0 = invalicabile. */
  speed: number;
  /** Colore base del terreno (RGB 0-255). */
  color: [number, number, number];
  /**
   * Priorità di disegno: valori più alti coprono quelli più bassi.
   * Strade e sentieri stanno sotto l'acqua: un corso d'acqua li interrompe, salvo ponti e guadi
   * (che ricevono BRIDGE_PRIORITY e vengono disegnati sopra a tutto).
   */
  priority: number;
}

export const COVER_INFO: Record<Cover, CoverInfo> = {
  [Cover.OPEN]: { name: 'terreno aperto', speed: 0.85, color: [132, 150, 82], priority: 0 },
  [Cover.FARMLAND]: { name: 'campi', speed: 0.8, color: [160, 162, 94], priority: 1 },
  [Cover.GRASS]: { name: 'prato', speed: 0.95, color: [118, 160, 72], priority: 2 },
  [Cover.ORCHARD]: { name: 'frutteto / vigneto', speed: 0.8, color: [120, 140, 70], priority: 3 },
  [Cover.URBAN]: { name: 'abitato', speed: 1.0, color: [150, 146, 138], priority: 4 },
  [Cover.SCRUB]: { name: 'boscaglia', speed: 0.45, color: [96, 118, 62], priority: 5 },
  [Cover.FOREST]: { name: 'bosco', speed: 0.65, color: [74, 86, 46], priority: 6 },
  [Cover.ROCK]: { name: 'roccia', speed: 0.6, color: [150, 144, 134], priority: 7 },
  [Cover.SNOW]: { name: 'neve / ghiaccio', speed: 0.5, color: [236, 240, 245], priority: 8 },
  [Cover.WETLAND]: { name: 'palude', speed: 0.4, color: [92, 120, 84], priority: 9 },
  [Cover.ROAD]: { name: 'strada', speed: 1.1, color: [92, 92, 94], priority: 10 },
  [Cover.TRACK]: { name: 'carrareccia', speed: 1.05, color: [158, 136, 100], priority: 11 },
  [Cover.PATH]: { name: 'sentiero', speed: 1.0, color: [146, 124, 92], priority: 12 },
  [Cover.WATER]: { name: 'acqua', speed: 0, color: [58, 100, 128], priority: 13 },
  [Cover.STREAM]: { name: 'corso d’acqua', speed: 0, color: [70, 116, 140], priority: 14 },
  [Cover.CLIFF]: { name: 'parete rocciosa', speed: 0, color: [110, 104, 98], priority: 15 },
  [Cover.BUILDING]: { name: 'edificio', speed: 0, color: [120, 110, 104], priority: 16 },
};

/** Priorità di ponti e guadi: sopra acqua, pareti ed edifici. */
export const BRIDGE_PRIORITY = 100;

export function isWater(c: Cover): boolean {
  return c === Cover.WATER || c === Cover.STREAM;
}

export type Tags = Record<string, string>;

/** Classifica un'area chiusa (way o multipoligono) dai suoi tag OSM. */
export function classifyArea(t: Tags): Cover | null {
  if (t.building && t.building !== 'no') return Cover.BUILDING;
  const n = t.natural;
  const l = t.landuse;
  const le = t.leisure;
  if (
    n === 'water' ||
    t.water ||
    t.waterway === 'riverbank' ||
    t.waterway === 'dock' ||
    l === 'reservoir' ||
    l === 'basin' ||
    le === 'swimming_pool'
  )
    return Cover.WATER;
  if (n === 'glacier') return Cover.SNOW;
  if (n === 'wetland') return Cover.WETLAND;
  if (n === 'wood' || l === 'forest') return Cover.FOREST;
  if (n === 'scrub' || n === 'heath' || l === 'scrub') return Cover.SCRUB;
  if (n === 'bare_rock' || n === 'scree' || n === 'shingle' || n === 'sand' || n === 'beach' || l === 'quarry')
    return Cover.ROCK;
  if (l === 'orchard' || l === 'vineyard' || l === 'plant_nursery') return Cover.ORCHARD;
  if (
    n === 'grassland' ||
    n === 'fell' ||
    l === 'meadow' ||
    l === 'grass' ||
    l === 'village_green' ||
    l === 'recreation_ground' ||
    l === 'cemetery' ||
    le === 'park' ||
    le === 'garden' ||
    le === 'golf_course' ||
    le === 'pitch' ||
    le === 'nature_reserve'
  )
    return Cover.GRASS;
  if (l === 'farmland' || l === 'allotments' || l === 'greenhouse_horticulture') return Cover.FARMLAND;
  if (
    l === 'residential' ||
    l === 'commercial' ||
    l === 'industrial' ||
    l === 'retail' ||
    l === 'construction' ||
    l === 'railway' ||
    l === 'military' ||
    l === 'garages' ||
    l === 'farmyard' ||
    l === 'brownfield' ||
    le === 'sports_centre' ||
    le === 'stadium'
  )
    return Cover.URBAN;
  return null;
}

/** Classifica una linea (strada, corso d'acqua, parete) e ne stima la larghezza in metri. */
export function classifyLine(t: Tags): { cover: Cover; width: number; bridge?: boolean; ford?: boolean; paving?: Paving } | null {
  if (t.tunnel && t.tunnel !== 'no') return null;
  const base = classifyLineBase(t);
  const paving = base && t.highway ? pavingOf(t) : undefined;
  const r = base && paving ? { ...base, paving } : base;
  if (r && t.highway && t.bridge && t.bridge !== 'no') return { ...r, bridge: true };
  if (r && t.highway && (t.ford === 'yes' || t.ford === 'stepping_stones')) return { ...r, bridge: true, ford: true };
  return r;
}

function classifyLineBase(t: Tags): { cover: Cover; width: number } | null {
  const w = parseFloat(t.width ?? '');
  const ww = t.waterway;
  if (ww) {
    if (ww === 'river') return { cover: Cover.WATER, width: isFinite(w) ? w : 12 };
    if (ww === 'canal') return { cover: Cover.WATER, width: isFinite(w) ? w : 8 };
    if (ww === 'stream') return { cover: Cover.STREAM, width: 2.5 };
    if (ww === 'ditch' || ww === 'drain') return { cover: Cover.STREAM, width: 1.5 };
    return null;
  }
  if (t.natural === 'cliff') return { cover: Cover.CLIFF, width: 2.5 };
  const h = t.highway;
  if (h) {
    switch (h) {
      case 'motorway':
      case 'trunk':
        return { cover: Cover.ROAD, width: 14 };
      case 'motorway_link':
      case 'trunk_link':
      case 'primary':
        return { cover: Cover.ROAD, width: 10 };
      case 'primary_link':
      case 'secondary':
      case 'secondary_link':
        return { cover: Cover.ROAD, width: 8 };
      case 'tertiary':
      case 'tertiary_link':
        return { cover: Cover.ROAD, width: 7 };
      case 'unclassified':
      case 'residential':
      case 'living_street':
      case 'service':
      case 'pedestrian':
      case 'road':
        return { cover: Cover.ROAD, width: 5 };
      case 'track':
        return { cover: Cover.TRACK, width: 3.5 };
      case 'path':
      case 'footway':
      case 'bridleway':
      case 'cycleway':
      case 'steps':
        return { cover: Cover.PATH, width: 2 };
      default:
        return null;
    }
  }
  return null;
}

export type Pt = [number, number];

export type BuildingStyle = 'house' | 'block' | 'industrial' | 'shed' | 'church';

export interface BuildingInfo {
  style: BuildingStyle;
  /** Altezza dei muri fino alla gronda (m). */
  eave: number;
  wallColor?: string;
  roofColor?: string;
  /** Forma del tetto da OSM (roof:shape), se indicata. */
  roofShape?: string;
  /** Tipo OSM (building=…: house, barn, garage…), per scegliere l'aspetto. */
  type?: string;
  /** Materiale dei muri (building:material: brick, stone, wood, metal, concrete…). */
  material?: string;
  /** Materiale del tetto (roof:material: roof_tiles, metal, concrete…). */
  roofMaterial?: string;
  /** Nome (chiese). */
  name?: string;
  /** Torre o campanile con un modello proprio (vedi landmarks): niente edificio generico. */
  landmark?: boolean;
}

export interface AreaFeature {
  kind: 'area';
  cover: Cover;
  /** Anelli esterni e interni insieme: il riempimento usa la regola pari/dispari. Il primo è l'esterno. */
  rings: Pt[][];
  /** Solo edifici. */
  building?: BuildingInfo;
}

export interface LineFeature {
  kind: 'line';
  cover: Cover;
  width: number;
  pts: Pt[];
  /** Ponte o guado: si attraversa anche sopra l'acqua. */
  bridge?: boolean;
  /** Guado: si passa nell'alveo, a livello dell'acqua (niente impalcato). */
  ford?: boolean;
  /** Fondo pavimentato (asfalto, cemento, porfido): la strada ha la sua carreggiata 3D con la segnaletica. */
  paving?: Paving;
}

/**
 * Pavimentazione e segnaletica di una strada: autostrada (corsie), statale/provinciale (mezzeria
 * tratteggiata e margini), comunale (solo margini), locale (niente strisce), porfido (cubetti).
 */
export type Paving = 'autostrada' | 'statale' | 'comunale' | 'locale' | 'porfido';

const PAVED = new Set(['asphalt', 'paved', 'concrete', 'concrete:plates', 'concrete:lanes', 'chipseal', 'metal']);
const SETTS = new Set(['paving_stones', 'sett', 'cobblestone', 'unhewn_cobblestone', 'bricks', 'stone']);

/** Che pavimentazione ha una strada, dai tag OSM (surface, tracktype) o, se mancano, dal tipo. */
export function pavingOf(t: Tags): Paving | undefined {
  const h = t.highway;
  if (!h) return undefined;
  const s = t.surface;
  if (s && SETTS.has(s)) return 'porfido';
  const unpaved = s ? !PAVED.has(s) : undefined;
  if (unpaved) return undefined;
  switch (h) {
    case 'motorway':
    case 'trunk':
    case 'motorway_link':
    case 'trunk_link':
      return 'autostrada';
    case 'primary':
    case 'primary_link':
    case 'secondary':
    case 'secondary_link':
    case 'tertiary':
    case 'tertiary_link':
      return 'statale';
    case 'unclassified':
      return 'comunale';
    case 'pedestrian':
      return s ? 'locale' : 'porfido';
    case 'residential':
    case 'living_street':
    case 'service':
    case 'road':
      return 'locale';
    case 'track':
      // carrareccia asfaltata o cementata (tracktype=grade1, surface=asphalt…)
      return s || t.tracktype === 'grade1' ? 'locale' : undefined;
    case 'cycleway':
      return s ? 'locale' : undefined;
    default:
      return s ? 'locale' : undefined;
  }
}

export type Feature = AreaFeature | LineFeature;

function ringArea(r: Pt[]): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]);
  return Math.abs(a / 2);
}

/** Ordina le feature per priorità di disegno; a parità, le aree piccole sopra quelle grandi. */
export function sortFeatures(fs: Feature[]): Feature[] {
  const area = (f: Feature) => (f.kind === 'area' ? f.rings.reduce((s, r) => s + ringArea(r), 0) : 0);
  return fs
    .map((f) => ({ f, p: COVER_INFO[f.cover].priority + (f.kind === 'line' && f.bridge ? BRIDGE_PRIORITY : 0), a: area(f) }))
    .sort((u, v) => u.p - v.p || v.a - u.a)
    .map((e) => e.f);
}

/**
 * Griglia di tipi di suolo sul quadrato [-half, half]².
 * Cella (col, row): x = -half + (col + 0.5) * cell, z = -half + (row + 0.5) * cell.
 */
export class CoverGrid {
  readonly data: Uint8Array;
  readonly cell: number;

  constructor(
    readonly size: number,
    readonly half: number,
  ) {
    this.data = new Uint8Array(size * size); // tutto Cover.OPEN
    this.cell = (2 * half) / size;
  }

  at(x: number, z: number): Cover {
    const c = Math.floor((x + this.half) / this.cell);
    const r = Math.floor((z + this.half) / this.cell);
    if (c < 0 || r < 0 || c >= this.size || r >= this.size) return Cover.OPEN;
    return this.data[r * this.size + c] as Cover;
  }

  /** Riempie i poligoni (regola pari/dispari su tutti gli anelli) con scansione per righe. */
  fillPolygon(rings: Pt[][], cover: Cover): void {
    const { size, half, cell, data } = this;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const r of rings) for (const p of r) {
      if (p[1] < minZ) minZ = p[1];
      if (p[1] > maxZ) maxZ = p[1];
    }
    const r0 = Math.max(0, Math.ceil((minZ + half) / cell - 0.5));
    const r1 = Math.min(size - 1, Math.floor((maxZ + half) / cell - 0.5));
    const xs: number[] = [];
    for (let row = r0; row <= r1; row++) {
      const z = -half + (row + 0.5) * cell;
      xs.length = 0;
      for (const ring of rings) {
        const n = ring.length;
        for (let i = 0, j = n - 1; i < n; j = i++) {
          const [xi, zi] = ring[i];
          const [xj, zj] = ring[j];
          if (zi > z !== zj > z) xs.push(xi + ((z - zi) / (zj - zi)) * (xj - xi));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil((xs[k] + half) / cell - 0.5));
        const c1 = Math.min(size - 1, Math.floor((xs[k + 1] + half) / cell - 0.5));
        if (c1 >= c0) data.fill(cover, row * size + c0, row * size + c1 + 1);
      }
    }
  }

  /** Disegna una polilinea spessa: marca le celle il cui centro dista meno di width/2 dalla linea. */
  strokeLine(pts: Pt[], width: number, cover: Cover): void {
    const { size, half, cell, data } = this;
    // anche le linee strette devono lasciare almeno una cella continua
    const rad = Math.max(width / 2, cell * 0.71);
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const len2 = dx * dx + dz * dz || 1e-9;
      const c0 = Math.max(0, Math.floor((Math.min(ax, bx) - rad + half) / cell));
      const c1 = Math.min(size - 1, Math.floor((Math.max(ax, bx) + rad + half) / cell));
      const r0 = Math.max(0, Math.floor((Math.min(az, bz) - rad + half) / cell));
      const r1 = Math.min(size - 1, Math.floor((Math.max(az, bz) + rad + half) / cell));
      for (let r = r0; r <= r1; r++) {
        const z = -half + (r + 0.5) * cell;
        for (let c = c0; c <= c1; c++) {
          const x = -half + (c + 0.5) * cell;
          let t = ((x - ax) * dx + (z - az) * dz) / len2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const ex = ax + t * dx - x;
          const ez = az + t * dz - z;
          if (ex * ex + ez * ez <= rad * rad) data[r * size + c] = cover;
        }
      }
    }
  }

  paint(features: Feature[]): void {
    for (const f of sortFeatures(features)) {
      if (f.kind === 'area') this.fillPolygon(f.rings, f.cover);
      else this.strokeLine(f.pts, f.width, f.cover);
    }
  }
}
