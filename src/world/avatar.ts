import * as THREE from 'three';

/**
 * Il giocatore visto in terza persona: un orientista in maglia da gara, fatto di forme semplici con
 * le articolazioni (anche, ginocchia, spalle, gomiti) animate secondo l'andatura: cammina, corre,
 * salta, pedala in bici o sta in piedi sul monopattino. Guarda verso −z (yaw 0), come la camera.
 */

export type AvatarPose = 'foot' | 'air' | 'bike' | 'scooter';

interface Limb {
  upper: THREE.Group;
  lower: THREE.Group;
}

const SHIRT = 0xf26a1b;
const SHIRT2 = 0xffffff;
const TIGHTS = 0x1d2a44;
const SKIN = 0xe0b08c;
const HAIR = 0x3a2a1e;
const SHOE = 0x2f3640;
const SOLE = 0xd8d8d0;

function part(geo: THREE.BufferGeometry, color: number): THREE.Mesh {
  const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color }));
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** Capsula che pende verso il basso dal punto di attacco, lunga `len`. */
function segment(r0: number, r1: number, len: number, color: number): THREE.Mesh {
  const g = new THREE.CylinderGeometry(r0, r1, len, 10, 1).translate(0, -len / 2, 0);
  const m = part(g, color);
  const cap = part(new THREE.SphereGeometry(r1, 10, 6), color);
  cap.position.y = -len;
  m.add(cap);
  return m;
}

export class Avatar {
  readonly group = new THREE.Group();
  private body = new THREE.Group();
  private torso = new THREE.Group();
  private head = new THREE.Group();
  private legs: [Limb, Limb];
  private arms: [Limb, Limb];
  private feet: [THREE.Mesh, THREE.Mesh];
  private phase = 0;
  private lean = 0;

  constructor() {
    this.group.name = 'avatar';
    this.group.visible = false;
    this.group.add(this.body);
    this.body.position.y = 0.95; // anche
    // bacino e busto
    const pelvis = part(new THREE.BoxGeometry(0.32, 0.16, 0.2), TIGHTS);
    this.body.add(pelvis);
    this.body.add(this.torso);
    this.torso.position.y = 0.06;
    const chest = part(new THREE.CylinderGeometry(0.19, 0.16, 0.52, 12).translate(0, 0.26, 0), SHIRT);
    chest.scale.set(1, 1, 0.62);
    this.torso.add(chest);
    // fasce bianche ai lati della maglia (le maglie da orienteering sono a colori vivaci)
    for (const s of [-1, 1]) {
      const band = part(new THREE.BoxGeometry(0.03, 0.42, 0.16), SHIRT2);
      band.position.set(s * 0.165, 0.27, 0);
      this.torso.add(band);
    }
    // pettorale
    const bib = part(new THREE.PlaneGeometry(0.16, 0.12), SHIRT2);
    bib.position.set(0, 0.3, -0.122);
    bib.rotation.y = Math.PI;
    this.torso.add(bib);
    const neck = part(new THREE.CylinderGeometry(0.05, 0.055, 0.08, 8), SKIN);
    neck.position.y = 0.56;
    this.torso.add(neck);
    this.torso.add(this.head);
    this.head.position.y = 0.6;
    const face = part(new THREE.SphereGeometry(0.105, 14, 10).scale(0.92, 1.1, 1).translate(0, 0.1, 0), SKIN);
    this.head.add(face);
    const hair = part(new THREE.SphereGeometry(0.11, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55).scale(0.95, 1.1, 1.02).translate(0, 0.115, 0.012), HAIR);
    this.head.add(hair);
    // bussola al polso e fascetta in fronte: dettagli da orientista
    const band = part(new THREE.CylinderGeometry(0.108, 0.108, 0.03, 14, 1, true).translate(0, 0.16, 0), SHIRT);
    this.head.add(band);

    const mkLeg = (s: number): Limb => {
      const upper = new THREE.Group();
      upper.position.set(s * 0.1, -0.04, 0);
      upper.add(segment(0.075, 0.06, 0.44, TIGHTS));
      const lower = new THREE.Group();
      lower.position.y = -0.44;
      lower.add(segment(0.058, 0.045, 0.43, TIGHTS));
      upper.add(lower);
      this.body.add(upper);
      return { upper, lower };
    };
    this.legs = [mkLeg(-1), mkLeg(1)];
    this.feet = this.legs.map(({ lower }) => {
      const shoe = part(new THREE.BoxGeometry(0.1, 0.08, 0.26).translate(0, -0.03, -0.06), SHOE);
      const sole = part(new THREE.BoxGeometry(0.105, 0.025, 0.27).translate(0, -0.075, -0.06), SOLE);
      shoe.add(sole);
      shoe.position.y = -0.45;
      lower.add(shoe);
      return shoe;
    }) as [THREE.Mesh, THREE.Mesh];
    const mkArm = (s: number): Limb => {
      const upper = new THREE.Group();
      upper.position.set(s * 0.215, 0.47, 0);
      upper.add(segment(0.05, 0.042, 0.28, SHIRT));
      const lower = new THREE.Group();
      lower.position.y = -0.28;
      lower.add(segment(0.04, 0.034, 0.25, SKIN));
      upper.add(lower);
      this.torso.add(upper);
      return { upper, lower };
    };
    this.arms = [mkArm(-1), mkArm(1)];
    // bussola da pollice sulla mano sinistra
    const compass = part(new THREE.BoxGeometry(0.06, 0.012, 0.08), 0xdde6ee);
    compass.position.set(0, -0.28, -0.02);
    this.arms[0].lower.add(compass);
  }

