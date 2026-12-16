import { COVER_INFO, type Cover, type CoverGrid } from '../data/landcover';

/**
 * Zona calpestabile principale: la più grande area connessa (4-vicinato) di celle attraversabili
 * dentro il cerchio di gioco. Atterraggio e lanterna stanno sempre qui dentro, così la lanterna è
 * sempre raggiungibile senza attraversare fiumi senza ponte, edifici o pareti.
 */
export class Reachability {
  readonly mask: Uint8Array;
  readonly size: number;

  constructor(
    private readonly grid: CoverGrid,
    radius: number,
  ) {
    const n = grid.size;
    this.size = n;
    const passable = new Uint8Array(n * n);
    const r2 = radius * radius;
    for (let r = 0; r < n; r++) {
      const z = -grid.half + (r + 0.5) * grid.cell;
      for (let c = 0; c < n; c++) {
        const x = -grid.half + (c + 0.5) * grid.cell;
        if (x * x + z * z <= r2 && COVER_INFO[grid.data[r * n + c] as Cover].speed > 0)
          passable[r * n + c] = 1;
      }
    }
    // etichettatura delle componenti con una visita in ampiezza
    const label = new Int32Array(n * n);
    const queue = new Int32Array(n * n);
    let best = 0;
    let bestSize = 0;
    let next = 0;
    for (let start = 0; start < n * n; start++) {
      if (!passable[start] || label[start]) continue;
      const id = ++next;
      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      label[start] = id;
      const visit = (j: number) => {
        if (passable[j] && !label[j]) {
          label[j] = id;
          queue[tail++] = j;
        }
      };
      while (head < tail) {
        const i = queue[head++];
        const c = i % n;
        if (c > 0) visit(i - 1);
        if (c < n - 1) visit(i + 1);
        if (i >= n) visit(i - n);
        if (i < n * (n - 1)) visit(i + n);
      }
      if (tail > bestSize) {
        bestSize = tail;
        best = id;
      }
    }
    this.mask = new Uint8Array(n * n);
    for (let i = 0; i < n * n; i++) if (label[i] === best && best) this.mask[i] = 1;
  }

  /** true se (x, z) sta nella zona calpestabile principale. */
  ok(x: number, z: number): boolean {
    const g = this.grid;
    const c = Math.floor((x + g.half) / g.cell);
    const r = Math.floor((z + g.half) / g.cell);
    if (c < 0 || r < 0 || c >= this.size || r >= this.size) return false;
    return this.mask[r * this.size + c] === 1;
  }

  /** Punto della zona principale più vicino a (x, z), cercando su cerchi concentrici. */
  nearest(x: number, z: number, maxDist = 2000): [number, number] | null {
    if (this.ok(x, z)) return [x, z];
    const step = Math.max(1, this.grid.cell);
    for (let d = step; d <= maxDist; d += step) {
      const k = Math.max(8, Math.ceil((2 * Math.PI * d) / step));
      for (let a = 0; a < k; a++) {
        const px = x + Math.cos((a / k) * Math.PI * 2) * d;
        const pz = z + Math.sin((a / k) * Math.PI * 2) * d;
        if (this.ok(px, pz)) return [px, pz];
      }
    }
    return null;
  }
}
