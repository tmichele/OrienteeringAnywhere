import type { Pt } from '../data/landcover';

/**
 * Pianta del tetto a falde per edifici non rettangolari (a L, a T, a U, a croce): la pianta,
 * se ha i muri ad angolo retto, viene coperta con pochi rettangoli. Il più grande è il corpo
 * principale, col colmo lungo il lato lungo; le ali hanno il colmo perpendicolare e la testata
 * verso il corpo principale tagliata sul suo colmo, così le falde si incontrano negli impluvi
 * come nei tetti veri.
 */

/** Riquadro orientato: centro, asse u (lungo il colmo), semilunghezza L e semilarghezza W. */
export interface RoofBox {
  cx: number;
  cz: number;
  ux: number;
  uz: number;
  L: number;
  W: number;
}

/** Una falda per rettangolo: `hidden` dice quali testate (−u, +u) finiscono dentro un'altra falda. */
export interface RoofRect extends RoofBox {
  /** Pendenza relativa (1 = quella dello stile): le ali più larghe del corpo principale sono meno ripide. */
  pitch: number;
  hidden: [boolean, boolean];
}

interface Rect {
  a0: number;
  a1: number;
  b0: number;
  b1: number;
  /** Asse del colmo: 0 lungo a, 1 lungo b. */
  axis: 0 | 1;
  pitch: number;
  hidden: [boolean, boolean];
}

/** Raggruppa coordinate vicine (sporgenze e rientri sotto `tol` spariscono sotto la gronda). */
function cluster(vals: number[], tol: number): { snap: (v: number) => number; keys: number[] } {
  const s = [...vals].sort((x, y) => x - y);
  const groups: number[][] = [];
  for (const v of s) {
    const g = groups[groups.length - 1];
    if (g && v - g[g.length - 1] < tol) g.push(v);
    else groups.push([v]);
  }
  const keys = groups.map((g) => (g[0] + g[g.length - 1]) / 2);
  const snap = (v: number) => {
    let best = keys[0];
    for (const k of keys) if (Math.abs(k - v) < Math.abs(best - v)) best = k;
    return best;
  };
  return { snap, keys };
}

