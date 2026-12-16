import * as THREE from 'three';
import type { Heightfield } from '../data/elevation';
import { Cover } from '../data/landcover';
import { sampleLine, type Deck } from '../data/rivers';

type RGB = [number, number, number];

const ASPHALT: RGB = [88, 88, 90];
const CONCRETE: RGB = [158, 154, 146];
const PLANKS: RGB = [132, 98, 64];
const WOOD: RGB = [92, 66, 42];

/** Spessore dell'impalcato sotto il piano di calpestio. */
const SLAB = 0.45;

class Builder {
  pos: number[] = [];
  col: number[] = [];
  private c = new THREE.Color();

  /**
   * Parallelepipedo da a a b (centri della base), largo 2·hw di traverso, alto h.
   * Le basi seguono le quote di a e b, così i tratti in pendenza combaciano.
   */
  box(a: [number, number, number], b: [number, number, number], hw: number, h: number, rgb: RGB): void {
    if (Math.hypot(b[0] - a[0], b[2] - a[2]) < 1e-6) {
      // montante: base quadrata centrata in a
      b = [a[0] + hw, a[1], a[2]];
      a = [a[0] - hw, a[1], a[2]];
    }
    let dx = b[0] - a[0];
    let dz = b[2] - a[2];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    const nx = -dz * hw;
    const nz = dx * hw;
    const v = [
      [a[0] + nx, a[1], a[2] + nz],
      [a[0] - nx, a[1], a[2] - nz],
      [b[0] - nx, b[1], b[2] - nz],
      [b[0] + nx, b[1], b[2] + nz],
    ];
    const top = v.map((p) => [p[0], p[1] + h, p[2]]);
    const quad = (p: number[], q: number[], r: number[], s: number[]) => {
      this.tri(p, q, r, rgb);
      this.tri(p, r, s, rgb);
    };
    quad(top[0], top[3], top[2], top[1]); // sopra
    quad(v[0], v[1], v[2], v[3]); // sotto
    quad(v[0], v[3], top[3], top[0]); // fianco
    quad(v[2], v[1], top[1], top[2]); // fianco opposto
    quad(v[1], v[0], top[0], top[1]); // testata
    quad(v[3], v[2], top[2], top[3]); // testata opposta
  }

  private tri(p: number[], q: number[], r: number[], rgb: RGB): void {
    this.pos.push(...p, ...q, ...r);
    this.c.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
    for (let k = 0; k < 3; k++) this.col.push(this.c.r, this.c.g, this.c.b);
  }
}

/** Quota dell'impalcato a una certa distanza dall'inizio. */
function deckY(d: Deck, at: number): number {
  const len = d.cum[d.cum.length - 1] || 1;
  const u = at / len;
  return d.h0 + (d.h1 - d.h0) * u + d.arch * Math.sin(Math.PI * u);
}

/** Ponti: impalcato con parapetti in cemento (strade) o ringhiere di legno (carrarecce e sentieri). */
export function makeBridges(decks: Deck[], hf: Heightfield): THREE.Mesh | null {
  if (!decks.length) return null;
  const b = new Builder();
  for (const d of decks) {
    const wooden = d.cover !== Cover.ROAD;
    const hw = d.width / 2;
    const s = sampleLine(d.pts, 1.5);
    const len = d.cum[d.cum.length - 1];
    const P = (k: number): [number, number, number] => [s[k][0], deckY(d, s[k][2]), s[k][1]];
    for (let k = 0; k + 1 < s.length; k++) {
      const a = P(k);
      const c = P(k + 1);
      const lower = (p: [number, number, number], dy: number): [number, number, number] => [p[0], p[1] + dy, p[2]];
      // piano e fascia laterale
      b.box(lower(a, -SLAB), lower(c, -SLAB), hw, SLAB, wooden ? PLANKS : ASPHALT);
      // parapetti ai due lati
      let dx = c[0] - a[0];
      let dz = c[2] - a[2];
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      for (const side of [-1, 1]) {
        const off = side * (hw - (wooden ? 0.06 : 0.12));
        const sh = (p: [number, number, number], dy: number): [number, number, number] => [p[0] - dz * off, p[1] + dy, p[2] + dx * off];
        if (wooden) {
          b.box(sh(a, 0.95), sh(c, 0.95), 0.04, 0.08, WOOD); // corrimano
          b.box(sh(a, 0.5), sh(c, 0.5), 0.03, 0.06, WOOD);
          if (k % 2 === 0) b.box(sh(a, 0), sh(a, 0), 0.06, 1.03, WOOD); // montante
        } else {
          b.box(sh(a, 0), sh(c, 0), 0.12, 0.85, CONCRETE);
        }
      }
    }
    // ultimi montanti e piloni nei ponti lunghi
    if (wooden)
      for (const side of [-1, 1]) {
        const k = s.length - 1;
        const p = P(k);
        const q = P(k - 1);
        const l = Math.hypot(p[0] - q[0], p[2] - q[2]) || 1;
        const off = side * (hw - 0.06);
        const at: [number, number, number] = [p[0] - ((p[2] - q[2]) / l) * off, p[1], p[2] + ((p[0] - q[0]) / l) * off];
        b.box(at, at, 0.06, 1.03, WOOD);
      }
    if (len > 22) {
      const piers = Math.floor(len / 16);
      for (let i = 1; i <= piers; i++) {
        const at = (len * i) / (piers + 1);
        const k = s.reduce((best, p, j) => (Math.abs(p[2] - at) < Math.abs(s[best][2] - at) ? j : best), 0);
        const top = deckY(d, s[k][2]) - SLAB;
        const ground = hf.heightAt(s[k][0], s[k][1]) - 0.5;
        if (top - ground < 1) continue;
        const k2 = Math.min(s.length - 1, k + 1);
        const dx = s[k2][0] - s[k][0];
        const dz = s[k2][1] - s[k][1];
        const l = Math.hypot(dx, dz) || 1;
        // pila di traverso, larga quanto il ponte
        const a: [number, number, number] = [s[k][0] - (dz / l) * hw * 0.8, ground, s[k][1] + (dx / l) * hw * 0.8];
        const c: [number, number, number] = [s[k][0] + (dz / l) * hw * 0.8, ground, s[k][1] - (dx / l) * hw * 0.8];
        b.box(a, c, wooden ? 0.15 : 0.45, top - ground, wooden ? WOOD : CONCRETE);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.name = 'bridges';
  return mesh;
}
