/**
 * Ostacoli circolari (tronchi) indicizzati su una griglia, per collisioni veloci.
 */
export interface Circle {
  x: number;
  z: number;
  r: number;
}

export class CircleObstacles {
  private cells = new Map<number, Circle[]>();
  private maxR = 0;

  constructor(
    circles: Iterable<Circle>,
    private readonly cell = 4,
  ) {
    for (const c of circles) {
      const k = this.key(Math.floor(c.x / cell), Math.floor(c.z / cell));
      let list = this.cells.get(k);
      if (!list) this.cells.set(k, (list = []));
      list.push(c);
      if (c.r > this.maxR) this.maxR = c.r;
    }
  }

  private key(cx: number, cz: number): number {
    return (cx + 32768) * 65536 + (cz + 32768);
  }

  /** Ostacoli che potrebbero toccare un cerchio di raggio r in (x, z). */
  *near(x: number, z: number, r: number): Generator<Circle> {
    const reach = r + this.maxR;
    const c0 = Math.floor((x - reach) / this.cell);
    const c1 = Math.floor((x + reach) / this.cell);
    const r0 = Math.floor((z - reach) / this.cell);
    const r1 = Math.floor((z + reach) / this.cell);
    for (let cz = r0; cz <= r1; cz++)
      for (let cx = c0; cx <= c1; cx++) {
        const list = this.cells.get(this.key(cx, cz));
        if (list) yield* list;
      }
  }

  hits(x: number, z: number, r: number): boolean {
    for (const o of this.near(x, z, r)) if (Math.hypot(x - o.x, z - o.z) < r + o.r) return true;
    return false;
  }

  /**
   * Sposta il punto (x, z) fuori da ogni ostacolo che il cerchio di raggio r compenetra,
   * spingendolo lungo la normale: muovendosi contro un tronco si scivola attorno.
   */
  resolve(x: number, z: number, r: number): [number, number] {
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      for (const o of this.near(x, z, r)) {
        const dx = x - o.x;
        const dz = z - o.z;
        const d = Math.hypot(dx, dz);
        const min = r + o.r;
        if (d >= min) continue;
        if (d < 1e-6) {
          x = o.x + min; // esattamente al centro: esci verso est
        } else {
          x = o.x + (dx / d) * min;
          z = o.z + (dz / d) * min;
        }
        moved = true;
      }
      if (!moved) break;
    }
    return [x, z];
  }
}
