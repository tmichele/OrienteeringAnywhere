import * as THREE from 'three';
import type { Heightfield } from '../data/elevation';
import { Cover, type CoverGrid } from '../data/landcover';
import { farmLot } from '../data/crops';
import { windTime } from './treeModels';
import { vegClass } from './undergrowth';
import { valueNoise } from './noise';

/**
 * Erba vera attorno al giocatore: decine di migliaia di fili (pochi triangoli l'uno) disegnati in un
 * colpo solo. Le posizioni sono fisse in un riquadro che si ripete come una piastrella: nel vertex
 * shader ogni filo va nella copia più vicina alla camera, prende la quota dalla mappa delle altezze,
 * la fittezza dal tipo di suolo e il colore dalla texture del terreno sotto, e si piega col vento.
 * Verso il bordo i fili si abbassano fino a sparire, così non c'è uno stacco.
 */

/** Fittezza dell'erba (0–1) per tipo di suolo. */
function density(c: Cover, wx: number, wz: number, x: number, z: number): number {
  switch (c) {
    case Cover.GRASS:
      return 1;
    case Cover.OPEN:
      return 0.85;
    case Cover.ORCHARD:
      return 0.9;
    case Cover.WETLAND:
      return 0.75;
    case Cover.URBAN:
      // niente erba su cortili e piazzali lastricati (stessa scelta del colore del suolo)
      return valueNoise(wx / 14, wz / 14, 13) > 0.56 ? 0 : 0.45;
    case Cover.SCRUB:
      return 0.6;
    case Cover.FOREST:
      return vegClass(c, x, z) === 0 ? 0.1 : 0.04;
    case Cover.FARMLAND:
      return farmLot(wx, wz).edge ? 1 : 0; // capezzagne erbose; nei campi ci sono le colture
    case Cover.TRACK:
      return 0.12;
    case Cover.ROCK:
      return 0.12;
    default:
      return 0;
  }
}

/** Filo d'erba: largo 5 cm alla base, a punta, alto 1 (scalato nello shader); 7 vertici, 5 triangoli. */
function bladeGeometry(): THREE.InstancedBufferGeometry {
  const pos: number[] = [];
  const levels = [0, 0.35, 0.7];
  for (const y of levels) {
    const w = 0.017 * (1 - y * 0.7);
    pos.push(-w, y, 0, w, y, 0);
  }
  pos.push(0, 1, 0);
  const idx = [0, 1, 3, 0, 3, 2, 2, 3, 5, 2, 5, 4, 4, 5, 6];
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(idx);
  return g;
}

export class GrassField {
  readonly mesh: THREE.Mesh;
  private center = new THREE.Vector2();
  private uniforms: Record<string, THREE.IUniform>;

  /**
   * size: lato del riquadro (m); il raggio dell'erba è la metà. count: numero di fili.
   * groundMap: la texture del terreno (stessa disposizione della griglia), per il colore.
   */
  constructor(hf: Heightfield, grid: CoverGrid, groundMap: THREE.Texture, count: number, size: number) {
    const geo = bladeGeometry();
    // posizione nel riquadro, altezza, angolo e soglia di fittezza casuali
    const off = new Float32Array(count * 4);
    let s = 1234567;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < count; i++) {
      off[i * 4] = rnd() * size;
      off[i * 4 + 1] = rnd() * size;
      off[i * 4 + 2] = rnd();
      off[i * 4 + 3] = rnd();
    }
    geo.setAttribute('aBlade', new THREE.InstancedBufferAttribute(off, 4));
    geo.instanceCount = count;

    // quote del terreno (letta a mano con texelFetch e interpolata) e fittezza per cella
    const hTex = new THREE.DataTexture(hf.heights, hf.n, hf.n, THREE.RedFormat, THREE.FloatType);
    hTex.needsUpdate = true;
    const n = grid.size;
    const dens = new Uint8Array(n * n);
    for (let r = 0; r < n; r++)
      for (let c = 0; c < n; c++) {
        const wx = c * grid.cell;
        const wz = r * grid.cell;
        dens[r * n + c] = Math.round(255 * density(grid.data[r * n + c] as Cover, wx, wz, wx - grid.half, wz - grid.half));
      }
    const dTex = new THREE.DataTexture(dens, n, n, THREE.RedFormat, THREE.UnsignedByteType);
    dTex.magFilter = dTex.minFilter = THREE.LinearFilter;
    dTex.needsUpdate = true;

