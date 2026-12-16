import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { VehicleKind } from '../game/vehicles';

/**
 * Modelli low-poly di bicicletta (stile bike sharing, con cestino) e monopattino elettrico.
 * L'avanti è verso -z, come la visuale con yaw = 0; l'origine è a terra, al centro del mezzo.
 */

type V3 = [number, number, number];

function tube(a: V3, b: V3, r: number, seg = 6): THREE.BufferGeometry {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const dir = vb.clone().sub(va);
  const g = new THREE.CylinderGeometry(r, r, dir.length(), seg, 1);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  const m = va.add(vb).multiplyScalar(0.5);
  return g.translate(m.x, m.y, m.z);
}

function wheel(r: number, t: number, z: number): THREE.BufferGeometry {
  return new THREE.TorusGeometry(r - t, t, 6, 18).rotateY(Math.PI / 2).translate(0, r, z);
}

function paint(parts: [THREE.BufferGeometry, number][]): THREE.BufferGeometry {
  const c = new THREE.Color();
  const geos = parts.map(([g, hex]) => {
    const ng = g.index ? g.toNonIndexed() : g;
    ng.deleteAttribute('uv');
    c.setHex(hex);
    const cols = new Float32Array(ng.attributes.position.count * 3);
    for (let i = 0; i < cols.length; i += 3) c.toArray(cols, i);
    ng.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    return ng;
  });
  const g = mergeGeometries(geos, false)!;
  g.computeVertexNormals();
  return g;
}

const BLACK = 0x222222;
const STEEL = 0x9aa0a6;

function bike(color: number): THREE.BufferGeometry {
  const bb: V3 = [0, 0.32, 0.05];
  const seat: V3 = [0, 0.86, 0.17];
  const head: V3 = [0, 0.9, -0.45];
  const rear: V3 = [0, 0.34, 0.55];
  const front: V3 = [0, 0.34, -0.56];
  return paint([
    [wheel(0.34, 0.03, 0.55), BLACK],
    [wheel(0.34, 0.03, -0.56), BLACK],
    [tube(bb, seat, 0.025), color],
    [tube(seat, head, 0.025), color],
    [tube(bb, [0, 0.78, -0.45], 0.028), color],
    [tube(bb, rear, 0.018), color],
    [tube(seat, rear, 0.016), color],
    [tube(head, front, 0.02), STEEL],
    [tube(head, [0, 1.06, -0.4], 0.02), STEEL],
    [tube([-0.28, 1.06, -0.4], [0.28, 1.06, -0.4], 0.016), BLACK],
    [tube([-0.28, 1.06, -0.4], [-0.33, 1.06, -0.38], 0.022), BLACK],
    [tube([0.28, 1.06, -0.4], [0.33, 1.06, -0.38], 0.022), BLACK],
    [new THREE.BoxGeometry(0.13, 0.05, 0.26).translate(0, 0.92, 0.2), BLACK],
    [tube([0, 0.86, 0.17], [0, 0.92, 0.2], 0.018), STEEL],
    // cestino anteriore e parafango posteriore, nel colore del mezzo
    [new THREE.BoxGeometry(0.34, 0.2, 0.26).translate(0, 0.86, -0.72), color],
    [new THREE.BoxGeometry(0.1, 0.02, 0.4).translate(0, 0.7, 0.5), color],
    // pedali
    [new THREE.BoxGeometry(0.3, 0.03, 0.08).translate(0, 0.3, 0.05), BLACK],
  ]);
}

function scooter(color: number): THREE.BufferGeometry {
  return paint([
    [wheel(0.11, 0.035, 0.42), BLACK],
    [wheel(0.11, 0.035, -0.44), BLACK],
    [new THREE.BoxGeometry(0.17, 0.06, 0.78).translate(0, 0.16, 0), color],
    [tube([0, 0.14, 0.38], [0, 0.11, 0.42], 0.02), BLACK],
    [tube([0, 0.11, -0.44], [0, 1.06, -0.5], 0.03), color],
    [tube([-0.25, 1.06, -0.5], [0.25, 1.06, -0.5], 0.018), BLACK],
    [tube([-0.25, 1.06, -0.5], [-0.3, 1.06, -0.49], 0.024), BLACK],
    [tube([0.25, 1.06, -0.5], [0.3, 1.06, -0.49], 0.024), BLACK],
    // display sul manubrio
    [new THREE.BoxGeometry(0.1, 0.03, 0.07).translate(0, 1.08, -0.5), 0x3a3f44],
  ]);
}

const BIKE_COLORS = [0xe8502a, 0x2a7de8, 0xf2c230, 0x34a853];
const SCOOTER_COLORS = [0x2dbd6e, 0x1fa0c8, 0xe94b7d];

const cache = new Map<string, THREE.BufferGeometry>();
let material: THREE.MeshLambertMaterial | null = null;

/** Materiale condiviso da tutti i mezzi (per le ombre delle nuvole basta modificarlo una volta). */
export function vehicleMaterial(): THREE.MeshLambertMaterial {
  material ??= new THREE.MeshLambertMaterial({ vertexColors: true });
  return material;
}

export function makeVehicleModel(kind: VehicleKind, variant: number): THREE.Mesh {
  const colors = kind === 'bike' ? BIKE_COLORS : SCOOTER_COLORS;
  const color = colors[variant % colors.length];
  const key = `${kind}:${color}`;
  let geo = cache.get(key);
  if (!geo) cache.set(key, (geo = kind === 'bike' ? bike(color) : scooter(color)));
  const mesh = new THREE.Mesh(geo, vehicleMaterial());
  mesh.userData.keepGeometry = true; // geometrie condivise: non vanno eliminate con il mondo
  return mesh;
}
