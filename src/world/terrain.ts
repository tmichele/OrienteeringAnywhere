import * as THREE from 'three';
import type { Heightfield } from '../data/elevation';
import { COVER_INFO, Cover, type CoverGrid } from '../data/landcover';
import { valueNoise } from './noise';

/** Texture del suolo: un texel per cella della griglia, colore del tipo di suolo con variazioni. */
export function makeGroundTexture(grid: CoverGrid): THREE.CanvasTexture {
  const n = grid.size;
  const canvas = document.createElement('canvas');
  canvas.width = n;
  canvas.height = n;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(n, n);
  const px = img.data;
  const scale = grid.cell; // metri per texel
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const cover = grid.data[r * n + c] as Cover;
      const [cr, cg, cb] = COVER_INFO[cover].color;
      const wx = c * scale;
      const wz = r * scale;
      // macchie larghe (decine di metri) + grana fine
      let k = 0.86 + 0.18 * valueNoise(wx / 40, wz / 40, 1) + 0.1 * valueNoise(wx / 6, wz / 6, 2);
      if (cover === Cover.WATER) k = 0.95 + 0.08 * valueNoise(wx / 25, wz / 25, 3);
      if (cover === Cover.ROAD) k = 0.97 + 0.04 * valueNoise(wx / 3, wz / 3, 4);
      // campi coltivati: tinte diverse a "lotti" di ~80 m
      let tr = 1;
      let tg = 1;
      if (cover === Cover.FARMLAND) {
        const lot = valueNoise(Math.floor(wx / 80), Math.floor(wz / 80), 5);
        tr = 0.88 + 0.28 * lot;
        tg = 0.95 + 0.1 * (1 - lot);
      }
      const o = (r * n + c) * 4;
      px[o] = Math.min(255, cr * k * tr);
      px[o + 1] = Math.min(255, cg * k * tg);
      px[o + 2] = Math.min(255, cb * k);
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

/** Aggiunge al materiale una grana fine procedurale (visibile solo da vicino). */
function addDetailNoise(mat: THREE.Material): void {
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWPos;
float dHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float dNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(dHash(i), dHash(i + vec2(1.0, 0.0)), u.x), mix(dHash(i + vec2(0.0, 1.0)), dHash(i + vec2(1.0, 1.0)), u.x), u.y);
}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
float dd = length(vWPos - cameraPosition);
float grain = dNoise(vWPos.xz * 2.1) * 0.6 + dNoise(vWPos.xz * 7.3) * 0.4;
diffuseColor.rgb *= mix(0.78 + 0.44 * grain, 1.0, smoothstep(30.0, 140.0, dd));`,
      );
  };
}

export function makeTerrainMesh(hf: Heightfield, grid: CoverGrid): THREE.Mesh {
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
  addDetailNoise(mat);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'terrain';
  return mesh;
}
