import * as THREE from 'three';
import type { Heightfield } from '../data/elevation';
import { Cover, isWater, type CoverGrid } from '../data/landcover';
import { hash2, valueNoise } from './noise';
import { CROPS, farmLot } from '../data/crops';
import { groundDetailTexture } from './textures';

type RGB = [number, number, number];

const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);
const N = (x: number, z: number, scale: number, seed: number) => valueNoise(x / scale, z / scale, seed);

/** Colore di un texel del suolo nella posizione (wx, wz) in metri dall'angolo nord-ovest. */
export function groundColor(cover: Cover, wx: number, wz: number, cx: number, cz: number): RGB {
  const grain = 0.92 + 0.16 * hash2(cx, cz, 9);
  let c: RGB;
  switch (cover) {
    case Cover.GRASS: {
      c = mix([98, 136, 62], [138, 156, 80], N(wx, wz, 18, 1));
      c = mix(c, [168, 164, 96], clamp01((N(wx, wz, 70, 2) - 0.68) * 4)); // chiazze secche
      const f = hash2(cx, cz, 3);
      if (f < 0.006) c = f < 0.002 ? [236, 234, 220] : f < 0.004 ? [232, 206, 72] : [176, 134, 196]; // fiori
      break;
    }
    case Cover.OPEN:
      c = mix([112, 136, 70], [152, 152, 90], N(wx, wz, 22, 4));
      c = mix(c, [126, 110, 76], clamp01((N(wx, wz, 9, 5) - 0.72) * 3)); // terra nuda
      break;
    case Cover.FARMLAND: {
      // appezzamenti con coltura e direzione dei filari propri (vedi farmLot: le piante 3D seguono la stessa scelta)
      const lot = farmLot(wx, wz);
      if (lot.edge) {
        c = [104, 132, 62]; // capezzagna erbosa
        break;
      }
      const crop = CROPS[lot.crop];
      const along = lot.alongX ? wx : wz;
      const s = Math.sin((2 * Math.PI * along) / crop.period);
      c = crop.color.map((k) => k * (1 - crop.rows + crop.rows * s) * (0.94 + 0.12 * N(wx, wz, 30, 11))) as RGB;
      break;
    }
    case Cover.ORCHARD: {
      const s = Math.sin((2 * Math.PI * wx) / 5);
      c = mix([118, 146, 70], [92, 112, 58], clamp01(s * 0.5 + 0.5) * 0.6);
      break;
    }
    case Cover.URBAN: {
      // giardini e prati con cortili, vialetti e piazzali
      const paved = N(wx, wz, 14, 13);
      c = mix([112, 146, 70], [136, 156, 84], N(wx, wz, 9, 12));
      if (paved > 0.58) c = mix(c, mix([160, 156, 148], [128, 126, 122], N(wx, wz, 5, 29)), clamp01((paved - 0.58) * 8));
      break;
    }
    case Cover.SCRUB:
      c = mix([92, 116, 60], [122, 112, 72], N(wx, wz, 7, 14));
      c = mix(c, [64, 84, 44], clamp01((N(wx, wz, 3, 15) - 0.55) * 3));
      break;
    case Cover.FOREST:
      // lettiera marrone e muschio verde
      c = mix([98, 80, 54], [68, 90, 46], N(wx, wz, 9, 16));
      c = mix(c, [118, 96, 62], clamp01((N(wx, wz, 35, 17) - 0.6) * 2.5));
      if (hash2(cx, cz, 18) < 0.05) c = mix(c, [52, 58, 36], 0.6);
      break;
    case Cover.ROCK:
      c = mix([158, 152, 142], [124, 118, 110], N(wx, wz, 6, 19));
      if (N(wx, wz, 2.5, 20) > 0.78) c = mix(c, [88, 84, 80], 0.6); // crepe
      break;
    case Cover.SNOW:
      c = mix([238, 242, 247], [214, 224, 236], N(wx, wz, 20, 21));
      break;
    case Cover.WETLAND:
      c = mix([88, 118, 80], [110, 128, 76], N(wx, wz, 10, 22));
      if (N(wx, wz, 8, 23) > 0.7) c = [72, 100, 104]; // pozze
      break;
    case Cover.WATER:
    case Cover.STREAM:
      c = mix([46, 86, 112], [60, 104, 128], N(wx, wz, 25, 24));
      break;
    case Cover.ROAD:
      // sotto le carreggiate pavimentate (che hanno la loro geometria) resta la banchina di ghiaino;
      // le strade bianche sono tutte così
      c = mix([138, 130, 112], [118, 112, 98], N(wx, wz, 4, 25));
      break;
    case Cover.TRACK:
      c = mix([160, 138, 102], [140, 128, 92], N(wx, wz, 5, 26));
      break;
    case Cover.PATH:
      c = mix([146, 124, 92], [124, 110, 80], N(wx, wz, 4, 27));
      break;
    case Cover.CLIFF:
      c = mix([112, 106, 100], [90, 86, 82], N(wx, wz, 3, 28));
      break;
    default:
      c = [120, 110, 104];
  }
  return [c[0] * grain, c[1] * grain, c[2] * grain];
}

