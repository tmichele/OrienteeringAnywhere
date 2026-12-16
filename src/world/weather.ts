import * as THREE from 'three';
import { rng } from './noise';

/**
 * Meteo: nuvole che passano spinte dal vento, con le loro ombre che scorrono sul terreno.
 *
 * Una sola texture di rumore (ripetibile, con valori distribuiti uniformemente) descrive la
 * densità delle nuvole. La stessa funzione è usata in tre posti, così tutto resta coerente:
 *  - nel cielo, per disegnare le nuvole;
 *  - nei materiali del mondo, per le ombre delle nuvole sul terreno, gli alberi, le case;
 *  - in JavaScript, per sapere se il giocatore è all'ombra e regolare luce del sole e cielo.
 */

export interface WeatherPreset {
  name: string;
  /** Frazione di cielo coperta. */
  coverage: number;
}

export const PRESETS: WeatherPreset[] = [
  { name: 'sereno', coverage: 0.1 },
  { name: 'poco nuvoloso', coverage: 0.3 },
  { name: 'variabile', coverage: 0.5 },
  { name: 'nuvoloso', coverage: 0.7 },
];
/** Probabilità dei preset: il più delle volte il sole va e viene. */
const WEIGHTS = [0.15, 0.3, 0.38, 0.17];

export const NOISE_SIZE = 256;
/** Lato (m) della tessera di rumore nel mondo. */
export const CLOUD_TILE = 9000;
/** Ampiezza della sfumatura dei bordi delle nuvole, in unità di rumore. */
const EDGE = 0.09;
/** Luce ambiente rispetto a quella del sole (per il rapporto tra zone in ombra e al sole). */
const AMBIENT = 0.6;
/** Quanto la nuvola attenua il sole diretto. */
const DIM = 0.8;

/** Sfoca con raggio r una griglia quadrata ripetibile (box blur separabile, bordi avvolti). */
function blurWrap(src: Float32Array, n: number, r: number): Float32Array {
  const tmp = new Float32Array(n * n);
  const out = new Float32Array(n * n);
  const w = 2 * r + 1;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += src[y * n + ((x + k + n) % n)];
      tmp[y * n + x] = s / w;
    }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += tmp[((y + k + n) % n) * n + x];
      out[y * n + x] = s / w;
    }
  return out;
}

/**
 * Rumore ripetibile a più scale, equalizzato: i valori sono distribuiti uniformemente in [0, 1],
 * così la soglia 1 - copertura dà proprio quella frazione di cielo coperto.
 */
export function makeCloudNoise(seed = 11, n = NOISE_SIZE): Float32Array {
  const rand = rng(seed);
  const octave = (r: number, passes: number) => {
    let a: Float32Array = new Float32Array(n * n);
    for (let i = 0; i < a.length; i++) a[i] = rand();
    for (let p = 0; p < passes; p++) a = blurWrap(a, n, r);
    return a;
  };
  const big = octave(7, 3);
  const mid = octave(3, 3);
  const small = octave(1, 2);
  const sum = new Float32Array(n * n);
  for (let i = 0; i < sum.length; i++) sum[i] = big[i] + 0.3 * mid[i] + 0.05 * small[i];
  // equalizzazione: valore = rango / totale
  const idx = Array.from(sum.keys()).sort((a, b) => sum[a] - sum[b]);
  const out = new Float32Array(n * n);
  idx.forEach((k, r) => (out[k] = (r + 0.5) / idx.length));
  return out;
}

