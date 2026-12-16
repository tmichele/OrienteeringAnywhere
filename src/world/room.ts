import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Stanza generica vista dall'interno, con una finestra aperta sul muro anteriore.
 * Coordinate locali: il muro della finestra è a z = 0, la stanza si estende verso +z,
 * la finestra guarda verso -z. Il pavimento è a y = 0.
 */
export const ROOM = { w: 3.8, d: 3.6, h: 2.75, winW: 1.3, winH: 1.45, sill: 0.9 };

function tinted(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  ng.deleteAttribute('uv');
  const c = new THREE.Color(hex);
  const cols = new Float32Array(ng.attributes.position.count * 3);
  for (let i = 0; i < cols.length; i += 3) c.toArray(cols, i);
  ng.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return ng;
}

export function makeRoom(): THREE.Group {
  const { w, d, h, winW, winH, sill } = ROOM;
  const WALL = 0xe9e1d2;
  const parts: THREE.BufferGeometry[] = [];
  const plane = (pw: number, ph: number) => new THREE.PlaneGeometry(pw, ph);
  // pavimento in legno, soffitto, pareti (tutte rivolte verso l'interno)
  parts.push(tinted(plane(w, d).rotateX(-Math.PI / 2).translate(0, 0, d / 2), 0x8d6a47));
  parts.push(tinted(plane(w, d).rotateX(Math.PI / 2).translate(0, h, d / 2), 0xf4f1ea));
  parts.push(tinted(plane(w, h).rotateY(Math.PI).translate(0, h / 2, d), WALL));
  parts.push(tinted(plane(d, h).rotateY(Math.PI / 2).translate(-w / 2, h / 2, d / 2), 0xe4dccb));
  parts.push(tinted(plane(d, h).rotateY(-Math.PI / 2).translate(w / 2, h / 2, d / 2), 0xe4dccb));
  // muro della finestra: quattro pezzi attorno all'apertura
  const side = (w - winW) / 2;
  parts.push(tinted(plane(side, h).translate(-(winW / 2 + side / 2), h / 2, 0), WALL));
  parts.push(tinted(plane(side, h).translate(winW / 2 + side / 2, h / 2, 0), WALL));
  parts.push(tinted(plane(winW, sill).translate(0, sill / 2, 0), WALL));
  const top = h - sill - winH;
  parts.push(tinted(plane(winW, top).translate(0, sill + winH + top / 2, 0), WALL));
  // battiscopa
  parts.push(tinted(plane(w, 0.08).rotateY(Math.PI).translate(0, 0.04, d - 0.01), 0x6b5038));
  // infisso bianco: telaio, traverso e montante, davanzale in pietra
  const box = (bw: number, bh: number, bd: number, x: number, y: number, z: number, hex: number) =>
    parts.push(tinted(new THREE.BoxGeometry(bw, bh, bd).translate(x, y, z), hex));
  const f = 0.07;
  const FR = 0xf7f6f1;
  box(winW, f, 0.12, 0, sill + f / 2, 0.02, FR);
  box(winW, f, 0.12, 0, sill + winH - f / 2, 0.02, FR);
  box(f, winH, 0.12, -winW / 2 + f / 2, sill + winH / 2, 0.02, FR);
  box(f, winH, 0.12, winW / 2 - f / 2, sill + winH / 2, 0.02, FR);
  box(0.045, winH, 0.06, 0, sill + winH / 2, 0.02, FR);
  box(winW, 0.035, 0.06, 0, sill + winH * 0.68, 0.02, FR);
  box(winW + 0.16, 0.05, 0.3, 0, sill - 0.025, 0.12, 0xd8d2c4);
  // termosifone sotto la finestra
  for (let i = -4; i <= 4; i++) box(0.07, 0.55, 0.08, i * 0.1, 0.45, 0.12, 0xf0efea);

  const geo = mergeGeometries(parts, false)!;
  geo.computeVertexNormals();
  // un po' di luce propria: niente luci in più, che ricompilerebbero tutti i materiali
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, fog: false, emissive: 0x3a362f });
  const mesh = new THREE.Mesh(geo, mat);
  const g = new THREE.Group();
  g.add(mesh);
  g.visible = false;
  return g;
}