/** Texture del suolo: un texel per cella della griglia. */
export function makeGroundTexture(grid: CoverGrid): THREE.CanvasTexture {
  const n = grid.size;
  const canvas = document.createElement('canvas');
  canvas.width = n;
  canvas.height = n;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(n, n);
  const px = img.data;
  const scale = grid.cell;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const [cr, cg, cb] = groundColor(grid.data[r * n + c] as Cover, c * scale, r * scale, c, r);
      const o = (r * n + c) * 4;
      px[o] = Math.min(255, cr);
      px[o + 1] = Math.min(255, cg);
      px[o + 2] = Math.min(255, cb);
      px[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  return tex;
}

/** Maschera dell'acqua (1 = acqua), stessa disposizione della griglia; si campiona con v capovolta. */
function makeWaterMask(grid: CoverGrid): THREE.DataTexture {
  const n = grid.size;
  const data = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) if (isWater(grid.data[i] as Cover)) data[i] = 255;
  const tex = new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Classe di grana del suolo per ogni cella (0 erba, 1 lettiera, 2 ghiaia, 3 asfalto, 4 terra, 6 niente). */
export function detailClass(c: Cover): number {
  switch (c) {
    case Cover.FOREST:
    case Cover.SCRUB:
      return 1;
    case Cover.TRACK:
    case Cover.PATH:
    case Cover.ROCK:
    case Cover.CLIFF:
    case Cover.ROAD:
      return 2;
    case Cover.FARMLAND:
      return 4;
    case Cover.WATER:
    case Cover.STREAM:
    case Cover.SNOW:
      return 6;
    default:
      return 0;
  }
}

function makeClassTexture(grid: CoverGrid): THREE.DataTexture {
  const n = grid.size;
  const data = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) data[i] = detailClass(grid.data[i] as Cover) * 40;
  const tex = new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Uniform condivisa per l'animazione dell'acqua. */
export const waterTime = { value: 0 };

const NOISE_GLSL = `
varying vec3 vWPos;
float dHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float dNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(dHash(i), dHash(i + vec2(1.0, 0.0)), u.x), mix(dHash(i + vec2(0.0, 1.0)), dHash(i + vec2(1.0, 1.0)), u.x), u.y);
}`;

/** Grana fine procedurale (da vicino) e acqua con riflesso del cielo e increspature. */
function enhanceTerrainMaterial(mat: THREE.MeshLambertMaterial, water: THREE.Texture, cls: THREE.Texture): void {
  mat.onBeforeCompile = (s) => {
    s.uniforms.uTime = waterTime;
    s.uniforms.uWater = { value: water };
    s.uniforms.uClass = { value: cls };
    for (let k = 0; k < 5; k++) s.uniforms[`uD${k}`] = { value: groundDetailTexture(k as 0 | 1 | 2 | 3 | 4) };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying float vUp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvUp = normalize(mat3(modelMatrix) * objectNormal).y;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying float vUp;\nuniform float uTime;\nuniform sampler2D uWater;\nuniform sampler2D uClass;\nuniform sampler2D uD0, uD1, uD2, uD3, uD4;\n${NOISE_GLSL}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
float dd = length(vWPos - cameraPosition);
// grana del suolo da vicino: fili d'erba, foglie secche, ghiaia, asfalto, zolle (sfuma con la distanza)
float cls = floor(texture2D(uClass, vec2(vMapUv.x, 1.0 - vMapUv.y)).r * 6.375 + 0.5);
vec2 gp = vWPos.xz;
float det = 0.5;
if (cls < 0.5) det = texture2D(uD0, gp / 1.7).r * 0.65 + texture2D(uD0, gp / 6.3 + 0.37).r * 0.35;
else if (cls < 1.5) det = texture2D(uD1, gp / 2.2).r * 0.7 + texture2D(uD1, gp / 7.9 + 0.21).r * 0.3;
else if (cls < 2.5) det = texture2D(uD2, gp / 1.4).r * 0.7 + texture2D(uD2, gp / 5.1 + 0.6).r * 0.3;
else if (cls < 3.5) det = texture2D(uD3, gp / 2.6).r;
else if (cls < 4.5) det = texture2D(uD4, gp / 2.0).r * 0.7 + texture2D(uD4, gp / 7.0 + 0.4).r * 0.3;
float nearD = 1.0 - smoothstep(20.0, 150.0, dd);
diffuseColor.rgb *= 1.0 + (det - 0.5) * 1.5 * nearD;
// variazioni ampie, a tutte le distanze: il suolo non è mai una tinta unita
float macro = dNoise(gp * 0.045) * 0.6 + dNoise(gp * 0.17) * 0.4;
diffuseColor.rgb *= 0.9 + 0.2 * macro;
if (cls < 0.5) {
  // prati: chiazze più secche e giallastre e altre più fitte e scure, a più scale
  float lumG = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));
  float dry = smoothstep(0.55, 0.85, dNoise(gp * 0.021 + 3.7) * 0.7 + dNoise(gp * 0.09) * 0.3);
  float lush = smoothstep(0.6, 0.9, dNoise(gp * 0.06 + 8.1) * 0.6 + dNoise(gp * 0.25) * 0.4);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.25, 1.12, 0.62) * lumG, dry * 0.45);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.8, 0.92, 0.75), lush * 0.5);
}
// pendii ripidi: terra e roccia affiorano tra l'erba e la lettiera
float steep = smoothstep(0.88, 0.68, vUp) * (0.55 + 0.45 * dNoise(gp * 0.3));
if (cls < 1.5) diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.34, 0.27, 0.19), vec3(0.45, 0.43, 0.4), dNoise(gp * 0.12)), steep * 0.75);`,
      )
      .replace(
        '#include <opaque_fragment>',
        `float wm = texture2D(uWater, vec2(vMapUv.x, 1.0 - vMapUv.y)).r;