/** Campionamento bilineare con ripetizione, identico a quello della GPU (texel centrati). */
export function sampleWrap(data: Float32Array, n: number, u: number, v: number): number {
  const x = u * n - 0.5;
  const y = v * n - 0.5;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const at = (i: number, j: number) => data[(((j % n) + n) % n) * n + (((i % n) + n) % n)];
  const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * fx;
  const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * fx;
  return a + (b - a) * fy;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Densità della nuvola (0 = cielo libero, 1 = nuvola) in un punto dello strato di nuvole. */
export function cloudDensity(noise: Float32Array, coverage: number, x: number, z: number, offX = 0, offZ = 0): number {
  const n = sampleWrap(noise, NOISE_SIZE, (x - offX) / CLOUD_TILE, (z - offZ) / CLOUD_TILE);
  const t = 1 - coverage;
  return smooth(t - EDGE, t + EDGE, n);
}

/** Intensità relativa della luce (ambiente + sole attenuato) data la densità della nuvola sopra. */
export function lightLevel(density: number): number {
  return AMBIENT + 1 - DIM * density;
}

const GLSL = `
uniform sampler2D cloudTex;
uniform vec2 cloudOffset;
uniform vec2 cloudShift;
uniform float cloudCov;
uniform float cloudRef;
varying vec2 vCloudXZ;
float cloudDensity(vec2 p) {
  float n = texture2D(cloudTex, (p - cloudOffset) / ${CLOUD_TILE.toFixed(1)}).r;
  float t = 1.0 - cloudCov;
  return smoothstep(t - ${EDGE}, t + ${EDGE}, n);
}`;

const VERT_PARS = 'varying vec2 vCloudXZ;';
const VERT = `
{
  vec4 cloudWP = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  cloudWP = instanceMatrix * cloudWP;
  #endif
  vCloudXZ = (modelMatrix * cloudWP).xz;
}`;

/**
 * Un solo oggetto per tutto il gioco: le uniform sono condivise dai materiali già compilati,
 * a ogni partita reset() sceglie un nuovo tempo atmosferico.
 */
export class Weather {
  preset: WeatherPreset = PRESETS[0];
  /** Direzione da cui soffia il vento (le nuvole vanno nel verso opposto). */
  windFrom: [number, number] = [1, 0];
  windSpeed = 8;
  private noise: Float32Array;
  private readonly data: Uint8Array;
  private readonly tex: THREE.DataTexture;
  private readonly uniforms: Record<string, THREE.IUniform>;
  readonly cloudLayer: THREE.Mesh;
  readonly sun: THREE.Sprite;
  private readonly sunDir: THREE.Vector3;
  private readonly cloudMat: THREE.MeshBasicMaterial;
  private cloudY = 1500;
  /** Densità della nuvola sopra il giocatore, smussata. */
  shade = 0;

  constructor(sunPos: THREE.Vector3) {
    this.sunDir = sunPos.clone().normalize();
    this.noise = new Float32Array(NOISE_SIZE * NOISE_SIZE);
    this.data = new Uint8Array(NOISE_SIZE * NOISE_SIZE);
    this.tex = new THREE.DataTexture(this.data, NOISE_SIZE, NOISE_SIZE, THREE.RedFormat, THREE.UnsignedByteType);
    this.tex.wrapS = this.tex.wrapT = THREE.RepeatWrapping;
    this.tex.magFilter = this.tex.minFilter = THREE.LinearFilter;
    this.uniforms = {
      cloudTex: { value: this.tex },
      cloudOffset: { value: new THREE.Vector2() },
      cloudShift: { value: new THREE.Vector2() },
      cloudCov: { value: 0 },
      cloudRef: { value: 1 },
    };

    // strato di nuvole
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide });
    this.cloudMat = mat;
    this.patchMaterial(mat, `
float cd = cloudDensity(vCloudXZ);
float far = 1.0 - smoothstep(5000.0, 15000.0, length(vCloudXZ - cameraPosition.xz));
diffuseColor.a *= cd * far * 0.92;
outgoingLight *= mix(1.0, 0.78, cd * cd);
#include <opaque_fragment>`);
    this.cloudLayer = new THREE.Mesh(new THREE.PlaneGeometry(40000, 40000).rotateX(-Math.PI / 2), mat);
    this.cloudLayer.renderOrder = 2;
    this.cloudLayer.frustumCulled = false;

    // disco del sole, coperto dalle nuvole
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,245,1)');
    grad.addColorStop(0.18, 'rgba(255,252,230,1)');
    grad.addColorStop(0.32, 'rgba(255,240,200,0.45)');
    grad.addColorStop(1, 'rgba(255,230,180,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    this.sun = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), fog: false, depthWrite: false, transparent: true }),
    );
    this.sun.renderOrder = 1;
  }

  /** Nuovo tempo atmosferico: preset, vento e forma delle nuvole. groundMax = quota massima dell'area. */
  reset(seed: number, groundMax: number): void {
    const rand = rng(seed);
    let r = rand();
    let i = 0;
    while (i < WEIGHTS.length - 1 && r > WEIGHTS[i]) r -= WEIGHTS[i++];
    this.preset = PRESETS[i];
    const a = rand() * Math.PI * 2;
    this.windFrom = [Math.cos(a), Math.sin(a)];
    this.windSpeed = 6 + rand() * 7;
    // il JS usa gli stessi valori quantizzati della texture
    const raw = makeCloudNoise(seed);
    for (let k = 0; k < raw.length; k++) {
      this.data[k] = Math.round(raw[k] * 255);
      this.noise[k] = this.data[k] / 255;
    }
    this.tex.needsUpdate = true;
    this.cloudY = groundMax + 1300;
    this.cloudLayer.position.y = this.cloudY;
    // ombra a terra: la nuvola che copre il sole sta nel punto p + h * (sole.xz / sole.y)
    const h = this.cloudY - groundMax * 0.5;
    (this.uniforms.cloudShift.value as THREE.Vector2).set((this.sunDir.x / this.sunDir.y) * h, (this.sunDir.z / this.sunDir.y) * h);
    this.uniforms.cloudCov.value = this.preset.coverage;
    this.cloudMat.color.set(0xffffff).lerp(new THREE.Color(0xb4bac2), this.preset.coverage * 0.8);
    this.shade = -1; // forza il calcolo immediato al primo update
  }

  /** Aggiunge le ombre delle nuvole a un materiale illuminato del mondo. */
  shadeMaterial(mat: THREE.Material): void {
    if (mat.userData.clouds) return;
    mat.userData.clouds = true;
    this.patchMaterial(mat, `
float cl = (${(AMBIENT + 1).toFixed(2)} - ${DIM.toFixed(2)} * cloudDensity(vCloudXZ + cloudShift)) / cloudRef;
outgoingLight *= cl;
#include <opaque_fragment>`);
  }

  private patchMaterial(mat: THREE.Material, fragment: string): void {
    const prev = mat.onBeforeCompile;
    const prevKey = mat.customProgramCacheKey();
    const uniforms = this.uniforms;
    mat.onBeforeCompile = (s, r) => {
      prev.call(mat, s, r);
      Object.assign(s.uniforms, uniforms);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
        .replace('#include <project_vertex>', `#include <project_vertex>\n${VERT}`);
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\n${GLSL}`)
        .replace('#include <opaque_fragment>', fragment);
    };
    mat.customProgramCacheKey = () => `${prevKey}|clouds:${fragment.length}`;
    mat.needsUpdate = true;
  }

  /** Densità della nuvola che fa ombra nel punto (x, z) a terra, all'istante corrente. */
  shadowAt(x: number, z: number): number {
    const o = this.uniforms.cloudOffset.value as THREE.Vector2;
    const s = this.uniforms.cloudShift.value as THREE.Vector2;
    return cloudDensity(this.noise, this.preset.coverage, x + s.x, z + s.y, o.x, o.y);
  }

  /**
   * Avanza il vento e calcola la luce nel punto del giocatore.
   * Restituisce quanto è coperto il sole lì (0 = pieno sole, 1 = all'ombra di una nuvola).
   */
  update(time: number, dt: number, x: number, z: number, cam: THREE.Vector3): number {
    const o = this.uniforms.cloudOffset.value as THREE.Vector2;
    o.set(-this.windFrom[0] * this.windSpeed * time, -this.windFrom[1] * this.windSpeed * time);
    // la luce cambia in un paio di secondi quando il bordo della nuvola passa
    const target = this.shadowAt(x, z);
    this.shade = this.shade < 0 ? target : this.shade + (target - this.shade) * Math.min(1, dt * 1.5);
    this.uniforms.cloudRef.value = lightLevel(this.shade);
    // sopra le nuvole (caduta, vista finale) lo strato sparisce, per non coprire la mappa
    this.cloudLayer.visible = cam.y < this.cloudY - 150;
    this.sun.position.copy(cam).addScaledVector(this.sunDir, 9000);
    this.sun.scale.setScalar(900);
    (this.sun.material as THREE.SpriteMaterial).opacity = 1 - 0.85 * this.shade;
    return this.shade;
  }

  /** Da dove viene il vento, a parole. */
  windName(): string {
    const [x, z] = this.windFrom;
    const ang = Math.atan2(x, -z);
    const names = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ovest', 'ovest', 'nord-ovest'];
    return names[(((Math.round((ang / (Math.PI * 2)) * 8)) % 8) + 8) % 8];
  }

}
