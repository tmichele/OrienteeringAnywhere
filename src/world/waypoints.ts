import * as THREE from 'three';

/** Segnaposto nel mondo: palo con bandierina sopra una casa o un albero, e numero visibile da lontano. */
export interface Waypoint {
  n: number;
  x: number;
  z: number;
  /** Quota della base del palo (tetto o cima dell'albero). */
  y: number;
  kind: 'casa' | 'albero' | 'riferimento';
  obj: THREE.Group;
}

export const MAX_WAYPOINTS = 9;
const POLE = 5;

function numberTexture(n: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 84;
  const g = c.getContext('2d')!;
  // goccia rovesciata: la punta indica il palo
  g.beginPath();
  g.moveTo(32, 82);
  g.bezierCurveTo(24, 62, 4, 52, 4, 32);
  g.arc(32, 32, 28, Math.PI, 0);
  g.bezierCurveTo(60, 52, 40, 62, 32, 82);
  g.fillStyle = '#e8402a';
  g.fill();
  g.lineWidth = 4;
  g.strokeStyle = '#ffffff';
  g.stroke();
  g.fillStyle = '#fff';
  g.font = 'bold 34px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(n), 32, 33);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Waypoints {
  readonly group = new THREE.Group();
  items: Waypoint[] = [];
  private readonly poleGeo = new THREE.CylinderGeometry(0.07, 0.09, POLE, 6).translate(0, POLE / 2, 0);
  private readonly flagGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, POLE, 0),
    new THREE.Vector3(1.9, POLE - 0.55, 0),
    new THREE.Vector3(0, POLE - 1.1, 0),
  ]);
  private readonly poleMat = new THREE.MeshLambertMaterial({ color: 0xf4f1ea });
  private readonly flagMat = new THREE.MeshLambertMaterial({ color: 0xe8402a, side: THREE.DoubleSide });

  constructor() {
    this.flagGeo.computeVertexNormals();
  }

  /**
   * Segnaposto puntato dal raggio (o, d): il palo con la bandierina e il numero sopra.
   * Tolleranza in proporzione alla distanza, così si prende anche da lontano.
   */
  aimed(o: THREE.Vector3, d: THREE.Vector3, zoom = 1): Waypoint | undefined {
    let best: Waypoint | undefined;
    let bestErr = Infinity;
    for (const w of this.items) {
      const err = poleAimError(o, d, w.x, w.y, w.z, zoom);
      if (err < bestErr) {
        bestErr = err;
        best = w;
      }
    }
    return best;
  }

  /** Segnaposto già presente vicino a (x, z), entro r metri. */
  find(x: number, z: number, r = 3): Waypoint | undefined {
    return this.items.find((w) => Math.hypot(w.x - x, w.z - z) < r);
  }

  /** Aggiunge un segnaposto con il primo numero libero (oltre il massimo sostituisce il più vecchio). */
  add(x: number, y: number, z: number, kind: Waypoint['kind']): Waypoint {
    if (this.items.length >= MAX_WAYPOINTS) this.remove(this.items[0]);
    const used = new Set(this.items.map((w) => w.n));
    let n = 1;
    while (used.has(n)) n++;
    const obj = new THREE.Group();
    obj.position.set(x, y, z);
    obj.add(new THREE.Mesh(this.poleGeo, this.poleMat), new THREE.Mesh(this.flagGeo, this.flagMat));
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: numberTexture(n), depthTest: false, depthWrite: false, sizeAttenuation: false, fog: false }),
    );
    sprite.center.set(0.5, 0);
    sprite.position.y = POLE + 0.3;
    sprite.renderOrder = 30;
    obj.add(sprite);
    this.group.add(obj);
    const w: Waypoint = { n, x, z, y, kind, obj };
    this.items.push(w);
    return w;
  }

  remove(w: Waypoint): void {
    this.group.remove(w.obj);
    const sprite = w.obj.children[2] as THREE.Sprite;
    sprite.material.map?.dispose();
    sprite.material.dispose();
    this.items = this.items.filter((i) => i !== w);
  }

  clear(): void {
    for (const w of [...this.items]) this.remove(w);
  }

  /** Il numero resta della stessa grandezza sullo schermo, anche col binocolo (zoom = fov / fov normale). */
  update(zoom: number): void {
    for (const w of this.items) (w.obj.children[2] as THREE.Sprite).scale.set(0.034 * zoom, 0.045 * zoom, 1);
  }
}

/**
 * Quanto il raggio (o, d) manca il segnaposto piantato in (x, y, z): asse del palo
 * più il numero sopra, che sullo schermo resta grande anche da lontano. Infinity se
 * il raggio non lo prende.
 */
export function poleAimError(o: THREE.Vector3, d: THREE.Vector3, x: number, y: number, z: number, zoom = 1): number {
  const hx = x - o.x;
  const hz = z - o.z;
  const hd = Math.hypot(d.x, d.z);
  if (hd < 1e-6) return Infinity;
  // punto del raggio più vicino all'asse verticale del segnaposto
  const t = (hx * d.x + hz * d.z) / (hd * hd);
  if (t <= 0) return Infinity;
  const side = Math.hypot(o.x + d.x * t - x, o.z + d.z * t - z);
  const py = o.y + d.y * t;
  const dist = Math.hypot(hx, hz);
  const tol = Math.max(0.8, dist * 0.035 * zoom);
  const top = y + POLE + 0.3 + dist * 0.07 * zoom;
  const vErr = py < y - 0.5 ? y - 0.5 - py : py > top ? py - top : 0;
  const err = side + vErr;
  return err < tol ? err : Infinity;
}