if (wm > 0.02) {
  vec3 V = normalize(cameraPosition - vWPos);
  float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 3.0);
  vec2 q = vWPos.xz;
  float rip = dNoise(q * 0.45 + vec2(uTime * 0.7, uTime * 0.45)) * 0.5 + dNoise(q * 1.3 - vec2(uTime * 0.55, -uTime * 0.35)) * 0.5;
  vec3 deep = vec3(0.035, 0.09, 0.13);
  vec3 sky = vec3(0.50, 0.63, 0.75);
  vec3 wcol = mix(deep, sky, clamp(0.18 + 0.7 * fres + (rip - 0.5) * 0.3, 0.0, 1.0));
  wcol += smoothstep(0.8, 0.95, rip) * (0.15 + 0.5 * fres) * vec3(0.9, 0.9, 0.85);
  outgoingLight = mix(outgoingLight, wcol, smoothstep(0.02, 0.5, wm));
}
#include <opaque_fragment>`,
      );
  };
}

/** water: le sole acque, così sotto i ponti si vede scorrere il fiume. */
export function makeTerrainMesh(hf: Heightfield, grid: CoverGrid, water: CoverGrid = grid): THREE.Mesh {
  const n = hf.n;
  const geo = new THREE.PlaneGeometry(2 * hf.half, 2 * hf.half, n - 1, n - 1);
  geo.rotateX(-Math.PI / 2);
  // dopo la rotazione il vertice k = i * n + j ha x = -half + j*cell, z = -half + i*cell
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let k = 0; k < pos.count; k++) pos.setY(k, hf.heights[k]);
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const mat = new THREE.MeshLambertMaterial({ map: makeGroundTexture(grid) });
  enhanceTerrainMaterial(mat, makeWaterMask(water), makeClassTexture(grid));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'terrain';
  // bordo che scende sotto il terreno: copre eventuali fessure col terreno lontano
  mesh.add(makeSkirt(hf));
  return mesh;
}

