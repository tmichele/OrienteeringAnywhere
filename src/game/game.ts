import * as THREE from 'three';
import { FAR_HALF, type WorldData } from '../data/worlddata';
import { makeBuildings } from '../world/buildings';
import { Clutter } from '../world/clutter';
import { makeBoundary, makeControlFlag, TargetBeacon } from '../world/markers';
import { rng } from '../world/noise';
import { OrienteeringMap } from '../world/omap';
import { makeFarTerrain, makeTerrainMesh, waterTime } from '../world/terrain';
import { placeTrees, trunkRadius, Vegetation } from '../world/vegetation';
import { Input, type InputState } from './input';
import { CircleObstacles } from './obstacles';
import { choosePlacement, type Placement } from './placement';
import { EYE_HEIGHT, Player, STAMINA_MAX, type Ground } from './player';
import { Reachability } from './reachability';

type Phase = 'idle' | 'fall' | 'ground' | 'paused' | 'review';

export interface GameResult {
  found: boolean;
  time: number; // s
  distance: number; // m percorsi a piedi
  straight: number; // m in linea d'aria dall'atterraggio alla lanterna
}

export interface GameHooks {
  onPause: () => void;
  onResume: () => void;
  onFinish: (r: GameResult) => void;
  /** Tasto di conferma (A / Invio) premuto fuori dal gioco attivo: menu o risultato. */
  onConfirm?: (where: 'idle' | 'review') => void;
}

