import { Heightfield } from './elevation';
import { Cover, type Feature, type Pt } from './landcover';

/**
 * Strade, carrarecce e sentieri sono in piano di traverso: tagliati nel versante a monte e
 * riportati a valle. Il terreno sotto la carreggiata prende la quota della mezzeria (lisciata
 * lungo il percorso) e si raccorda a quello intorno con una scarpata larga `shoulder` metri.
 */
export const GRADE: Partial<Record<Cover, { shoulder: number; smooth: number }>> = {
  [Cover.ROAD]: { shoulder: 3.5, smooth: 12 },
  [Cover.TRACK]: { shoulder: 2.8, smooth: 7 },
  [Cover.PATH]: { shoulder: 2.2, smooth: 4 },
};

/** Punti lungo la polilinea circa ogni `step` metri. */
function resample(pts: Pt[], step: number): Pt[] {
  const out: Pt[] = [pts[0]];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
  }
  return out;
}

/** Media mobile delle quote lungo il percorso, su una finestra di ±win metri. */
export function smoothAlong(pts: Pt[], h: number[], win: number): number[] {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const out: number[] = [];
  let a = 0;
  let b = 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    while (b < pts.length && cum[b] <= cum[i] + win) sum += h[b++];
    while (cum[a] < cum[i] - win) sum -= h[a++];
    out.push(sum / (b - a));
  }
  return out;
}

const smooth01 = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Spiana il terreno sotto strade e sentieri (modifica hf sul posto). I ponti hanno il loro impalcato. */
export function gradeRoads(hf: Heightfield, features: Feature[]): void {
  const n = hf.n;
  const src = new Heightfield(n, hf.half, hf.heights.slice());
  const weight = new Float32Array(n * n);
  const target = new Float32Array(n * n);
  const cell = hf.cell;
  const half = hf.half;
  for (const f of features) {
    if (f.kind !== 'line' || f.bridge || f.pts.length < 2) continue;
    const g = GRADE[f.cover];
    if (!g) continue;
    const pts = resample(f.pts, 2);
    const h = smoothAlong(
      pts,
      pts.map(([x, z]) => src.heightAt(x, z)),
      g.smooth,
    );
    // sulla griglia delle quote (~2,6 m) una carrareccia stretta resta in piano solo se lo sono
    // anche i nodi ai due lati: la parte piana copre almeno la diagonale di una maglia per lato
    const hw = Math.max(f.width / 2, cell * 1.4);
    const reach = hw + g.shoulder;
    for (let s = 0; s + 1 < pts.length; s++) {
      const [ax, az] = pts[s];
      const [bx, bz] = pts[s + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const l2 = dx * dx + dz * dz || 1e-9;
      const j0 = Math.max(0, Math.ceil((Math.min(ax, bx) - reach + half) / cell));
      const j1 = Math.min(n - 1, Math.floor((Math.max(ax, bx) + reach + half) / cell));
      const i0 = Math.max(0, Math.ceil((Math.min(az, bz) - reach + half) / cell));
      const i1 = Math.min(n - 1, Math.floor((Math.max(az, bz) + reach + half) / cell));
      for (let i = i0; i <= i1; i++) {
        const z = -half + i * cell;
        for (let j = j0; j <= j1; j++) {
          const x = -half + j * cell;
          let t = ((x - ax) * dx + (z - az) * dz) / l2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
          if (d > reach) continue;
          const w = d <= hw ? 1 : 1 - smooth01((d - hw) / g.shoulder);
          const k = i * n + j;
          if (w > weight[k]) {
            weight[k] = w;
            target[k] = h[s] + (h[s + 1] - h[s]) * t;
          }
        }
      }
    }
  }
  for (let k = 0; k < n * n; k++) if (weight[k] > 0) hf.heights[k] += (target[k] - hf.heights[k]) * weight[k];
}

/** Distanza di (x, z) dal poligono: 0 dentro. */
function distToRing(r: Pt[], x: number, z: number): number {
  let inside = false;
  let d2 = Infinity;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, zi] = r[i];
    const [xj, zj] = r[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    const dx = xi - xj;
    const dz = zi - zj;
    const l2 = dx * dx + dz * dz || 1e-9;
    let t = ((x - xj) * dx + (z - zj) * dz) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = xj + dx * t - x;
    const ez = zj + dz * t - z;
    d2 = Math.min(d2, ex * ex + ez * ez);
  }
  return inside ? 0 : Math.sqrt(d2);
}

/**
 * Gli edifici stanno su un piano: sui pendii dolci il terreno sotto la pianta e per una maglia tutto
 * intorno prende la quota media degli spigoli (scavato a monte, riportato a valle) e si raccorda a
 * quello intorno con una scarpata. Sui pendii ripidi resta com'è e l'edificio poggia su un basamento.
 */
export function gradeBuildings(hf: Heightfield, features: Feature[]): void {
  const n = hf.n;
  const cell = hf.cell;
  const half = hf.half;
  const weight = new Float32Array(n * n);
  const target = new Float32Array(n * n);
  // tutti i triangoli del terreno che toccano un muro devono essere in piano: una diagonale di maglia
  const flat = cell * 1.45;
  for (const f of features) {
    if (f.kind !== 'area' || f.cover !== Cover.BUILDING || !f.building) continue;
    const ring = f.rings[0];
    if (!ring || ring.length < 3) continue;
    let lo = Infinity;
    let hi = -Infinity;
    let sum = 0;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of ring) {
      const h = hf.heightAt(x, z);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
      sum += h;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
    // su un pendio ripido niente sbancamenti: la casa poggia sul basamento che scende a valle
    if (hi - lo > 4) continue;
    const level = sum / ring.length;
    const shoulder = Math.max(3, (hi - lo) * 1.6);
    const reach = flat + shoulder;
    const j0 = Math.max(0, Math.ceil((minX - reach + half) / cell));
    const j1 = Math.min(n - 1, Math.floor((maxX + reach + half) / cell));
    const i0 = Math.max(0, Math.ceil((minZ - reach + half) / cell));
    const i1 = Math.min(n - 1, Math.floor((maxZ + reach + half) / cell));
    for (let i = i0; i <= i1; i++) {
      const z = -half + i * cell;
      for (let j = j0; j <= j1; j++) {
        const x = -half + j * cell;
        const d = distToRing(ring, x, z);
        if (d > reach) continue;
        const w = d <= flat ? 1 : 1 - smooth01((d - flat) / shoulder);
        const k = i * n + j;
        // tra due edifici vicini vince il piano più basso: meglio un gradino di zoccolo che un muro sepolto
        if (w > weight[k] + 1e-6 || (w >= 1 && weight[k] >= 1 && level < target[k])) {
          weight[k] = w;
          target[k] = level;
        }
      }
    }
  }
  for (let k = 0; k < n * n; k++) if (weight[k] > 0) hf.heights[k] += (target[k] - hf.heights[k]) * weight[k];
}