function makeSkirt(hf: Heightfield): THREE.Mesh {
  const n = hf.n;
  const h = hf.half;
  const pts: THREE.Vector3[] = [];
  const edge = (j: number, i: number) => new THREE.Vector3(-h + j * hf.cell, hf.get(j, i), -h + i * hf.cell);
  for (let j = 0; j < n; j++) pts.push(edge(j, 0));
  for (let i = 1; i < n; i++) pts.push(edge(n - 1, i));
  for (let j = n - 2; j >= 0; j--) pts.push(edge(j, n - 1));
  for (let i = n - 2; i >= 0; i--) pts.push(edge(0, i));
  const pos: number[] = [];
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k];
    const b = pts[k + 1];
    const a2 = [a.x, a.y - 60, a.z];
    const b2 = [b.x, b.y - 60, b.z];
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, ...b2, a.x, a.y, a.z, ...b2, ...a2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0x4e5a36, side: THREE.DoubleSide }));
}

/** Colore del terreno lontano in base a quota e pendenza (senza dati di suolo). */
export function farColor(h: number, slope: number, noise: number): RGB {
  let c: RGB;
  if (h > 2700) c = [232, 236, 242];
  else if (h > 2100) c = mix([138, 132, 124], [232, 236, 242], clamp01((h - 2500) / 200));
  else if (h > 1700) c = mix([118, 136, 78], [138, 132, 124], clamp01((h - 1900) / 200 + slope * 1.5));
  else {
    // pianura coltivata, colline e versanti boscosi
    const wooded = clamp01((slope - 0.06) * 8 + (h - 350) / 400);
    c = mix(mix([150, 152, 92], [124, 146, 76], noise), [62, 82, 44], wooded);
  }
  return c;
}

/**
 * Terreno dei dintorni a bassa risoluzione. Le celle coperte dal terreno di dettaglio vengono omesse;
 * nei vertici sotto il terreno di dettaglio la quota viene presa da quello (un po' più in basso),
 * così i due si raccordano senza gradini.
 */
export function makeFarTerrain(far: Heightfield, hf: Heightfield): THREE.Mesh {
  const n = far.n;
  const inner = hf.half;
  const pos = new Float32Array(n * n * 3);
  const col = new Float32Array(n * n * 3);
  const color = new THREE.Color();
  const inside = (x: number, z: number) => Math.abs(x) <= inner && Math.abs(z) <= inner;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const k = i * n + j;
      const x = -far.half + j * far.cell;
      const z = -far.half + i * far.cell;
      let y = far.get(j, i);
      if (inside(x, z)) y = hf.heightAt(x, z) - 3;
      const sx = (far.get(j + 1, i) - far.get(j - 1, i)) / (2 * far.cell);
      const sz = (far.get(j, i + 1) - far.get(j, i - 1)) / (2 * far.cell);
      const [r, g, b] = farColor(y, Math.hypot(sx, sz), valueNoise(x / 900, z / 900, 31));
      color.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
      pos.set([x, y, z], k * 3);
      col.set([color.r, color.g, color.b], k * 3);
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < n - 1; j++) {
      const x0 = -far.half + j * far.cell;
      const z0 = -far.half + i * far.cell;
      const covered = inside(x0, z0) && inside(x0 + far.cell, z0 + far.cell);
      if (covered) continue;
      const a = i * n + j;
      const b = a + n;
      // stessa orientazione dei triangoli di PlaneGeometry (normali verso l'alto)
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.name = 'far-terrain';
  return mesh;
}