  /**
   * Posiziona e anima: (x, y, z) i piedi, yaw la direzione, speed la velocità in m/s.
   */
  update(dt: number, x: number, y: number, z: number, yaw: number, speed: number, pose: AvatarPose): void {
    this.group.position.set(x, y, z);
    this.group.rotation.set(0, yaw, 0);
    const [L, R] = this.legs;
    const [AL, AR] = this.arms;
    const run = Math.min(1, Math.max(0, (speed - 2) / 2.5)); // 0 camminando, 1 di corsa
    let leanTarget = 0;

    if (pose === 'foot' || pose === 'air') {
      // passo: ~1,4 m camminando, ~2,6 m correndo
      const stride = 1.4 + 1.2 * run;
      this.phase += (dt * speed * Math.PI * 2) / (2 * stride);
      const moving = Math.min(1, speed / 0.6);
      const s = Math.sin(this.phase);
      const thigh = (0.42 + 0.45 * run) * moving;
      if (pose === 'air') {
        // salto: gambe raccolte, braccia larghe
        L.upper.rotation.x = 0.9;
        L.lower.rotation.x = -1.2;
        R.upper.rotation.x = -0.3;
        R.lower.rotation.x = -0.6;
        AL.upper.rotation.set(-0.6, 0, -0.4);
        AR.upper.rotation.set(0.4, 0, 0.4);
        AL.lower.rotation.x = AR.lower.rotation.x = 0.6;
        this.body.position.y = 0.95;
      } else {
        L.upper.rotation.x = s * thigh;
        R.upper.rotation.x = -s * thigh;
        // il ginocchio si piega nella fase di ritorno della gamba
        const knee = (0.25 + 1.2 * run) * moving;
        L.lower.rotation.x = -Math.max(0, -Math.cos(this.phase)) * knee - 0.05;
        R.lower.rotation.x = -Math.max(0, Math.cos(this.phase)) * knee - 0.05;
        const arm = (0.35 + 0.5 * run) * moving;
        AL.upper.rotation.set(-s * arm, 0, -0.08);
        AR.upper.rotation.set(s * arm, 0, 0.08);
        AL.lower.rotation.x = AR.lower.rotation.x = 0.25 + 1.15 * run * moving;
        // su e giù a ogni passo; da fermi il respiro
        const breathe = (1 - moving) * Math.sin(performance.now() / 700) * 0.006;
        this.body.position.y = 0.95 - (0.02 + 0.04 * run) * moving * (1 - Math.abs(Math.cos(this.phase))) + breathe;
        leanTarget = 0.06 + 0.16 * run * moving;
      }
      this.feet[0].rotation.x = -L.lower.rotation.x * 0.3;
      this.feet[1].rotation.x = -R.lower.rotation.x * 0.3;
    } else if (pose === 'bike') {
      // in sella: si pedala, mani sul manubrio
      this.phase += dt * speed * 0.9;
      const c = Math.cos(this.phase);
      const sn = Math.sin(this.phase);
      this.body.position.y = 0.92;
      L.upper.rotation.x = 1.05 + 0.35 * sn;
      R.upper.rotation.x = 1.05 - 0.35 * sn;
      L.lower.rotation.x = -1.2 - 0.4 * c;
      R.lower.rotation.x = -1.2 + 0.4 * c;
      AL.upper.rotation.set(1.05, 0, -0.12);
      AR.upper.rotation.set(1.05, 0, 0.12);
      AL.lower.rotation.x = AR.lower.rotation.x = 0.35;
      leanTarget = 0.45;
    } else {
      // monopattino: in piedi, un piede avanti, mani sul manubrio
      this.body.position.y = 0.97;
      L.upper.rotation.x = 0.12;
      R.upper.rotation.x = -0.12;
      L.lower.rotation.x = R.lower.rotation.x = -0.1;
      AL.upper.rotation.set(0.85, 0, -0.1);
      AR.upper.rotation.set(0.85, 0, 0.1);
      AL.lower.rotation.x = AR.lower.rotation.x = 0.5;
      leanTarget = 0.08;
    }
    this.lean += (leanTarget - this.lean) * Math.min(1, dt * 6);
    this.torso.rotation.x = -this.lean;
    this.head.rotation.x = this.lean * 0.7; // lo sguardo resta in avanti
  }
}