    this.uniforms = {
      uCenter: { value: this.center },
      uSize: { value: size },
      uHeights: { value: hTex },
      uHN: { value: hf.n },
      uHHalf: { value: hf.half },
      uDens: { value: dTex },
      uGround: { value: groundMap },
      uGHalf: { value: grid.half },
      uWind: windTime,
    };
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.uniforms);
      sh.vertexShader = sh.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
attribute vec4 aBlade;
uniform vec2 uCenter;
uniform float uSize;
uniform sampler2D uHeights;
uniform float uHN;
uniform float uHHalf;
uniform sampler2D uDens;
uniform sampler2D uGround;
uniform float uGHalf;
uniform float uWind;
varying vec3 vGrass;
float hAt(vec2 p) {
  vec2 g = clamp((p + uHHalf) / (2.0 * uHHalf) * (uHN - 1.0), vec2(0.0), vec2(uHN - 1.001));
  ivec2 i = ivec2(floor(g));
  vec2 f = fract(g);
  float a = texelFetch(uHeights, i, 0).r;
  float b = texelFetch(uHeights, i + ivec2(1, 0), 0).r;
  float c = texelFetch(uHeights, i + ivec2(0, 1), 0).r;
  float d = texelFetch(uHeights, i + ivec2(1, 1), 0).r;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}`,
        )
        .replace(
          '#include <beginnormal_vertex>',
          `// il filo va nella copia del riquadro più vicina alla camera
vec2 bp = aBlade.xy + uSize * floor((uCenter - aBlade.xy) / uSize + 0.5);
float ang = aBlade.w * 43.98;
vec3 objectNormal = normalize(vec3(sin(ang) * 0.35, 1.0, cos(ang) * 0.35));
#ifdef USE_TANGENT
vec3 objectTangent = vec3(1.0, 0.0, 0.0);
#endif`,
        )
        .replace(
          '#include <begin_vertex>',
          `vec2 gUv = (bp + uGHalf) / (2.0 * uGHalf);
float dens = texture2D(uDens, gUv).r;
float r = length(bp - uCenter) / (uSize * 0.5);
// i fili oltre la fittezza del suolo e quelli verso il bordo si abbassano fino a sparire
float keep = step(aBlade.w, dens) * (1.0 - smoothstep(0.65, 1.0, r));
float h = (0.18 + 0.34 * aBlade.z) * keep * (0.75 + 0.5 * dens);
vec3 transformed = vec3(position.x * (0.8 + 0.6 * aBlade.z), position.y * h, 0.0);
// piega naturale e vento (più forte in punta)
float tip = position.y * position.y;
float gust = sin(uWind * 1.6 + bp.x * 0.21 + bp.y * 0.17) * 0.5 + sin(uWind * 2.9 + bp.x * 0.7) * 0.25;
transformed.z += tip * h * (0.25 + 0.35 * aBlade.z);
float ca = cos(ang), sa = sin(ang);
transformed = vec3(transformed.x * ca + transformed.z * sa, transformed.y, -transformed.x * sa + transformed.z * ca);
transformed.x += tip * h * gust * 0.35;
transformed.z += tip * h * gust * 0.2;
transformed += vec3(bp.x, hAt(bp) - 0.02, bp.y);
// colore: quello del terreno sotto, scuro alla base e più chiaro e giallino in punta
vec3 gc = texture2D(uGround, vec2(gUv.x, 1.0 - gUv.y)).rgb;
// sotto il bosco il suolo è lettiera marrone: l'erba resta comunque verde
float lum = dot(gc, vec3(0.3, 0.55, 0.15));
float sat = max(gc.r, max(gc.g, gc.b)) - min(gc.r, min(gc.g, gc.b));
gc = mix(gc, vec3(0.62, 0.95, 0.32) * lum * 1.15, clamp((gc.r - gc.g) * 6.0 + 0.25 + (1.0 - smoothstep(0.02, 0.1, sat)) * 0.6, 0.25, 0.9));
vGrass = gc * mix(0.68, 1.22, position.y) * (0.82 + 0.36 * fract(aBlade.z * 7.3));
vGrass = mix(vGrass, vGrass * vec3(1.12, 1.08, 0.8), position.y * fract(aBlade.w * 5.1) * 0.6);`,
        );
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGrass;')
        .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= vGrass;')
        // fili sottili visti da dietro: la normale resta verso l'alto (non si capovolge), niente fili neri
        .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''));
    };
    mat.customProgramCacheKey = () => 'grass-field';
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.name = 'grass';
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
  }

  /** Centro del prato d'erba: la camera. */
  update(x: number, z: number): void {
    this.center.set(x, z);
  }
}
