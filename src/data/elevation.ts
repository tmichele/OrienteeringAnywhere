import type { LocalProjection } from '../geo';

/** Terrain Tiles (Mapzen, ospitate su AWS Open Data) in formato "terrarium". */
const TILE_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

export interface HeightfieldOptions {
  /** Livello di zoom delle tile (14 ≈ 7 m/pixel, 11 ≈ 55 m/pixel alle nostre latitudini). */
  zoom: number;
  /** Vertici per lato della griglia. */
  n: number;
  /** Applica una leggera sfocatura per togliere i gradini dei dati. */
  smooth: boolean;
}

export function lonToTileX(lon: number, z: number): number {
  return ((lon + 180) / 360) * 2 ** z;
}

export function latToTileY(lat: number, z: number): number {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z;
}

/** Decodifica un pixel terrarium in metri sul livello del mare. */
export function decodeTerrarium(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

/**
 * Altimetria su una griglia regolare di N×N vertici che copre [-half, half]².
 * Vertice (j, i): x = -half + j * cell, z = -half + i * cell. Indice i * N + j.
 * È la stessa disposizione dei vertici di THREE.PlaneGeometry ruotato sul piano XZ.
 */
export class Heightfield {
  readonly cell: number;

  constructor(
    readonly n: number,
    readonly half: number,
    readonly heights: Float32Array,
  ) {
    this.cell = (2 * half) / (n - 1);
  }

  get(j: number, i: number): number {
    const n = this.n;
    j = j < 0 ? 0 : j >= n ? n - 1 : j;
    i = i < 0 ? 0 : i >= n ? n - 1 : i;
    return this.heights[i * n + j];
  }

  /**
   * Quota in (x, z), interpolata sugli stessi triangoli della mesh del terreno
   * (diagonale da (j, i+1) a (j+1, i), come PlaneGeometry), così i piedi coincidono col suolo disegnato.
   */
  heightAt(x: number, z: number): number {
    const gx = (x + this.half) / this.cell;
    const gz = (z + this.half) / this.cell;
    const max = this.n - 1.000001;
    const cx = gx < 0 ? 0 : gx > max ? max : gx;
    const cz = gz < 0 ? 0 : gz > max ? max : gz;
    const j = Math.floor(cx);
    const i = Math.floor(cz);
    const fx = cx - j;
    const fz = cz - i;
    const ha = this.get(j, i);
    const hb = this.get(j, i + 1);
    const hc = this.get(j + 1, i + 1);
    const hd = this.get(j + 1, i);
    if (fx + fz <= 1) return ha + (hd - ha) * fx + (hb - ha) * fz;
    return hc + (hb - hc) * (1 - fx) + (hd - hc) * (1 - fz);
  }

  min(): number {
    let m = Infinity;
    for (const h of this.heights) if (h < m) m = h;
    return m;
  }

  max(): number {
    let m = -Infinity;
    for (const h of this.heights) if (h > m) m = h;
    return m;
  }
}

interface TilePixels {
  data: Uint8ClampedArray;
  size: number;
}

async function loadTile(z: number, x: number, y: number, signal?: AbortSignal): Promise<TilePixels> {
  const url = TILE_URL.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
  const res = await fetch(url, { signal, mode: 'cors' });
  if (!res.ok) throw new Error(`altimetria: HTTP ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = document.createElement('canvas');
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
  bmp.close();
  return { data: img.data, size: img.width };
}

/** Numero di vertici per lato del terreno: celle di ~4 m, al massimo 513 vertici. */
export function heightfieldResolution(half: number): number {
  return Math.min(513, Math.max(129, Math.ceil((2 * half) / 4) + 1));
}

/** Scarica le tile necessarie e campiona l'altimetria sulla griglia locale. */
export async function loadHeightfield(
  proj: LocalProjection,
  half: number,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
  opts: HeightfieldOptions = { zoom: 14, n: heightfieldResolution(half), smooth: true },
): Promise<Heightfield> {
  const z = opts.zoom;
  const b = proj.bbox(half);
  const x0 = Math.floor(lonToTileX(b.west, z));
  const x1 = Math.floor(lonToTileX(b.east, z));
  const y0 = Math.floor(latToTileY(b.north, z));
  const y1 = Math.floor(latToTileY(b.south, z));
  const jobs: { x: number; y: number }[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) jobs.push({ x, y });

  const tiles = new Map<string, TilePixels>();
  let done = 0;
  onProgress?.(0, jobs.length);
  await Promise.all(
    jobs.map(async ({ x, y }) => {
      tiles.set(`${x}/${y}`, await loadTile(z, x, y, signal));
      onProgress?.(++done, jobs.length);
    }),
  );

  // pixel (globale, allo zoom z) -> quota
  const pixel = (px: number, py: number): number => {
    const tx = Math.floor(px / 256);
    const ty = Math.floor(py / 256);
    const t = tiles.get(`${tx}/${ty}`);
    if (!t) return 0;
    const lx = Math.min(t.size - 1, Math.max(0, px - tx * 256));
    const ly = Math.min(t.size - 1, Math.max(0, py - ty * 256));
    const o = (ly * t.size + lx) * 4;
    return decodeTerrarium(t.data[o], t.data[o + 1], t.data[o + 2]);
  };
  const minPx = x0 * 256;
  const maxPx = (x1 + 1) * 256 - 1;
  const minPy = y0 * 256;
  const maxPy = (y1 + 1) * 256 - 1;
  const clampX = (v: number) => (v < minPx ? minPx : v > maxPx ? maxPx : v);
  const clampY = (v: number) => (v < minPy ? minPy : v > maxPy ? maxPy : v);

  const n = opts.n;
  const cell = (2 * half) / (n - 1);
  const heights = new Float32Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const ll = proj.toLatLon(-half + j * cell, -half + i * cell);
      // coordinate pixel continue, centro del pixel a +0.5
      const fx = lonToTileX(ll.lon, z) * 256 - 0.5;
      const fy = latToTileY(ll.lat, z) * 256 - 0.5;
      const px = Math.floor(fx);
      const py = Math.floor(fy);
      const ax = fx - px;
      const ay = fy - py;
      const h00 = pixel(clampX(px), clampY(py));
      const h10 = pixel(clampX(px + 1), clampY(py));
      const h01 = pixel(clampX(px), clampY(py + 1));
      const h11 = pixel(clampX(px + 1), clampY(py + 1));
      heights[i * n + j] = (h00 * (1 - ax) + h10 * ax) * (1 - ay) + (h01 * (1 - ax) + h11 * ax) * ay;
    }
  }
  if (opts.smooth) smooth(heights, n);
  return new Heightfield(n, half, heights);
}

/** Leggera sfocatura 3×3 per togliere i gradini dei dati a 8 bit ricampionati. */
function smooth(h: Float32Array, n: number): void {
  const src = h.slice();
  for (let i = 1; i < n - 1; i++) {
    for (let j = 1; j < n - 1; j++) {
      let s = 0;
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) s += src[(i + di) * n + j + dj];
      h[i * n + j] = s / 9;
    }
  }
}