function inside(poly: Pt[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

const len = (r: Rect, axis: number) => (axis === 0 ? r.a1 - r.a0 : r.b1 - r.b0);

/**
 * Rettangoli del tetto nel riferimento del rettangolo orientato `box` (asse u = lato lungo),
 * oppure null se la pianta non è ad angoli retti o servirebbero troppi pezzi.
 */
export function roofPlan(outer: Pt[], box: RoofBox): RoofRect[] | null {
  const { cx, cz, ux, uz } = box;
  const vx = -uz;
  const vz = ux;
  // coordinate (a, b) lungo gli assi del rettangolo
  const loc: Pt[] = outer.map(([x, z]) => [(x - cx) * ux + (z - cz) * uz, (x - cx) * vx + (z - cz) * vz]);
  for (let i = 0; i < loc.length; i++) {
    const [a1, b1] = loc[i];
    const [a2, b2] = loc[(i + 1) % loc.length];
    const l = Math.hypot(a2 - a1, b2 - b1);
    if (l < 1.2) continue;
    if (Math.min(Math.abs(a2 - a1), Math.abs(b2 - b1)) / l > 0.14) return null; // muro obliquo
  }
  const A = cluster(
    loc.map((p) => p[0]),
    0.9,
  );
  const B = cluster(
    loc.map((p) => p[1]),
    0.9,
  );
  const as = A.keys;
  const bs = B.keys;
  if (as.length > 12 || bs.length > 12 || as.length < 2 || bs.length < 2) return null;
  const poly: Pt[] = loc.map(([a, b]) => [A.snap(a), B.snap(b)]);
  const na = as.length - 1;
  const nb = bs.length - 1;
  const cell: boolean[] = [];
  let total = 0;
  for (let i = 0; i < na; i++)
    for (let j = 0; j < nb; j++) {
      const inn = inside(poly, (as[i] + as[i + 1]) / 2, (bs[j] + bs[j + 1]) / 2);
      cell.push(inn);
      if (inn) total += (as[i + 1] - as[i]) * (bs[j + 1] - bs[j]);
    }
  if (total <= 0) return null;
  const covered = cell.map(() => false);
  const area = (i: number, j: number) => (as[i + 1] - as[i]) * (bs[j + 1] - bs[j]);

  // copertura golosa: ogni volta il rettangolo pieno che copre più pianta ancora scoperta
  const rects: Rect[] = [];
  const cells: [number, number, number, number][] = [];
  for (;;) {
    let best: [number, number, number, number] | null = null;
    let bestNew = 0;
    let bestTot = 0;
    for (let i0 = 0; i0 < na; i0++)
      for (let i1 = i0; i1 < na; i1++)
        for (let j0 = 0; j0 < nb; j0++)
          for (let j1 = j0; j1 < nb; j1++) {
            let ok = true;
            let nw = 0;
            let tot = 0;
            for (let i = i0; i <= i1 && ok; i++)
              for (let j = j0; j <= j1; j++) {
                const k = i * nb + j;
                if (!cell[k]) {
                  ok = false;
                  break;
                }
                tot += area(i, j);
                if (!covered[k]) nw += area(i, j);
              }
            if (!ok) continue;
            if (nw > bestNew + 1e-6 || (Math.abs(nw - bestNew) < 1e-6 && tot > bestTot)) {
              bestNew = nw;
              bestTot = tot;
              best = [i0, i1, j0, j1];
            }
          }
    if (!best || bestNew < 1e-6) break;
    const [i0, i1, j0, j1] = best;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) covered[i * nb + j] = true;
    cells.push(best);
    if (cells.length > 4) return null;
  }
  for (const [i0, i1, j0, j1] of cells) {
    const r: Rect = { a0: as[i0], a1: as[i1 + 1], b0: bs[j0], b1: bs[j1 + 1], axis: 0, pitch: 1, hidden: [false, false] };
    if (Math.min(r.a1 - r.a0, r.b1 - r.b0) < 2.4) return null; // striscia troppo stretta per un tetto
    rects.push(r);
  }

  const overlap = (p: Rect, q: Rect) =>
    Math.max(0, Math.min(p.a1, q.a1) - Math.max(p.a0, q.a0)) * Math.max(0, Math.min(p.b1, q.b1) - Math.max(p.b0, q.b0));
  rects[0].axis = len(rects[0], 0) >= len(rects[0], 1) ? 0 : 1;
  for (let k = 1; k < rects.length; k++) {
    const r = rects[k];
    // il colmo dell'ala è perpendicolare a quello del corpo su cui si innesta
    let host = -1;
    let most = 0;
    for (let j = 0; j < k; j++) {
      const o = overlap(r, rects[j]);
      if (o > most) {
        most = o;
        host = j;
      }
    }
    r.axis = host >= 0 ? ((1 - rects[host].axis) as 0 | 1) : len(r, 0) >= len(r, 1) ? 0 : 1;
    const lo = (q: Rect, ax: number) => (ax === 0 ? q.a0 : q.b0);
    const hi = (q: Rect, ax: number) => (ax === 0 ? q.a1 : q.b1);
    const ax = r.axis;
    const cross = 1 - ax;
    for (const end of [0, 1] as const) {
      for (let j = 0; j < k; j++) {
        const q = rects[j];
        const e = end === 0 ? lo(r, ax) : hi(r, ax);
        const coveredEnd =
          e >= lo(q, ax) - 0.3 && e <= hi(q, ax) + 0.3 && lo(r, cross) >= lo(q, cross) - 0.3 && hi(r, cross) <= hi(q, cross) + 0.3;
        if (!coveredEnd) continue;
        r.hidden[end] = true;
        if (q.axis !== ax) {
          // testata tagliata sul colmo del corpo principale (se così si accorcia)
          const mid = (lo(q, ax) + hi(q, ax)) / 2;
          const other = end === 0 ? hi(r, ax) : lo(r, ax);
          if ((end === 0 && mid > e && mid < other - 1) || (end === 1 && mid < e && mid > other + 1)) {
            if (ax === 0) {
              if (end === 0) r.a0 = mid;
              else r.a1 = mid;
            } else if (end === 0) r.b0 = mid;
            else r.b1 = mid;
          }
          // un'ala più larga del corpo avrebbe il colmo più alto: la si fa meno ripida
          const wr = len(r, cross) / 2;
          const wHost = len(q, 1 - q.axis) / 2;
          if (wr > wHost) r.pitch = Math.min(r.pitch, (wHost / wr) * q.pitch);
        }
        break;
      }
    }
  }

  return rects.map((r) => {
    const ca = (r.a0 + r.a1) / 2;
    const cb = (r.b0 + r.b1) / 2;
    const x = cx + ca * ux + cb * vx;
    const z = cz + ca * uz + cb * vz;
    return r.axis === 0
      ? { cx: x, cz: z, ux, uz, L: (r.a1 - r.a0) / 2, W: (r.b1 - r.b0) / 2, pitch: r.pitch, hidden: r.hidden }
      : { cx: x, cz: z, ux: vx, uz: vz, L: (r.b1 - r.b0) / 2, W: (r.a1 - r.a0) / 2, pitch: r.pitch, hidden: r.hidden };
  });
}
