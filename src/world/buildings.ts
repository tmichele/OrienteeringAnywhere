import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Heightfield } from '../data/elevation';
import { Cover, type AreaFeature, type Feature } from '../data/landcover';
import { hash2 } from './noise';

const WALL_TINTS = [0xe8dcc4, 0xd9c3a0, 0xf0e6d6, 0xc9a98a, 0xe2c9a6, 0xd6d0c4];

/** Estrude le impronte degli edifici in un'unica mesh. */
export function makeBuildings(features: Feature[], hf: Heightfield): THREE.Mesh | null {
  const geos: THREE.BufferGeometry[] = [];
  const color = new THREE.Color();
  let idx = 0;
  for (const f of features) {
    if (f.kind !== 'area' || f.cover !== Cover.BUILDING) continue;
    const b = f as AreaFeature;
    const [outer, ...inner] = b.rings;
    if (!outer || outer.length < 3) continue;
    // impronta: la shape vive nel piano (x, -z); dopo rotateX(-90°) torna su (x, z)
    const shape = new THREE.Shape(outer.map(([x, z]) => new THREE.Vector2(x, -z)));
    for (const h of inner) shape.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
    let base = Infinity;
    for (const [x, z] of outer) base = Math.min(base, hf.heightAt(x, z));
    const height = b.height ?? 6;
    let geo: THREE.BufferGeometry;
    try {
      geo = new THREE.ExtrudeGeometry(shape, { depth: height + 2, bevelEnabled: false });
    } catch {
      continue;
    }
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, base - 2, 0);
    // colore per edificio (attributo per vertice, così basta un materiale)
    color.setHex(WALL_TINTS[Math.floor(hash2(idx++, 17) * WALL_TINTS.length)]);
    const n = geo.attributes.position.count;
    const cols = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) color.toArray(cols, i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    if (geo.index) geo = geo.toNonIndexed();
    geos.push(geo);
  }
  if (!geos.length) return null;
  const merged = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  if (!merged) return null;
  merged.computeVertexNormals();
  const mesh = new THREE.Mesh(merged, new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.name = 'buildings';
  return mesh;
}
