import * as THREE from 'three';
import type { Heightfield } from '../data/elevation';

/** Texture della lanterna da orienteering: quadrato diviso in diagonale bianco / arancio. */
function flagTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#f26a1b';
  g.beginPath();
  g.moveTo(64, 0);
  g.lineTo(64, 64);
  g.lineTo(0, 64);
  g.closePath();
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.repeat.set(3, 1);
  return t;
}

/** Lanterna (punto di controllo): prisma triangolare bianco/arancio su un paletto. */
export function makeControlFlag(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'control';
  const stake = new THREE.Mesh(
    new THREE.CylinderGeometry(0.03, 0.03, 1.4, 6).translate(0, 0.7, 0),
    new THREE.MeshLambertMaterial({ color: 0x777777 }),
  );
  const prism = new THREE.Mesh(
    new THREE.CylinderGeometry(0.36, 0.36, 0.5, 3, 1, true).translate(0, 1.05, 0),
    new THREE.MeshLambertMaterial({ map: flagTexture(), side: THREE.DoubleSide }),
  );
  g.add(stake, prism);
  return g;
}

/** Segnalazione del bersaglio visibile solo durante la caduta: colonna luminosa e anello pulsante. */
export class TargetBeacon {
  readonly group = new THREE.Group();
  private ring: THREE.Mesh;
  private beam: THREE.Mesh;

  constructor() {
    this.group.name = 'beacon';
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xff3b1f,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      fog: false,
    });
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 16, 1, true).translate(0, 0.5, 0), beamMat);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xff3b1f,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthTest: false,
      fog: false,
    });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.75, 1, 48).rotateX(-Math.PI / 2), ringMat);
    this.ring.renderOrder = 10;
    this.group.add(this.beam, this.ring);
  }

  /** Scala la segnalazione in base all'altitudine della camera, così resta leggibile. */
  update(time: number, camAltitude: number): void {
    const s = Math.max(6, camAltitude * 0.025);
    const pulse = 1 + 0.25 * Math.sin(time * 5);
    this.ring.scale.setScalar(s * pulse);
    this.ring.position.y = 0.5;
    this.beam.scale.set(s * 0.18, Math.max(60, camAltitude * 0.6), s * 0.18);
  }
}

/** Linea del confine dell'area di gioco, adagiata sul terreno. */
export function makeBoundary(radius: number, hf: Heightfield): THREE.LineLoop {
  const pts: THREE.Vector3[] = [];
  const n = 256;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;
    pts.push(new THREE.Vector3(x, hf.heightAt(x, z) + 3, z));
  }
  const line = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: 0xffe14d, fog: false, depthTest: false }),
  );
  line.renderOrder = 9;
  line.name = 'boundary';
  return line;
}
