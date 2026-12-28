import * as THREE from 'three';
import type { Heightfield } from '../data/elevation';
import type { Feature, LineFeature, Paving } from '../data/landcover';
import { hash2 } from './noise';

/**
 * Carreggiate 3D delle strade pavimentate: un nastro che segue il terreno (già spianato di traverso
 * dalla sistemazione delle strade), con l'asfalto vero (grana, rappezzi, ruote) o il porfido, e la
 * segnaletica orizzontale disegnata nello shader in metri, così resta nitida a ogni distanza.
 */

/** Passo lungo la strada fra due sezioni del nastro (m). */
const STEP = 2;

/** Sollevamento sul terreno: le strade più importanti stanno sopra, agli incroci si vede la loro segnaletica. */
const LIFT: Record<Paving, number> = { autostrada: 0.09, statale: 0.08, comunale: 0.07, locale: 0.06, porfido: 0.06 };

const LOOK_CODE: Record<Paving, number> = { autostrada: 0, statale: 1, comunale: 2, locale: 3, porfido: 4 };

function canvas(n: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = n;
  return [c, c.getContext('2d')!];
}

function tex(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** Asfalto: bitume scuro con inerti chiari e scuri, macchie d'olio, qualche crepa. Ripetizione di 4 m. */
function asphaltTexture(): THREE.CanvasTexture {
  const S = 512;
  const [c, g] = canvas(S);
  const img = g.createImageData(S, S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const n = hash2(x, y, 51);
      let k = 92 + 14 * hash2(x >> 2, y >> 2, 52) + 8 * hash2(x >> 5, y >> 5, 53);
      if (n > 0.93) k += 38 * (n - 0.93) / 0.07; // inerti chiari
      else if (n < 0.08) k -= 30; // vuoti
      const o = (y * S + x) * 4;
      img.data[o] = k;
      img.data[o + 1] = k;
      img.data[o + 2] = k + 2;
      img.data[o + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  // crepe sottili
  g.strokeStyle = 'rgba(20,20,20,0.5)';
  g.lineWidth = 1.2;
  for (let k = 0; k < 6; k++) {
    let x = hash2(k, 1, 54) * S;
    let y = hash2(k, 2, 54) * S;
    g.beginPath();
    g.moveTo(x, y);
    for (let s = 0; s < 14; s++) {
      x += (hash2(k, s, 55) - 0.5) * 30;
      y += (hash2(k, s, 56) - 0.5) * 30;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  return tex(c);
}

/** Porfido a cubetti posati ad archi (piazze, centri storici). Ripetizione di 2 m. */
function settTexture(): THREE.CanvasTexture {
  const S = 256;
  const [c, g] = canvas(S);
  g.fillStyle = '#4a4442';
  g.fillRect(0, 0, S, S);
  const cs = S / 20; // cubetti di 10 cm
  for (let r = 0; r < 20; r++)
    for (let q = 0; q < 20; q++) {
      // archi: la fila si incurva dentro ogni ripetizione di 1 m
      const off = Math.sin(((q % 10) / 10) * Math.PI) * cs * 0.9;
      const x = q * cs;
      const y = (r * cs + off) % S;
      const h = hash2(r, q, 61);
      // porfido: grigio con venature rossicce e violacee
      const base = Math.round(104 + 46 * h);
      const warm = Math.round(14 * hash2(r, q, 62));
      g.fillStyle = `rgb(${base + warm},${base - 2},${base + Math.round(warm * 0.3)})`;
      g.fillRect(x + 1, y + 1, cs - 2, cs - 2);
      if (y + cs > S) g.fillRect(x + 1, y + 1 - S, cs - 2, cs - 2);
    }
  return tex(c);
}

/** Vertici e attributi di tutti i nastri di un tipo di pavimentazione. */
class RibbonBuilder {
  pos: number[] = [];
  /** (metri dal centro, metri lungo la strada, semilarghezza, visibilità della segnaletica). */
  road: number[] = [];
  col: number[] = [];
  idx: number[] = [];

  build(): THREE.BufferGeometry | null {
    if (!this.idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aRoad', new THREE.Float32BufferAttribute(this.road, 4));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

/** Punti ogni `step` metri lungo la polilinea, con la distanza progressiva. */
function resample(pts: [number, number][], step: number): { p: [number, number]; d: number }[] {
  const out: { p: [number, number]; d: number }[] = [{ p: pts[0], d: 0 }];
  let d = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-3) continue;
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = 1; k <= n; k++) out.push({ p: [ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n], d: d + (len * k) / n });
    d += len;
  }
  return out;
}

const key = (p: [number, number]) => `${Math.round(p[0] * 2)},${Math.round(p[1] * 2)}`;

/** Le carreggiate di tutte le strade pavimentate (esclusi ponti e guadi, che hanno il loro impalcato). */
export function makeRoads(features: Feature[], hf: Heightfield): THREE.Group | null {
  const roads = features.filter((f): f is LineFeature => f.kind === 'line' && !!f.paving && !f.bridge && f.pts.length >= 2);
  if (!roads.length) return null;
  // quante strade si toccano in ogni estremo: agli incroci la segnaletica sfuma e il nastro si allunga
  const ends = new Map<string, number>();
  for (const r of roads) for (const p of [r.pts[0], r.pts[r.pts.length - 1]]) ends.set(key(p), (ends.get(key(p)) ?? 0) + 1);
  // anche gli innesti a metà di un'altra strada (T): vertici condivisi
  const nodes = new Map<string, number>();
  for (const r of roads) for (const p of r.pts) nodes.set(key(p), (nodes.get(key(p)) ?? 0) + 1);

  const builders = new Map<Paving, RibbonBuilder>();
  const col = new THREE.Color();
  roads.forEach((r, ri) => {
    const look = r.paving!;
    let b = builders.get(look);
    if (!b) builders.set(look, (b = new RibbonBuilder()));
    const hw = r.width / 2;
    const pts = r.pts.slice();
    // allunga di mezza carreggiata gli estremi che si attaccano ad altre strade: niente buchi nelle curve tra due tratti
    const startJoin = (ends.get(key(pts[0])) ?? 0) > 1 || (nodes.get(key(pts[0])) ?? 0) > 1;
    const endJoin = (ends.get(key(pts[pts.length - 1])) ?? 0) > 1 || (nodes.get(key(pts[pts.length - 1])) ?? 0) > 1;
    const ext = (a: [number, number], from: [number, number]): [number, number] => {
      const dx = a[0] - from[0];
      const dz = a[1] - from[1];
      const l = Math.hypot(dx, dz) || 1;
      return [a[0] + (dx / l) * hw * 0.6, a[1] + (dz / l) * hw * 0.6];
    };
    if (startJoin) pts.unshift(ext(pts[0], pts[1]));
    if (endJoin) pts.push(ext(pts[pts.length - 1], pts[pts.length - 2]));
    const s = resample(pts, STEP);
    if (s.length < 2) return;
    const total = s[s.length - 1].d;
    const startD = startJoin ? hw * 0.6 : 0;
    const endD = total - (endJoin ? hw * 0.6 : 0);
    // asfalto di età diversa: un po' più chiaro o più scuro per ogni strada
    const tone = 0.86 + 0.2 * hash2(ri, 1, 71);
    col.setRGB(tone, tone, tone);
    const lift = LIFT[look];
    const base = b.pos.length / 3;
    const cols = [-1, 0, 1];
    for (let i = 0; i < s.length; i++) {
      const prev = s[Math.max(0, i - 1)].p;
      const next = s[Math.min(s.length - 1, i + 1)].p;
      let tx = next[0] - prev[0];
      let tz = next[1] - prev[1];
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      const nx = -tz;
      const nz = tx;
      const [cx, cz] = s[i].p;
      // la segnaletica sfuma negli ultimi metri verso un incrocio
      const d = s[i].d;
      const fadeIn = startJoin ? Math.min(1, Math.max(0, (d - startD - hw) / 6)) : 1;
      const fadeOut = endJoin ? Math.min(1, Math.max(0, (endD - hw - d) / 6)) : 1;
      const fade = Math.min(fadeIn, fadeOut);
      for (const k of cols) {
        const x = cx + nx * hw * k;
        const z = cz + nz * hw * k;
        b.pos.push(x, hf.heightAt(x, z) + lift, z);
        b.road.push(hw * k, d, hw, fade);
        b.col.push(col.r, col.g, col.b);
      }
    }
    for (let i = 0; i + 1 < s.length; i++) {
      const a = base + i * 3;
      const c = a + 3;
      for (let k = 0; k < 2; k++) b.idx.push(a + k, a + k + 1, c + k, a + k + 1, c + k + 1, c + k);
    }
  });

  const group = new THREE.Group();
  group.name = 'roads';
  const asphalt = asphaltTexture();
  const setts = settTexture();
  for (const [look, b] of builders) {
    const g = b.build();
    if (!g) continue;
    const mat = new THREE.MeshLambertMaterial({ map: look === 'porfido' ? setts : asphalt, vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    roadShader(mat, LOOK_CODE[look], look === 'porfido' ? 2 : 4);
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = 'roads';
    group.add(mesh);
  }
  return group.children.length ? group : null;
}

/**
 * Shader della carreggiata: texture ripetuta in coordinate del mondo (niente stiramenti nelle curve),
 * usura (ruote più lucide, rappezzi, bordi sbrecciati) e strisce bianche calcolate in metri.
 */
function roadShader(mat: THREE.MeshLambertMaterial, look: number, tile: number): void {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aRoad;\nvarying vec4 vRoad;\nvarying vec2 vXZ;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvRoad = aRoad;\nvXZ = (modelMatrix * vec4(position, 1.0)).xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec4 vRoad;
varying vec2 vXZ;
float rHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float rNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(rHash(i), rHash(i + vec2(1.0, 0.0)), u.x), mix(rHash(i + vec2(0.0, 1.0)), rHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// striscia larga w centrata in c (coordinate in metri), con bordi antialias
float stripe(float x, float c, float w) {
  float fw = max(fwidth(x), 0.002);
  return 1.0 - smoothstep(w * 0.5 - fw, w * 0.5 + fw, abs(x - c));
}
float dashes(float t, float period, float on) {
  float fw = max(fwidth(t), 0.002);
  float f = fract(t / period) * period;
  return smoothstep(0.0, fw, f) * (1.0 - smoothstep(on - fw, on + fw, f));
}`,
      )
      .replace(
        '#include <map_fragment>',
        `vec4 sampledDiffuseColor = texture2D(map, vXZ / ${tile.toFixed(1)});
diffuseColor *= sampledDiffuseColor;
float s = vRoad.x;
float t = vRoad.y;
float hw = vRoad.z;
float fade = vRoad.w;
float as = abs(s);
// macchie e rappezzi
float patchN = rNoise(vXZ * 0.12);
diffuseColor.rgb *= 0.92 + 0.16 * rNoise(vXZ * 0.5);
diffuseColor.rgb *= mix(1.0, 0.82, smoothstep(0.72, 0.76, patchN));
#if ${look} < 4
// passaggio delle ruote: due fasce per senso di marcia, più lisce e scure
float lane = hw > 3.2 ? hw * 0.5 : hw;
float wheel = exp(-pow((mod(as, lane) - lane * 0.5) / (lane * 0.18), 2.0));
diffuseColor.rgb *= 1.0 - 0.07 * wheel;
// bordo sbrecciato: gli ultimi centimetri tendono alla terra della banchina
float edge = smoothstep(hw - 0.25 - 0.2 * rNoise(vec2(t * 1.3, s)), hw, as);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.39, 0.33), edge * 0.6);
// segnaletica bianca, un po' consumata
float paint = 0.0;
#if ${look} <= 2
paint = max(paint, stripe(as, hw - 0.35, ${look === 0 ? '0.25' : '0.12'}));
#endif
#if ${look} == 1
paint = max(paint, stripe(s, 0.0, 0.12) * dashes(t, 7.5, 3.0));
#endif
#if ${look} == 0
paint = max(paint, stripe(as, hw * 0.5 - 0.15, 0.15) * dashes(t, 16.5, 4.5));
#endif
float wear = 0.65 + 0.35 * rNoise(vXZ * 3.0);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.86, 0.84), paint * fade * wear);
#endif`,
      );
  };
  mat.customProgramCacheKey = () => `road-${look}`;
}