const SKY = new THREE.Color(0xb9cfe0);
const WIN_DISTANCE = 3.5;
const VFOV = 60; // campo visivo verticale a terra, simile a quello umano su uno schermo
/** Foschia atmosferica: lieve da vicino, i rilievi più lontani sfumano nel cielo. */
const HAZE_NEAR = 400;
const HAZE_FAR = FAR_HALF * 0.92;
const LOW_END = navigator.maxTouchPoints > 0;

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly input: Input;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(VFOV, 1, 0.2, 3000);
  private lastFrame = performance.now();
  private world: WorldData | null = null;
  private ground: Ground | null = null;
  private player: Player | null = null;
  private vegetation: Vegetation | null = null;
  private clutter: Clutter | null = null;
  private reach: Reachability | null = null;
  private beacon = new TargetBeacon();
  private boundary: THREE.Object3D | null = null;
  private flag = makeControlFlag();
  private track: THREE.Line | null = null;
  private trackPts: THREE.Vector3[] = [];
  private placement: Placement | null = null;
  private phase: Phase = 'idle';
  private pausedFrom: Phase = 'ground';
  private fallT = 0;
  private fallDuration = 20;
  private fallStartAlt = 0;
  private steer = new THREE.Vector2();
  private elapsed = 0;
  private seed = Date.now() % 100000;
  private worldRoot = new THREE.Group();
  private omap: OrienteeringMap | null = null;
  private mapOpen = false;
  private mapEl = document.getElementById('omap')!;
  private mapCanvas = document.getElementById('omap-canvas') as HTMLCanvasElement;

  private hud = {
    root: document.getElementById('hud')!,
    compass: document.getElementById('compass') as HTMLCanvasElement,
    timer: document.getElementById('timer')!,
    alt: document.getElementById('alt')!,
    msg: document.getElementById('msg')!,
    stamina: document.getElementById('stamina')!,
    staminaFill: document.getElementById('stamina-fill')!,
  };

  constructor(
    canvas: HTMLCanvasElement,
    private hooks: GameHooks,
  ) {
    // depth buffer logaritmico: da 20 cm a oltre 10 km senza sfarfallii
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, navigator.maxTouchPoints > 0 ? 1.5 : 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.input = new Input(canvas);
    this.scene.background = SKY;
    this.scene.fog = new THREE.Fog(SKY, HAZE_NEAR, HAZE_FAR);
    const hemi = new THREE.HemisphereLight(0xe4f0ff, 0x56603e, 1.5);
    const sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
    sun.position.set(-0.6, 1, 0.45);
    this.scene.add(hemi, sun, this.worldRoot);
    this.camera.rotation.order = 'YXZ';
    canvas.addEventListener('click', () => {
      if (this.phase === 'ground') this.input.requestPointerLock();
    });
    // Esc con il mouse catturato: il browser rilascia il puntatore senza inviare il tasto
    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement && this.phase === 'ground') this.pause();
    });
    window.addEventListener('resize', () => this.resize());
    this.resize();
    if (import.meta.env.DEV) {
      // solo in sviluppo: spostare il giocatore per controllare la grafica
      (window as unknown as { __oaDebug: unknown }).__oaDebug = {
        teleport: (x: number, z: number, yaw = 0, pitch = 0) => {
          if (!this.player || this.phase !== 'ground') return;
          this.player.placeAt(x, z);
          this.player.yaw = yaw;
          this.player.pitch = pitch;
        },
        stamina: (v: number) => {
          if (this.player) this.player.stamina = v;
        },
      };
    }
    this.renderer.setAnimationLoop(() => this.frame());
  }

  private setPhase(p: Phase): void {
    this.phase = p;
    this.hud.stamina.classList.toggle('hidden', p !== 'ground');
    if (p !== 'ground') this.setMapOpen(false);
    this.input.touch.setMapButton(p === 'ground');
    // joypad virtuali solo durante il gioco attivo
    this.input.touch.setVisible(p === 'fall' || p === 'ground');
  }

  /** Apre o chiude la mappa da orienteering (solo a terra). */
  private setMapOpen(open: boolean): void {
    this.mapOpen = open && !!this.omap;
    this.mapEl.classList.toggle('hidden', !this.mapOpen);
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Costruisce la scena 3D a partire dai dati scaricati. */
  setWorld(data: WorldData): void {
    this.clearWorld();
    this.world = data;
    this.ground = {
      heightAt: (x, z) => data.hf.heightAt(x, z),
      coverAt: (x, z) => data.grid.at(x, z),
      radius: data.area.radius,
    };
    this.worldRoot.add(makeTerrainMesh(data.hf, data.grid));
    if (data.far) this.worldRoot.add(makeFarTerrain(data.far, data.hf));
    this.reach = new Reachability(data.grid, data.area.radius);
    this.clutter = new Clutter(data.hf, data.grid, LOW_END);
    this.clutter.group.visible = false;
    this.worldRoot.add(this.clutter.group);
    const trees = placeTrees(data.hf, data.grid);
    this.ground.obstacles = new CircleObstacles(
      trees.filter((t) => trunkRadius(t) > 0).map((t) => ({ x: t.x, z: t.z, r: trunkRadius(t) })),
    );
    this.vegetation = new Vegetation(trees, data.half);
    this.worldRoot.add(this.vegetation.group);
    const b = makeBuildings(data.features, data.hf);
    if (b) this.worldRoot.add(b);
    this.boundary = makeBoundary(data.area.radius, data.hf);
    this.worldRoot.add(this.boundary, this.flag, this.beacon.group);
    this.omap = new OrienteeringMap(data.grid, data.hf, data.half, data.area.radius);
    document.getElementById('omap-interval')!.textContent = `${String(this.omap.interval).replace('.', ',')} m`;
  }

  private clearWorld(): void {
    const keep = new Set<THREE.Object3D>();
    this.flag.traverse((o) => keep.add(o));
    this.beacon.group.traverse((o) => keep.add(o));
    this.worldRoot.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry && !keep.has(o)) m.geometry.dispose();
    });
    this.worldRoot.clear();
    this.track = null;
    this.vegetation = null;
    this.clutter = null;
    this.reach = null;
    this.omap = null;
  }

  /** Nuova sfida: sceglie atterraggio e lanterna e avvia la caduta. */
  start(): void {
    if (!this.world || !this.ground) return;
    const data = this.world;
    this.placement = choosePlacement(this.ground, rng(this.seed++), this.reach ?? undefined);
    if (this.clutter) {
      this.clutter.group.visible = false;
      this.clutter.reset();
    }
    this.player = new Player(this.ground);
    const [tx, tz] = this.placement.target;
    const ty = data.hf.heightAt(tx, tz);
    this.flag.position.set(tx, ty, tz);
    this.omap?.draw(this.mapCanvas, tx, tz);
    this.beacon.group.position.set(tx, ty, tz);
    this.beacon.group.visible = true;
    if (this.boundary) this.boundary.visible = true;
    if (this.track) {
      this.worldRoot.remove(this.track);
      this.track.geometry.dispose();
      this.track = null;
    }
    this.trackPts = [];

    // altezza di partenza: tutta l'area deve stare nell'inquadratura
    const R = data.area.radius;
    const tanV = Math.tan(THREE.MathUtils.degToRad(VFOV / 2));
    const tanH = tanV * Math.min(1, this.camera.aspect);
    this.fallStartAlt = data.hf.max() + (R * 1.12) / tanH;
    this.fallDuration = 14 + R / 150;
    this.fallT = 0;
    this.steer.set(0, 0);
    this.elapsed = 0;
    this.setPhase('fall');
    this.hud.root.classList.remove('hidden');
    this.hud.msg.classList.add('top');
    this.hud.msg.textContent = 'Memorizza la mappa!\nLa lanterna è segnata in rosso.';
    this.lastFrame = performance.now();
  }

  pause(): void {
    if (this.phase !== 'fall' && this.phase !== 'ground') return;
    this.pausedFrom = this.phase;
    this.setPhase('paused');
    this.input.releasePointerLock();
    this.hooks.onPause();
  }

  resume(): void {
    if (this.phase !== 'paused') return;
    this.setPhase(this.pausedFrom);
    this.lastFrame = performance.now();
    this.hooks.onResume();
  }

  /** Termina la partita mostrando percorso e lanterna dall'alto. */
  finish(found: boolean): void {
    if (!this.player || !this.placement || !this.world) return;
    this.setPhase('review');
    this.input.releasePointerLock();
    if (this.clutter) this.clutter.group.visible = false;
    const [lx, lz] = this.placement.landing;
    const [tx, tz] = this.placement.target;
    this.beacon.group.visible = true;
    if (this.boundary) this.boundary.visible = true;
    if (this.trackPts.length > 1) {
      const geo = new THREE.BufferGeometry().setFromPoints(this.trackPts);
      this.track = new THREE.Line(
        geo,
        new THREE.LineBasicMaterial({ color: 0xff2020, depthTest: false, fog: false }),
      );
      this.track.renderOrder = 11;
      this.worldRoot.add(this.track);
    }
    this.hud.msg.textContent = '';
    this.hud.msg.classList.remove('top');
    this.hud.alt.textContent = '';
    this.hooks.onFinish({
      found,
      time: this.elapsed,
      distance: this.player.distance,
      straight: Math.hypot(tx - lx, tz - lz),
    });
  }

  stop(): void {
    this.setPhase('idle');
    this.input.releasePointerLock();
    this.hud.root.classList.add('hidden');
  }

  get isActive(): boolean {
    return this.phase === 'fall' || this.phase === 'ground';
  }

  private frame(): void {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    const inp = this.input.read(dt);
    if (inp.pause && this.isActive) this.pause();
    else if ((inp.pause || inp.confirm) && this.phase === 'paused') this.resume();
    else if (inp.confirm && (this.phase === 'idle' || this.phase === 'review')) this.hooks.onConfirm?.(this.phase);
    else if (inp.map && this.phase === 'ground') this.setMapOpen(!this.mapOpen);

    if (this.phase === 'fall') this.updateFall(dt, inp);
    else if (this.phase === 'ground') this.updateGround(dt, inp);
    else if (this.phase === 'review') this.updateReview(dt);

    if (this.phase !== 'idle') {
      this.beacon.update(performance.now() / 1000, this.camera.position.y - this.beacon.group.position.y);
      this.vegetation?.updateLod(this.camera.position);
      waterTime.value = now / 1000;
      this.drawCompass();
    }
    this.renderer.render(this.scene, this.camera);
  }

  private updateFall(dt: number, inp: InputState): void {
    const data = this.world!;
    const hf = data.hf;
    const R = data.area.radius;
    this.fallT += dt;
    const u = Math.min(1, this.fallT / this.fallDuration);

    // il paracadute si può guidare un po'
    const steerSpeed = R / 60;
    this.steer.x += inp.moveX * steerSpeed * dt;
    this.steer.y -= inp.moveY * steerSpeed * dt;
    const [lx, lz] = this.placement!.landing;
    let ex = lx + this.steer.x;
    let ez = lz + this.steer.y;
    const d = Math.hypot(ex, ez);
    const maxD = R * 0.85;
    if (d > maxD) {
      ex *= maxD / d;
      ez *= maxD / d;
      this.steer.set(ex - lx, ez - lz);
    }

    // dalla verticale del centro (vista d'insieme) verso il punto di atterraggio
    const glide = smoothstep(0.15, 0.9, u);
    const x = ex * glide;
    const z = ez * glide;
    const landY = hf.heightAt(ex, ez) + EYE_HEIGHT;
    let y = landY + (this.fallStartAlt - landY) * Math.pow(1 - u, 2.2);
    y = Math.max(y, hf.heightAt(x, z) + EYE_HEIGHT);

    // sguardo a picco (nord in alto), poi verso l'orizzonte negli ultimi istanti
    const pitch = -Math.PI / 2 + (Math.PI / 2) * smoothstep(0.72, 1, u);
    this.camera.position.set(x, y, z);
    this.camera.rotation.set(pitch, 0, 0);
    this.camera.near = y - landY > 200 ? 2 : 0.2;
    this.camera.far = Math.max(FAR_HALF * 1.6, y * 3);
    this.camera.updateProjectionMatrix();

    const agl = Math.max(0, y - landY);
    this.hud.alt.textContent = `Quota: ${Math.round(agl)} m`;
    this.hud.timer.textContent = `${Math.ceil(this.fallDuration - this.fallT)} s`;
    if (u > 0.72) this.hud.msg.textContent = 'Atterraggio…';

    if (u >= 1) this.land(ex, ez);
  }

  private land(x: number, z: number): void {
    const p = this.player!;
    // atterra nel punto più vicino della zona da cui la lanterna è raggiungibile
    const [bx, bz] = this.reach?.nearest(x, z) ?? [x, z];
    this.placement!.landing = [bx, bz];
    p.placeAt(bx, bz);
    p.yaw = 0;
    p.pitch = 0;
    this.trackPts = [new THREE.Vector3(bx, p.y - EYE_HEIGHT + 2, bz)];
    this.beacon.group.visible = false;
    if (this.boundary) this.boundary.visible = false;
    this.setPhase('ground');
    this.elapsed = 0;
    this.hud.alt.textContent = '';
    this.hud.msg.classList.remove('top');
    this.hud.msg.textContent = 'A terra! Trova la lanterna.';
    setTimeout(() => {
      if (this.phase === 'ground' && this.hud.msg.textContent?.startsWith('A terra')) this.hud.msg.textContent = '';
    }, 3500);
    this.camera.near = 0.2;
    this.camera.far = FAR_HALF * 1.6;
    this.camera.updateProjectionMatrix();
    if (this.clutter) {
      this.clutter.update(bx, bz);
      this.clutter.group.visible = true;
    }
  }

  private updateGround(dt: number, inp: InputState): void {
    const p = this.player!;
    // leggendo la mappa si cammina soltanto
    p.update(dt, this.mapOpen ? { ...inp, run: false } : inp);
    this.elapsed += dt;
    this.camera.position.set(p.x, p.y + p.bob, p.z);
    this.camera.rotation.set(p.pitch, p.yaw, 0);
    this.clutter?.update(p.x, p.z);

    const last = this.trackPts[this.trackPts.length - 1];
    if (!last || Math.hypot(last.x - p.x, last.z - p.z) > 3) this.trackPts.push(new THREE.Vector3(p.x, p.y - EYE_HEIGHT + 2, p.z));

    const t = Math.floor(this.elapsed);
    this.hud.timer.textContent = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    // stamina
    const st = p.stamina / STAMINA_MAX;
    this.hud.staminaFill.style.width = `${(st * 100).toFixed(1)}%`;
    this.hud.stamina.classList.toggle('low', !p.exhausted && st < 0.3);
    this.hud.stamina.classList.toggle('out', p.exhausted);

    const R = this.world!.area.radius;
    const msg = this.hud.msg;
    const BOUNDARY = 'Confine dell’area di gioco';
    const BREATH = 'Senza fiato! Fermati a riprendere fiato…';
    if (p.exhausted) msg.textContent = BREATH;
    else if (Math.hypot(p.x, p.z) > R - 15) msg.textContent = BOUNDARY;
    else if (msg.textContent === BOUNDARY || msg.textContent === BREATH) msg.textContent = '';

    const [tx, tz] = this.placement!.target;
    if (Math.hypot(p.x - tx, p.z - tz) < WIN_DISTANCE) this.finish(true);
  }

  /** Vista dall'alto per l'analisi del percorso. */
  private updateReview(dt: number): void {
    const data = this.world!;
    const R = data.area.radius;
    const tanV = Math.tan(THREE.MathUtils.degToRad(VFOV / 2));
    const alt = (R * 1.15) / (tanV * Math.min(1, this.camera.aspect));
    // su schermi larghi sposta la mappa a sinistra, lasciando spazio al pannello dei risultati
    const shift = this.camera.aspect > 1.3 ? alt * tanV * (this.camera.aspect - 1) * 0.55 : 0;
    const target = new THREE.Vector3(shift, data.hf.max() + alt, 0);
    this.camera.position.lerp(target, Math.min(1, dt * 1.5));
    const q = new THREE.Euler(-Math.PI / 2, 0, 0, 'YXZ');
    this.camera.quaternion.slerp(new THREE.Quaternion().setFromEuler(q), Math.min(1, dt * 2));
    this.camera.near = 2;
    this.camera.far = Math.max(FAR_HALF * 1.6, target.y * 3);
    this.camera.updateProjectionMatrix();
  }

  /** Bussola orizzontale in alto. */
  private drawCompass(): void {
    const c = this.hud.compass;
    const g = c.getContext('2d')!;
    const w = c.width;
    const h = c.height;
    g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(0, 0, w, h);
    // direzione di vista: yaw 0 = nord, positivo = verso ovest
    const heading = (((-this.camera.rotation.y * 180) / Math.PI) % 360 + 360) % 360;
    const span = 120; // gradi visibili
    const names: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SO', 270: 'O', 315: 'NO' };
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let a = 0; a < 360; a += 15) {
      let d = a - heading;
      d = ((d + 540) % 360) - 180;
      if (Math.abs(d) > span / 2) continue;
      const x = w / 2 + (d / span) * w;
      const label = names[a];
      g.fillStyle = a === 0 ? '#ff5a3c' : '#ffffff';
      if (label) {
        g.font = `${a % 90 === 0 ? 'bold 20px' : '15px'} system-ui, sans-serif`;
        g.fillText(label, x, h / 2 + 2);
      } else {
        g.fillRect(x - 1, h - 12, 2, 8);
      }
    }
    g.fillStyle = '#f26a1b';
    g.beginPath();
    g.moveTo(w / 2 - 7, 0);
    g.lineTo(w / 2 + 7, 0);
    g.lineTo(w / 2, 9);
    g.fill();
  }
}
