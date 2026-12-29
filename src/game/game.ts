import * as THREE from 'three';
import { FAR_HALF, type WorldData } from '../data/worlddata';
import { COVER_INFO, Cover } from '../data/landcover';
import { makeBuildings, type BuildingRef, type Enterable } from '../world/buildings';
import { Waypoints } from '../world/waypoints';
import { Clutter } from '../world/clutter';
import { Crops, cropAt, lotAt } from '../world/crops';
import { CROPS } from '../data/crops';
import { makeBoundary, makeControlFlag, TargetBeacon } from '../world/markers';
import { rng } from '../world/noise';
import { OrienteeringMap } from '../world/omap';
import { makeRoom } from '../world/room';
import { makeVehicleModel, vehicleMaterial } from '../world/vehicleModels';
import { Weather } from '../world/weather';
import { makeBridges } from '../world/bridges';
import { makeRoads } from '../world/roads';
import { GrassField } from '../world/grass';
import { makePoiModels, poiGround } from '../world/landmarkModels';
import type { Poi } from '../data/landmarks';
import { makeFarTerrain, makeTerrainMesh, waterTime } from '../world/terrain';
import { windTime } from '../world/treeModels';
import { Pipeline } from '../world/pipeline';
import { SkyDome } from '../world/skydome';
import { vegSpeedFactor } from '../world/undergrowth';
import { crownBase, makeClimbSteps, placeTrees, stepsSide, treeTop, trunkRadius, Vegetation, type TreeSpot } from '../world/vegetation';
import { floorName, nearestClimbable, nearestEnterable } from './interact';
import { rayTerrain, axisAim } from './aim';
import { BINO_ZOOM, BinocularsView, handShake } from './binoculars';
import { MapView } from './mapview';
import { canRide, placeVehicles, rideStamina, rideTarget, VEHICLE_INFO, type VehicleSpot } from './vehicles';
import { pointInRing, type Landmark } from './pins';
import { Input, type InputState } from './input';
import { CircleObstacles } from './obstacles';
import { choosePlacement, type Placement } from './placement';
import { EYE_HEIGHT, Player, STAMINA_MAX, type Ground } from './player';
import { Avatar } from '../world/avatar';
import { Reachability } from './reachability';

type Phase = 'idle' | 'fall' | 'ground' | 'paused' | 'review';

/** Cosa sta facendo il giocatore a terra. */
type Mode =
  | { kind: 'walk' }
  /** Salita (dir 1) o discesa (dir -1) lungo il tronco; t va da 0 (a terra) a 1 (in cima). */
  | { kind: 'climb'; tree: TreeSpot; t: number; dir: 1 | -1; ax: number; az: number; base: number; top: number }
  | { kind: 'tree'; tree: TreeSpot; ax: number; az: number; base: number; top: number }
  | { kind: 'indoor'; b: Enterable; win: number; floor: number; y: number; armed: boolean }
  | { kind: 'ride'; v: Vehicle; speed: number; steer: number };

/** Bici o monopattino sul territorio: dove è adesso e dove era all'inizio della partita. */
interface Vehicle extends VehicleSpot {
  home: VehicleSpot;
  obj: THREE.Mesh;
}

const PARKED_LEAN = 0.2; // inclinazione sul cavalletto
/** Inclinazione del mezzo sulla pendenza, contenuta: sui DEM ripidi il manubrio finirebbe addosso. */
const tilt = (g: number) => Math.max(-0.25, Math.min(0.25, Math.atan(g)));
const MOUNT_DIST = 2;

const CLIMB_UP = 1.5; // m/s
const CLIMB_DOWN = 2.6; // m/s
/** Distanza della camera dal giocatore in terza persona (m). */
const TP_DIST = 3.6;
const CLIMB_COST = 1.2; // stamina per metro di salita
const STAIRS_COST = 2; // stamina per piano salito
const FLOOR_H = 3;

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

const SKY = new THREE.Color(0xc4d6e6);
const OVERCAST = new THREE.Color(0xc4c9ce);
/** Azzurro allo zenit, col sereno e col coperto. */
const ZENITH = new THREE.Color(0x5b8cc8);
const ZENITH_OVERCAST = new THREE.Color(0xa4adb6);
// sole più forte e cielo più tenue: ombre più nette, a parità di luminosità complessiva
const SUN_INTENSITY = 2.6;
const WIN_DISTANCE = 3.5;
const VFOV = 60; // campo visivo verticale a terra, simile a quello umano su uno schermo
/** Foschia atmosferica: lieve da vicino, i rilievi più lontani sfumano nel cielo. */
const HAZE_NEAR = 400;
const HAZE_FAR = FAR_HALF * 0.92;
/** Qualità grafica scelta nel menu (salvata nel browser); di base leggera su telefoni e tablet. */
export type Quality = 'alta' | 'media' | 'leggera';
export function graphicsQuality(): Quality {
  const q = localStorage.getItem('oa-quality');
  if (q === 'alta' || q === 'media' || q === 'leggera') return q;
  return navigator.maxTouchPoints > 0 ? 'leggera' : 'alta';
}
const QUALITY = graphicsQuality();

/**
 * Modalità di partenza: col paracadute (facilitata: dall'alto si vede tutta l'area con la lanterna)
 * o al risveglio (si aprono gli occhi in un punto a caso, senza aver visto nulla dall'alto).
 */
export type StartMode = 'paracadute' | 'risveglio';
export function startMode(): StartMode {
  return localStorage.getItem('oa-start') === 'risveglio' ? 'risveglio' : 'paracadute';
}
const LOW_END = QUALITY !== 'alta';
/** Mezzo lato (m) dell'area attorno al giocatore in cui il sole proietta ombre. */
// su «leggera» le ombre coprono solo i dintorni (dove si notano) e si aggiornano a fotogrammi alterni
const SHADOW_HALF = QUALITY === 'leggera' ? 32 : LOW_END ? 45 : 70;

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
  private crops: Crops | null = null;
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
  /** Seme e partenza della sfida in corso (per condividerla e per la classifica). */
  raceSpec: { seed: number; mode: StartMode } = { seed: 0, mode: 'paracadute' };
  private worldRoot = new THREE.Group();
  private omap: OrienteeringMap | null = null;
  private mapOpen = false;
  private mapEl = document.getElementById('omap')!;
  private debugCam: number[] | null = null;
  /** Il giocatore visto da dietro (terza persona) invece che coi suoi occhi. */
  private thirdPerson = localStorage.getItem('oa-view') === 'terza';
  private avatar = new Avatar();
  /** Distanza attuale della camera in terza persona (si accorcia contro pendii e muri). */
  private tpDist = TP_DIST;
  private grass: GrassField | null = null;
  private mapView = new MapView();
  private waypoints = new Waypoints();
  private buildingRefs: BuildingRef[] = [];
  private buildingGroup: THREE.Object3D | null = null;
  private flashTimer = 0;
  private raycaster = new THREE.Raycaster();
  private vehicles: Vehicle[] = [];
  /** Punti di riferimento con base e cima, per riconoscerli col mirino. */
  private pois: { p: Poi; base: number; top: number; r: number }[] = [];
  private poiCheck = 0;
  private offRoadNote = 0;
  private mode: Mode = { kind: 'walk' };
  private climbTrees: TreeSpot[] = [];
  private enterable: Enterable[] = [];
  private room = makeRoom();
  private bino = false;
  private binoView = new BinocularsView();
  private sunLight: THREE.DirectionalLight;
  private sunDir = new THREE.Vector3();
  private skyDome: SkyDome;
  private pipeline!: Pipeline;
  private weather: Weather;
  private sky = SKY.clone();

  private hud = {
    root: document.getElementById('hud')!,
    compass: document.getElementById('compass') as HTMLCanvasElement,
    timer: document.getElementById('timer')!,
    speed: document.getElementById('speed')!,
    alt: document.getElementById('alt')!,
    msg: document.getElementById('msg')!,
    stamina: document.getElementById('stamina')!,
    staminaFill: document.getElementById('stamina-fill')!,
    prompt: document.getElementById('prompt')!,
    reticle: document.getElementById('reticle')!,
    poiLabel: document.getElementById('poi-label')!,
  };

  constructor(
    canvas: HTMLCanvasElement,
    private hooks: GameHooks,
  ) {
    // depth buffer logaritmico: da 20 cm a oltre 10 km senza sfarfallii
    // (l'antialiasing lo fa SMAA nella resa finale: con l'occlusione ambientale l'MSAA non serve)
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, navigator.maxTouchPoints > 0 ? 1.5 : 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // ombre del sole attorno al giocatore (alberi, case, ponti, monumenti)
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = QUALITY !== 'leggera';
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.input = new Input(canvas);
    this.pipeline = new Pipeline(this.renderer, this.scene, this.camera, LOW_END);
    if (QUALITY === 'leggera') this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1));
    this.scene.background = this.sky;
    this.scene.fog = new THREE.Fog(this.sky, HAZE_NEAR, HAZE_FAR);
    // luce riflessa dal suolo: calda e poco satura (sottogronda, balconi e chiome non diventano verde oliva)
    const hemi = new THREE.HemisphereLight(0xe4f0ff, 0x7a7560, 1.45);
    const sun = new THREE.DirectionalLight(0xfff1dc, SUN_INTENSITY);
    sun.position.set(-0.6, 1, 0.45);
    this.sunDir.copy(sun.position).normalize();
    sun.castShadow = true;
    sun.shadow.mapSize.set(LOW_END ? 1024 : 2048, LOW_END ? 1024 : 2048);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -SHADOW_HALF;
    sc.right = sc.top = SHADOW_HALF;
    sc.near = 1;
    sc.far = 900;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.06;
    this.sunLight = sun;
    this.weather = new Weather(sun.position);
    this.skyDome = new SkyDome(sun.position);
    this.scene.add(this.skyDome.mesh, hemi, sun, sun.target, this.worldRoot, this.room, this.weather.cloudLayer, this.weather.sun, this.waypoints.group, this.avatar.group);
    this.camera.rotation.order = 'YXZ';
    canvas.addEventListener('click', () => {
      if (this.phase === 'ground') this.input.requestPointerLock();
    });
    // Esc con il mouse catturato: il browser rilascia il puntatore senza inviare il tasto
    document.addEventListener('pointerlockchange', () => {
      // (con la mappa aperta il puntatore è rilasciato apposta, per usare la lente)
      if (!document.pointerLockElement && this.phase === 'ground' && !this.mapOpen) this.pause();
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
        /** Camera libera (solo per le foto di controllo); senza argomenti torna al giocatore. */
        fly: (x?: number, y?: number, z?: number, yaw = 0, pitch = 0) => {
          this.debugCam = x === undefined ? null : [x, y!, z!, yaw, pitch];
        },
        ground: (x: number, z: number) => this.world?.hf.heightAt(x, z),
        target: () => this.placement?.target,
        /** Il cronometro (nel browser di prova i fotogrammi sono lenti e il tempo scorre poco). */
        elapsed: (v: number) => {
          this.elapsed = v;
        },
        stamina: (v: number) => {
          if (this.player) this.player.stamina = v;
        },
        climbables: () => this.climbTrees.map((t) => [t.x, t.z, stepsSide(t), trunkRadius(t), t.kind]),
        enterables: () => this.enterable.map((b) => ({ floors: b.floors, windows: b.windows })),
        mode: () => this.mode.kind,
        mapClient: (x: number, z: number) => {
          if (!this.omap) return null;
          const c = document.getElementById('omap-canvas')!.getBoundingClientRect();
          const [px, py] = this.omap.toPx(x, z);
          const n = this.omap.base.width;
          return [c.left + (px / n) * c.width, c.top + (py / n) * c.height];
        },
        buildings: () => this.buildingRefs.map((r) => [r.cx, r.cz]),
        pins: () => this.mapView.pins.map((p) => p.label + ':' + p.kind),
        waypoints: () => this.waypoints.items.map((w) => w.n + ':' + w.kind),
        look: (yaw: number, pitch: number) => {
          if (this.player) Object.assign(this.player, { yaw, pitch });
        },
        vehicles: () => this.vehicles.map((v) => [v.x, v.z, v.yaw, v.kind]),
        pos: () => (this.player ? [this.player.x, this.player.z, this.player.yaw, this.player.y] : null),
        cover: (x: number, z: number) => this.world?.grid.at(x, z),
        airborne: () => this.player?.airborne ?? false,
        light: () => ({ shade: this.weather.shade, sun: this.sunLight.intensity, weather: this.weather.preset.name, shadows: this.renderer.shadowMap.enabled }),
        sunShadow: (on: boolean) => (this.sunLight.castShadow = on),
        height: (x: number, z: number) => (this.world ? [this.world.hf.heightAt(x, z), this.world.bridges.deckAt(x, z)] : null),
        decks: () => this.world?.bridges.decks.map((d) => ({ pts: d.pts, h0: d.h0, h1: d.h1, arch: d.arch, w: d.width })),
        pois: () => this.pois.map((q) => ({ kind: q.p.kind, x: q.p.x, z: q.p.z, height: q.top - q.base, label: q.p.label })),
        wpPos: () => this.waypoints.items.map((w) => [w.x, w.y, w.z]),
        vegShow: (filter: string, on: boolean) => {
          this.vegetation?.group.traverse((o) => {
            if ((o as THREE.Mesh).isMesh && o.name.includes(filter)) o.visible = on;
          });
          const r = this.renderer.info.render;
          return { tris: r.triangles, calls: r.calls };
        },
        cropsShow: (on: boolean) => {
          if (this.crops) this.crops.group.visible = on;
          return this.crops?.group.children.map((c) => `${c.name}:${(c as THREE.InstancedMesh).count ?? ''}`);
        },
        crop: (x: number, z: number) => (this.world ? cropAt(this.world.grid, x, z) : null),
        speed: (x: number, z: number) => this.ground?.speedFactor?.(x, z) ?? 1,
        weather: () => ({ name: this.weather.preset.name, shade: this.weather.shade, wind: this.weather.windName() }),
      };
    }
    this.renderer.setAnimationLoop(() => this.frame());
  }

  private setPhase(p: Phase): void {
    this.phase = p;
    this.hud.stamina.classList.toggle('hidden', p !== 'ground');
    this.hud.speed.classList.toggle('hidden', p !== 'ground');
    if (p !== 'ground') this.avatar.group.visible = false;
    this.hud.prompt.classList.toggle('hidden', p !== 'ground');
    this.hud.reticle.classList.toggle('hidden', p !== 'ground' || this.mapOpen);
    if (p !== 'ground') this.showPoi(null);
    if (p !== 'ground') this.input.touch.setAction(null);
    if (p !== 'ground') {
      this.setMapOpen(false);
      this.setBino(false);
      if (this.camera.fov !== VFOV) {
        this.camera.fov = VFOV;
        this.camera.updateProjectionMatrix();
      }
    }
    this.input.touch.setMapButton(p === 'ground');
    // joypad virtuali solo durante il gioco attivo
    this.input.touch.setVisible(p === 'fall' || p === 'ground');
  }

  /** Nuvole e vento: luce del sole e colore del cielo seguono la nuvola sopra il giocatore. */
  private updateWeather(t: number, dt: number): void {
    const p = this.player;
    const onGround = this.phase === 'ground' || (this.phase === 'paused' && this.pausedFrom === 'ground');
    const [x, z] = p && onGround ? [p.x, p.z] : [this.camera.position.x, this.camera.position.z];
    const shade = this.weather.update(t, dt, x, z, this.camera.position);
    // sotto una nuvola il sole cala ma non sparisce: le ombre restano, più tenui
    this.sunLight.intensity = SUN_INTENSITY * (1 - 0.6 * shade);
    // la mappa delle ombre segue il giocatore (o il punto sotto la camera), a passi di un texel: niente tremolii
    const texel = (2 * SHADOW_HALF) / this.sunLight.shadow.mapSize.x;
    const gx = Math.round(x / texel) * texel;
    const gz = Math.round(z / texel) * texel;
    const gy = this.world ? this.world.hf.heightAt(gx, gz) : 0;
    this.sunLight.target.position.set(gx, gy, gz);
    this.sunLight.position.copy(this.sunDir).multiplyScalar(400).add(this.sunLight.target.position);
    this.sky.copy(SKY).lerp(OVERCAST, Math.min(1, this.weather.preset.coverage * 0.55 + shade * 0.3));
    (this.scene.fog as THREE.Fog).color.copy(this.sky);
    const cover = Math.min(1, this.weather.preset.coverage * 0.8 + shade * 0.35);
    this.skyDome.horizon.copy(this.sky);
    this.skyDome.zenith.copy(ZENITH).lerp(ZENITH_OVERCAST, cover);
    this.skyDome.update(this.camera, 1 - 0.85 * shade);
  }

  /** Messaggio breve al centro in basso. */
  private flash(text: string, ms = 2200): void {
    const msg = this.hud.msg;
    msg.classList.remove('top');
    msg.textContent = text;
    clearTimeout(this.flashTimer);
    this.flashTimer = window.setTimeout(() => {
      if (msg.textContent === text) msg.textContent = '';
    }, ms);
  }

  /**
   * Segnaposto nel mondo: sulla casa o sull'albero al centro dello schermo (anche col binocolo).
   * Se quell'oggetto ha già un segnaposto, lo toglie.
   */
  /**
   * Il punto di riferimento sotto il mirino, se si vede: non coperto da colline né, da vicino, dagli alberi.
   * Col binocolo la tolleranza si stringe e si riconoscono anche quelli lontani.
   */
  private findAimedPoi(): { p: Poi; base: number; top: number; r: number } | null {
    if (!this.pois.length || !this.ground) return null;
    const cam = this.camera;
    cam.updateMatrixWorld();
    const o = cam.position;
    const d = cam.getWorldDirection(new THREE.Vector3());
    const zoom = cam.fov / VFOV;
    let best: { p: Poi; base: number; top: number; r: number } | null = null;
    let bestScore = Infinity;
    let bestDist = 0;
    for (const q of this.pois) {
      const dist = Math.hypot(q.p.x - o.x, q.p.z - o.z);
      // da troppo lontano non si distingue (col binocolo sì, fino a 3 km)
      if (dist > (this.bino ? 3000 : 1200) || dist < 0.8) continue;
      const hit = axisAim([o.x, o.y, o.z], [d.x, d.y, d.z], q.p.x, q.p.z, q.base, q.top, q.r, zoom);
      if (!hit) continue;
      const score = hit[0] + dist / 5000; // a parità di mira, il più vicino
      if (score < bestScore) {
        bestScore = score;
        best = q;
        bestDist = hit[1];
      }
    }
    if (!best) return null;
    const ground = this.ground;
    const k = Math.hypot(d.x, d.z) || 1;
    const along = bestDist / k - best.r - 1;
    if (along > 2) {
      const hitT = rayTerrain((x, z) => ground.heightAt(x, z), [o.x, o.y, o.z], [d.x, d.y, d.z], along);
      if (hitT !== null) return null;
      this.raycaster.set(o, d);
      this.raycaster.near = this.mode.kind === 'indoor' ? 2 : 0.3;
      this.raycaster.far = along;
      if (this.vegetation && this.raycaster.intersectObjects(this.vegetation.pickables, false).length) return null;
    }
    return best;
  }

  private showPoi(q: { p: Poi } | null): void {
    const el = this.hud.poiLabel;
    if (!q) {
      el.classList.add('hidden');
      return;
    }
    el.textContent = q.p.label;
    el.classList.remove('hidden');
  }

  private markAim(): void {
    if (!this.world || this.mode.kind === 'climb') return;
    const cam = this.camera;
    cam.updateMatrixWorld();
    const o = cam.position;
    const d = cam.getWorldDirection(new THREE.Vector3());
    // puntando un segnaposto (palo, bandierina o numero) lo si toglie
    const aimed = this.waypoints.aimed(o, d, this.camera.fov / VFOV);
    if (aimed) {
      this.waypoints.remove(aimed);
      this.flash(`Segnaposto ${aimed.n} tolto`);
      return;
    }
    // un punto di riferimento sotto il mirino (campanile, capitello, torre…): segnaposto sulla cima
    const poi = this.findAimedPoi();
    if (poi && poi.p.kind !== 'chiesa') {
      const existing = this.waypoints.find(poi.p.x, poi.p.z);
      if (existing) {
        this.waypoints.remove(existing);
        this.flash(`Segnaposto ${existing.n} tolto`);
        return;
      }
      const w = this.waypoints.add(poi.p.x, poi.top, poi.p.z, 'riferimento');
      this.weather.shadeMaterial((w.obj.children[0] as THREE.Mesh).material as THREE.Material);
      this.flash(`Segnaposto ${w.n}: ${poi.p.label}`);
      return;
    }
    const ground = this.ground!;
    const far = rayTerrain((x, z) => ground.heightAt(x, z), [o.x, o.y, o.z], [d.x, d.y, d.z], 3000) ?? 3000;
    this.raycaster.set(o, d);
    this.raycaster.near = this.mode.kind === 'indoor' ? 2 : 0.3; // dalla finestra: non la stanza
    this.raycaster.far = far + 0.5;
    const targets: THREE.Object3D[] = [...(this.vegetation?.pickables ?? [])];
    if (this.buildingGroup) targets.push(this.buildingGroup);
    const hit = this.raycaster.intersectObjects(targets, true)[0];
    let anchor: { x: number; y: number; z: number; kind: 'casa' | 'albero' } | null = null;
    if (hit && hit.instanceId !== undefined && hit.object.userData.spots) {
      const t = (hit.object.userData.spots as TreeSpot[])[hit.instanceId];
      anchor = { x: t.x, y: t.y - 0.2 + treeTop(t), z: t.z, kind: 'albero' };
    } else if (hit) {
      // la casa colpita: quella che contiene il punto appena oltre la superficie
      const px = hit.point.x + d.x * 0.3;
      const pz = hit.point.z + d.z * 0.3;
      const b =
        this.buildingRefs.find((r) => px >= r.minX && px <= r.maxX && pz >= r.minZ && pz <= r.maxZ && pointInRing(px, pz, r.outer)) ??
        this.buildingRefs.reduce<BuildingRef | null>((best, r) => {
          const dd = Math.hypot(r.cx - px, r.cz - pz);
          return dd < 25 && (!best || dd < Math.hypot(best.cx - px, best.cz - pz)) ? r : best;
        }, null);
      if (b) anchor = { x: b.cx, y: b.top, z: b.cz, kind: 'casa' };
    }
    if (!anchor) {
      this.flash('Punta il mirino su una casa o un albero');
      return;
    }
    const existing = this.waypoints.find(anchor.x, anchor.z);
    if (existing) {
      this.waypoints.remove(existing);
      this.flash(`Segnaposto ${existing.n} tolto`);
      return;
    }
    const w = this.waypoints.add(anchor.x, anchor.y, anchor.z, anchor.kind);
    this.weather.shadeMaterial((w.obj.children[0] as THREE.Mesh).material as THREE.Material);
    this.flash(`Segnaposto ${w.n} ${anchor.kind === 'casa' ? 'sulla casa' : 'sull’albero'}`);
  }

  /** Alza o abbassa il binocolo (solo a terra, non mentre ci si arrampica). */
  private setBino(on: boolean): void {
    this.bino = on && this.phase === 'ground' && this.mode.kind !== 'climb';
    if (this.bino) this.setMapOpen(false);
    this.binoView.setVisible(this.bino);
  }

  /** Apre o chiude la mappa da orienteering (solo a terra). */
  private setMapOpen(open: boolean): void {
    const was = this.mapOpen;
    this.mapOpen = open && !!this.omap;
    if (this.mapOpen && this.bino) this.setBino(false);
    this.mapEl.classList.toggle('hidden', !this.mapOpen);
    this.mapView.setVisible(this.mapOpen);
    this.input.touch.setMapMode(this.mapOpen);
    this.hud.reticle.classList.toggle('hidden', this.mapOpen || this.phase !== 'ground');
    // il mouse serve per la lente; chiusa la mappa torna a guidare la visuale
    if (this.mapOpen && !was) this.input.releasePointerLock();
    else if (!this.mapOpen && was && this.phase === 'ground') this.input.requestPointerLock();
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.pipeline.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Costruisce la scena 3D a partire dai dati scaricati. */
  setWorld(data: WorldData): void {
    this.clearWorld();
    this.world = data;
    this.ground = {
      // sui ponti si cammina sull'impalcato, sopra l'alveo
      heightAt: (x, z) => data.bridges.surfaceAt(data.hf, x, z),
      coverAt: (x, z) => data.grid.at(x, z),
      radius: data.area.radius,
      // nel mais alto si procede a fatica, tra la soia e il frumento un po' meno;
      // nel bosco e nella boscaglia conta quanto è fitto il sottobosco (i tre verdi della carta)
      speedFactor: (x, z) => {
        const c = data.grid.at(x, z);
        if (c === Cover.FOREST || c === Cover.SCRUB) return vegSpeedFactor(c, x, z);
        if (c !== Cover.FARMLAND) return 1;
        const lot = lotAt(data.grid, x, z);
        return lot.edge ? 1 : CROPS[lot.crop].speed;
      },
    };
    const terrain = makeTerrainMesh(data.hf, data.grid, data.water);
    this.worldRoot.add(terrain);
    const bridges = makeBridges(data.bridges.decks, data.hf);
    if (bridges) this.worldRoot.add(bridges);
    // carreggiate d'asfalto (e porfido) con la segnaletica, sopra il terreno spianato
    const roads = makeRoads(data.features, data.hf);
    if (roads) this.worldRoot.add(roads);
    if (data.far) this.worldRoot.add(makeFarTerrain(data.far, data.hf));
    this.reach = new Reachability(data.grid, data.area.radius);
    this.clutter = new Clutter(data.hf, data.grid, LOW_END);
    this.clutter.group.visible = false;
    this.worldRoot.add(this.clutter.group);
    // prato di fili d'erba attorno al giocatore (visibile insieme agli altri dettagli del suolo)
    const [blades, patch] = QUALITY === 'alta' ? [220000, 48] : QUALITY === 'media' ? [110000, 40] : [36000, 30];
    this.grass = new GrassField(data.hf, data.grid, (terrain.material as THREE.MeshLambertMaterial).map!, blades, patch);
    this.clutter.group.add(this.grass.mesh);
    this.crops = new Crops(data.hf, data.grid, LOW_END);
    this.crops.setNear(false);
    this.worldRoot.add(this.crops.group);
    const trees = placeTrees(data.hf, data.grid);
    // capitelli, croci, cippi: piccoli ostacoli rotondi (torri e campanili sono già edifici sul suolo)
    const smallPois = data.pois.filter((q) => q.kind !== 'chiesa' && q.size < 2.5);
    this.ground.obstacles = new CircleObstacles([
      ...trees.filter((t) => trunkRadius(t) > 0).map((t) => ({ x: t.x, z: t.z, r: trunkRadius(t) })),
      ...smallPois.map((q) => ({ x: q.x, z: q.z, r: q.kind === 'monumento' ? 1.4 : q.kind === 'vetta' ? 0.9 : 0.6 })),
    ]);
    this.vegetation = new Vegetation(trees, data.half, this.renderer, LOW_END);
    this.worldRoot.add(this.vegetation.group);
    // gli alberi scalabili fuori dall'area di gioco non si possono raggiungere: niente simboli né prompt
    this.climbTrees = trees.filter((t) => t.climbable && Math.hypot(t.x, t.z) < data.area.radius - 2);
    const steps = makeClimbSteps(this.climbTrees);
    if (steps) {
      steps.name = 'climb-steps';
      this.worldRoot.add(steps);
    }
    const b = makeBuildings(data.features, data.hf);
    // chiese, campanili, capitelli, torri: riconoscibili da lontano e col binocolo
    const poiMesh = makePoiModels(data.pois, (x, z) => data.hf.heightAt(x, z));
    if (poiMesh) this.worldRoot.add(poiMesh);
    this.pois = data.pois.map((q) => {
      const base = poiGround(q, (x, z) => data.hf.heightAt(x, z));
      const top = q.kind === 'chiesa' ? base + q.height + 4 : base + q.height + (q.kind === 'vetta' && q.cross ? 5 : 0);
      return { p: q, base, top, r: q.kind === 'chiesa' ? q.size / 2 : Math.max(0.5, q.size / 2) };
    });
    this.enterable = b?.enterable ?? [];
    this.buildingRefs = b?.all ?? [];
    this.buildingGroup = b?.group ?? null;
    if (b) this.worldRoot.add(b.group);
    // bici e monopattini lungo le strade raggiungibili
    const reach = this.reach;
    this.vehicles = placeVehicles(data.grid, (x, z) => reach.ok(x, z), data.area.radius, rng(17)).map((s, i) => {
      const v: Vehicle = { ...s, home: { ...s }, obj: makeVehicleModel(s.kind, i) };
      v.obj.name = 'vehicles';
      this.worldRoot.add(v.obj);
      this.parkVehicle(v);
      return v;
    });
    this.weather.shadeMaterial(vehicleMaterial());
    this.boundary = makeBoundary(data.area.radius, data.hf);
    this.worldRoot.add(this.boundary, this.flag, this.beacon.group);
    // ombre delle nuvole su terreno, alberi, edifici, erba
    const casters = new Set(['buildings', 'bridges', 'landmarks', 'climb-steps', 'vehicles', 'control', 'beacon']);
    this.worldRoot.traverse((o) => {
      const mats = (o as THREE.Mesh).material;
      if (!mats) return;
      if ((o as THREE.Mesh).isMesh && o.name !== 'far-terrain') {
        o.receiveShadow = true;
        for (let a: THREE.Object3D | null = o; a && a !== this.worldRoot; a = a.parent) if (casters.has(a.name)) o.castShadow = true;
      }
      for (const m of Array.isArray(mats) ? mats : [mats]) if (m instanceof THREE.MeshLambertMaterial) this.weather.shadeMaterial(m);
    });
    this.omap = new OrienteeringMap(data.grid, data.hf, data.half, data.area.radius, this.climbTrees, data.pois);
    const landmarks: Landmark[] = [
      ...this.buildingRefs.map((r) => ({ x: r.cx, z: r.cz, kind: 'casa' as const, ring: r.outer })),
      ...this.climbTrees.map((t) => ({ x: t.x, z: t.z, kind: 'albero' as const })),
      ...data.pois.filter((q) => q.kind !== 'chiesa').map((q) => ({ x: q.x, z: q.z, kind: 'punto' as const })),
    ];
    this.mapView.setMap(this.omap, landmarks);
    document.getElementById('omap-interval')!.textContent = `${String(this.omap.interval).replace('.', ',')} m`;
  }

  private clearWorld(): void {
    const keep = new Set<THREE.Object3D>();
    this.flag.traverse((o) => keep.add(o));
    this.beacon.group.traverse((o) => keep.add(o));
    this.worldRoot.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry && !keep.has(o) && !o.userData.keepGeometry) m.geometry.dispose();
    });
    this.worldRoot.clear();
    this.track = null;
    this.vegetation = null;
    this.clutter = null;
    this.grass = null;
    this.crops = null;
    this.reach = null;
    this.omap = null;
    this.mapView.setMap(null, []);
    this.waypoints.clear();
    this.buildingRefs = [];
    this.buildingGroup = null;
    this.vehicles = [];
    this.pois = [];
    this.climbTrees = [];
    this.enterable = [];
  }

  /**
   * Nuova sfida: sceglie atterraggio e lanterna e avvia la caduta. Con `race` (gara condivisa) seme e
   * modo di partenza sono quelli dati, così chiunque ritrova la stessa lanterna e lo stesso meteo.
   */
  start(race?: { seed: number; mode: StartMode }): void {
    if (!this.world || !this.ground) return;
    const data = this.world;
    const seed = race?.seed ?? this.seed++;
    const mode = race?.mode ?? startMode();
    this.raceSpec = { seed, mode };
    const awake = mode === 'risveglio';
    const rand = rng(seed);
    // al risveglio si può essere ovunque nell'area, anche vicino al confine
    this.placement = choosePlacement(this.ground, rand, this.reach ?? undefined, awake ? 0.88 : 0.6);
    if (this.clutter) {
      this.clutter.group.visible = false;
      this.clutter.reset();
    }
    this.crops?.setNear(false);
    this.crops?.reset();
    this.player = new Player(this.ground);
    this.setMode({ kind: 'walk' });
    this.weather.reset(seed * 7 + 3, data.hf.max());
    const [tx, tz] = this.placement.target;
    const ty = data.hf.heightAt(tx, tz);
    this.flag.position.set(tx, ty, tz);
    this.mapView.setTarget(tx, tz);
    this.waypoints.clear();
    // i mezzi tornano ai loro posti
    for (const v of this.vehicles) {
      Object.assign(v, v.home);
      this.parkVehicle(v);
    }
    this.beacon.group.position.set(tx, ty, tz);
    this.beacon.group.visible = true;
    if (this.boundary) this.boundary.visible = true;
    if (this.track) {
      this.worldRoot.remove(this.track);
      this.track.geometry.dispose();
      this.track = null;
    }
    this.trackPts = [];

    if (awake) {
      // niente vista dall'alto: si aprono gli occhi già a terra, guardando in una direzione a caso
      this.steer.set(0, 0);
      this.hud.root.classList.remove('hidden');
      const [lx, lz] = this.placement.landing;
      this.land(lx, lz, rand() * Math.PI * 2, true);
      this.lastFrame = performance.now();
      return;
    }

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
    this.crops?.setNear(false);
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
    // schermate di pausa e di fine partita: croce su/giù per scegliere il pulsante, A per premerlo
    if ((this.phase === 'paused' || this.phase === 'review') && screenButtons(inp)) inp.confirm = false;
    if (inp.pause && this.isActive) this.pause();
    else if ((inp.pause || inp.confirm) && this.phase === 'paused') this.resume();
    else if (inp.confirm && (this.phase === 'idle' || this.phase === 'review')) this.hooks.onConfirm?.(this.phase);
    else if (inp.map && this.phase === 'ground') this.setMapOpen(!this.mapOpen);
    if (inp.bino && this.phase === 'ground') this.setBino(!this.bino);
    if (this.phase === 'ground' && this.mapOpen) {
      // mappa aperta: levetta destra = sposta la carta (o il mirino), croce = zoom, Segna = segnaposto sul mirino
      this.mapView.stick(inp.stickRX, inp.stickRY, dt);
      if (inp.zoom) this.mapView.changeZoom(inp.zoom);
      if (inp.mark) {
        const pin = this.mapView.pinAtLens();
        if (pin) this.flash(`Segnaposto ${pin.label} ${pin.kind === 'punto' ? 'sulla mappa' : pin.kind === 'casa' ? 'sulla casa' : 'sull’albero'}`);
      }
    } else if (inp.mark && this.phase === 'ground') this.markAim();

    if (this.phase === 'fall') this.updateFall(dt, inp);
    else if (this.phase === 'ground') this.updateGround(dt, inp);
    else if (this.phase === 'review') this.updateReview(dt);

    if (this.phase !== 'idle') {
      this.beacon.update(performance.now() / 1000, this.camera.position.y - this.beacon.group.position.y);
      // col binocolo gli alberi dettagliati arrivano più lontano
      this.vegetation?.updateLod(this.camera.position, Math.min(2.5, VFOV / this.camera.fov));
      this.grass?.update(this.camera.position.x, this.camera.position.z);
      waterTime.value = now / 1000;
      windTime.value = now / 1000;
      this.updateWeather(now / 1000, dt);
      this.waypoints.update(this.camera.fov / VFOV);
      this.drawCompass();
    }
    this.pipeline.setAo(this.phase === 'ground' || (this.phase === 'paused' && this.pausedFrom === 'ground'));
    if (this.debugCam) {
      const [x, y, z, yaw, pitch] = this.debugCam;
      this.camera.position.set(x, y, z);
      this.camera.rotation.set(pitch, yaw, 0);
    }
    if (QUALITY === 'leggera') this.renderer.shadowMap.needsUpdate = (this.frameNo = (this.frameNo + 1) % 2) === 0;
    this.pipeline.render(dt);
  }

  private frameNo = 0;

  private updateFall(dt: number, inp: InputState): void {
    const data = this.world!;
    const hf = data.hf;
    const R = data.area.radius;
    this.fallT += dt;
    const u = Math.min(1, this.fallT / this.fallDuration);

    // il paracadute si può guidare un po'
    const steerSpeed = R / 60;
    // levetta sinistra, o su touch la levetta della visuale
    this.steer.x += (inp.moveX || inp.stickRX) * steerSpeed * dt;
    this.steer.y -= (inp.moveY || -inp.stickRY) * steerSpeed * dt;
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

  private land(x: number, z: number, yaw = 0, awake = false): void {
    const p = this.player!;
    // atterra nel punto più vicino della zona da cui la lanterna è raggiungibile
    const [bx, bz] = this.reach?.nearest(x, z) ?? [x, z];
    this.placement!.landing = [bx, bz];
    p.placeAt(bx, bz);
    p.yaw = yaw;
    p.pitch = awake ? -0.12 : 0;
    this.trackPts = [new THREE.Vector3(bx, p.y - EYE_HEIGHT + 2, bz)];
    this.beacon.group.visible = false;
    if (this.boundary) this.boundary.visible = false;
    this.setPhase('ground');
    this.elapsed = 0;
    this.hud.alt.textContent = '';
    this.hud.msg.classList.remove('top');
    const weather = `Meteo: ${this.weather.preset.name}, vento da ${this.weather.windName()}.`;
    this.hud.msg.textContent = awake
      ? `Apri gli occhi… dove sei?\nLa lanterna è segnata sulla mappa. ${weather}`
      : `A terra! Trova la lanterna.\n${weather}`;
    if (awake) wakeUpEffect();
    const shown = this.hud.msg.textContent;
    setTimeout(() => {
      if (this.phase === 'ground' && this.hud.msg.textContent === shown) this.hud.msg.textContent = '';
    }, awake ? 8000 : 3500);
    this.camera.near = 0.2;
    this.camera.far = FAR_HALF * 1.6;
    this.camera.updateProjectionMatrix();
    if (this.clutter) {
      this.clutter.update(bx, bz);
      this.clutter.group.visible = true;
    }
    this.crops?.update(bx, bz);
    this.crops?.setNear(true);
  }

  private updateGround(dt: number, inp: InputState): void {
    const p = this.player!;
    // binocolo: si sta fermi e la visuale gira più lentamente, in proporzione all'ingrandimento
    const zoom = this.camera.fov / VFOV;
    // con la mappa aperta la levetta destra muove la lente, non la visuale
    if (this.mapOpen) inp = { ...inp, lookYaw: 0, lookPitch: 0 };
    if (this.bino)
      inp = { ...inp, moveX: 0, moveY: 0, run: false, lookYaw: inp.lookYaw * zoom, lookPitch: inp.lookPitch * zoom };
    this.updateMode(dt, inp);
    if (this.bino && this.mode.kind === 'climb') this.setBino(false);
    this.elapsed += dt;
    const fov = this.bino ? VFOV / BINO_ZOOM : VFOV;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 10);
      if (Math.abs(this.camera.fov - fov) < 0.05) this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    const [sx, sy] = this.bino ? handShake(performance.now() / 1000) : [0, 0];
    this.camera.rotation.set(p.pitch + sy, p.yaw + sx, 0);
    if (inp.view) {
      this.thirdPerson = !this.thirdPerson;
      localStorage.setItem('oa-view', this.thirdPerson ? 'terza' : 'prima');
      this.flash(this.thirdPerson ? 'Visuale in terza persona' : 'Visuale in prima persona', 1500);
      this.tpDist = 0.5;
    }
    this.placeThirdPerson(dt);
    if (this.bino) this.binoView.setBearing(p.yaw);
    this.clutter?.update(p.x, p.z);
    this.crops?.update(p.x, p.z);
    // il nome del punto di riferimento sotto il mirino (qualche volta al secondo)
    this.poiCheck -= dt;
    if (this.poiCheck <= 0) {
      this.poiCheck = 0.2;
      this.showPoi(this.mapOpen ? null : this.findAimedPoi());
    }

    const last = this.trackPts[this.trackPts.length - 1];
    if (!last || Math.hypot(last.x - p.x, last.z - p.z) > 3) this.trackPts.push(new THREE.Vector3(p.x, p.y - EYE_HEIGHT + 2, p.z));

    const t = Math.floor(this.elapsed);
    this.hud.timer.textContent = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    // velocità (a piedi o sul mezzo)
    const m = this.mode;
    const v = m.kind === 'ride' ? Math.abs(m.speed) : m.kind === 'walk' ? p.speed : 0;
    const vt = `${(v * 3.6).toFixed(1).replace('.', ',')} km/h`;
    if (this.hud.speed.textContent !== vt) this.hud.speed.textContent = vt;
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
    else if (this.mode.kind === 'walk' && Math.hypot(p.x, p.z) > R - 15) msg.textContent = BOUNDARY;
    else if (msg.textContent === BOUNDARY || msg.textContent === BREATH) msg.textContent = '';

    const [tx, tz] = this.placement!.target;
    if ((this.mode.kind === 'walk' || this.mode.kind === 'ride') && Math.hypot(p.x - tx, p.z - tz) < WIN_DISTANCE) this.finish(true);
  }

  /**
   * Terza persona (a piedi e sui mezzi): l'orientista davanti alla camera, che sta dietro e un po' in
   * alto sopra la spalla destra e si avvicina se un pendio o un edificio si mettono in mezzo. Arrampicati,
   * dentro gli edifici e col binocolo si torna agli occhi del giocatore.
   */
  private placeThirdPerson(dt: number): void {
    const p = this.player!;
    const m = this.mode;
    const on = this.thirdPerson && !this.bino && (m.kind === 'walk' || m.kind === 'ride');
    this.avatar.group.visible = on;
    if (!on) return;
    const hf = this.world!.hf;
    const ride = m.kind === 'ride' ? m.v.kind : null;
    const feet = ride ? hf.heightAt(p.x, p.z) : p.y - p.bob - EYE_HEIGHT;
    const speed = m.kind === 'ride' ? Math.abs(m.speed) : p.speed;
    this.avatar.update(dt, p.x, feet, p.z, p.yaw, speed, ride ?? (p.airborne ? 'air' : 'foot'));
    // punto di mira: sopra la spalla destra
    const cp = Math.cos(p.pitch);
    const dx = -Math.sin(p.yaw) * cp;
    const dy = Math.sin(p.pitch);
    const dz = -Math.cos(p.yaw) * cp;
    const rx = Math.cos(p.yaw);
    const rz = -Math.sin(p.yaw);
    const px = p.x + rx * 0.7;
    const py = feet + 2.05;
    const pz = p.z + rz * 0.7;
    // quanto si può arretrare senza finire nel terreno o dentro una casa
    let allowed = TP_DIST;
    for (let k = 1; k <= 8; k++) {
      const d = (TP_DIST * k) / 8;
      const x = px - dx * d;
      const y = py - dy * d;
      const z = pz - dz * d;
      if (y < hf.heightAt(x, z) + 0.35 || this.insideBuilding(x, y, z)) {
        allowed = Math.max(0.3, d - TP_DIST / 8);
        break;
      }
    }
    // avvicinarsi subito, allontanarsi con calma
    this.tpDist = allowed < this.tpDist ? allowed : this.tpDist + (allowed - this.tpDist) * Math.min(1, dt * 3);
    this.camera.position.set(px - dx * this.tpDist, py - dy * this.tpDist, pz - dz * this.tpDist);
  }

  private insideBuilding(x: number, y: number, z: number): boolean {
    for (const b of this.buildingRefs) {
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ || y > b.top) continue;
      let inside = false;
      const r = b.outer;
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [xi, zi] = r[i];
        const [xj, zj] = r[j];
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
      }
      if (inside) return true;
    }
    return false;
  }

  private setMode(m: Mode): void {
    this.mode = m;
    this.room.visible = m.kind === 'indoor';
  }

  private prompt(text: string, touchLabel: string | null): void {
    const t = this.input.touch;
    // su touch c'è il pulsante: niente tasti nel testo
    const shown = t.enabled ? text.replace(/E \/ X: /g, '') : text;
    if (this.hud.prompt.textContent !== shown) this.hud.prompt.textContent = shown;
    t.setAction(touchLabel);
  }

  /** Movimento a piedi, arrampicata e visita agli edifici; posiziona la camera. */
  private updateMode(dt: number, inp: InputState): void {
    const p = this.player!;
    const m = this.mode;
    const cam = this.camera;

    if (m.kind === 'walk') {
      // leggendo la mappa si cammina soltanto
      // con la carta davanti agli occhi (mappa ingrandita) ci si ferma
      const reading = this.mapOpen && this.mapView.zoom > 1.35;
      p.update(dt, this.mapOpen ? { ...inp, run: false, jump: false, ...(reading ? { moveX: 0, moveY: 0 } : {}) } : inp);
      cam.position.set(p.x, p.y + p.bob, p.z);
      if (p.splashed) this.flash('Splash! Salto troppo corto: torni sulla riva');
      if (p.airborne) {
        this.prompt('', null);
        return;
      }
      const veh = this.nearestVehicle(p.x, p.z);
      const tree = veh ? null : nearestClimbable(this.climbTrees, p.x, p.z);
      const bld = veh || tree ? null : nearestEnterable(this.enterable, p.x, p.z);
      if (veh) {
        const info = VEHICLE_INFO[veh.kind];
        this.prompt(`E / X: sali ${info.onIt}`, 'Sali');
        if (inp.action) {
          this.setMode({ kind: 'ride', v: veh, speed: 0, steer: 0 });
          // in sella, sulla strada dov'è parcheggiato, nella direzione del manubrio
          p.setPosition(veh.x, veh.z);
          p.yaw = veh.yaw;
          p.pitch = 0;
        }
      } else if (tree) {
        this.prompt('E / X: arrampicati sull’albero', 'Arrampicati');
        if (inp.action) {
          if (p.exhausted) return;
          const a = stepsSide(tree);
          const r = trunkRadius(tree) + 0.45;
          const top = tree.y - 0.2 + Math.max(crownBase(tree) + 2, treeTop(tree) - 1);
          this.setMode({ kind: 'climb', tree, t: 0, dir: 1, ax: tree.x + Math.cos(a) * r, az: tree.z + Math.sin(a) * r, base: p.y, top });
        }
      } else if (bld) {
        this.prompt(`E / X: entra nell’edificio (${bld.floors} piani)`, 'Entra');
        if (inp.action) {
          let win = 0;
          bld.windows.forEach((w, i) => {
            const b = bld.windows[win];
            if (Math.hypot(w.x - p.x, w.z - p.z) < Math.hypot(b.x - p.x, b.z - p.z)) win = i;
          });
          this.setMode({ kind: 'indoor', b: bld, win, floor: 0, y: bld.ground + 0.15, armed: false });
          this.faceWindow();
        }
      } else this.prompt('', null);
      return;
    }

    if (m.kind === 'ride') {
      this.updateRide(m, dt, inp);
      return;
    }

    p.look(inp);
    if (m.kind === 'climb') {
      const h = m.top - m.base;
      // senza fiato ci si ferma aggrappati al tronco
      if (!p.exhausted) {
        const step = (dt * (m.dir > 0 ? CLIMB_UP : CLIMB_DOWN)) / h;
        if (m.dir > 0) p.spend(step * h * CLIMB_COST);
        else p.rest(dt);
        m.t = Math.min(1, Math.max(0, m.t + m.dir * step));
      } else p.rest(dt);
      const k = Math.min(1, m.t / 0.12);
      cam.position.set(p.x + (m.ax - p.x) * k, m.base + h * m.t, p.z + (m.az - p.z) * k);
      this.prompt(m.dir > 0 ? 'Ti stai arrampicando…' : 'Stai scendendo…', null);
      if (m.dir > 0 && m.t >= 1) this.setMode({ kind: 'tree', tree: m.tree, ax: m.ax, az: m.az, base: m.base, top: m.top });
      else if (m.dir < 0 && m.t <= 0) this.setMode({ kind: 'walk' });
      return;
    }

    p.rest(dt);
    if (m.kind === 'tree') {
      cam.position.set(m.ax, m.top + Math.sin(performance.now() / 900) * 0.04, m.az);
      this.prompt(`In cima all’albero, a ${Math.round(m.top - m.base + 1.7)} m da terra · E / X: scendi`, 'Scendi');
      if (inp.action) this.setMode({ ...m, kind: 'climb', t: 1, dir: -1 });
      return;
    }

    // dentro un edificio
    const b = m.b;
    if (inp.action) {
      this.setMode({ kind: 'walk' });
      cam.position.set(p.x, p.y, p.z);
      return;
    }
    // levetta sinistra / frecce, o su touch la levetta della visuale
    const mx = inp.moveX || inp.stickRX;
    const my = inp.moveY || -inp.stickRY;
    const ax = Math.abs(mx);
    const ay = Math.abs(my);
    if (ax < 0.3 && ay < 0.3) m.armed = true;
    else if (m.armed && (ax > 0.6 || ay > 0.6)) {
      m.armed = false;
      if (ay >= ax) {
        const up = my > 0;
        if (up && m.floor < b.floors - 1 && !p.exhausted) {
          m.floor++;
          p.spend(STAIRS_COST);
        } else if (!up && m.floor > 0) m.floor--;
      } else {
        const n = b.windows.length;
        m.win = (m.win + (mx > 0 ? 1 : n - 1)) % n;
        this.faceWindow();
      }
    }
    m.y += (b.ground + 0.15 + m.floor * FLOOR_H - m.y) * Math.min(1, dt * 5);
    const w = b.windows[m.win];
    this.room.position.set(w.x - w.nx * 0.08, m.y, w.z - w.nz * 0.08);
    this.room.rotation.set(0, Math.atan2(-w.nx, -w.nz), 0);
    cam.position.set(w.x - w.nx * 1.75, m.y + 1.6, w.z - w.nz * 1.75);
    const keys = this.input.touch.enabled ? 'trascina il dito ↑↓ / ←→' : '↑↓ / ←→';
    this.prompt(
      `${floorName(m.floor)} (${b.floors} piani) · finestra verso ${w.dir}\n${keys}: cambia piano / finestra · E / X: esci`,
      'Esci',
    );
  }

  /** Il mezzo libero più vicino, entro portata. */
  private nearestVehicle(x: number, z: number): Vehicle | null {
    let best: Vehicle | null = null;
    let bd = MOUNT_DIST;
    for (const v of this.vehicles) {
      const d = Math.hypot(v.x - x, v.z - z);
      if (d < bd) {
        bd = d;
        best = v;
      }
    }
    return best;
  }

  /** Mezzo parcheggiato: a terra, inclinato sul cavalletto. */
  private parkVehicle(v: Vehicle): void {
    const hf = this.ground!; // con i ponti
    const h = hf.heightAt(v.x, v.z);
    // segue la pendenza della strada (muso in su in salita)
    const g = (hf.heightAt(v.x - Math.sin(v.yaw) * 0.6, v.z - Math.cos(v.yaw) * 0.6) - hf.heightAt(v.x + Math.sin(v.yaw) * 0.6, v.z + Math.cos(v.yaw) * 0.6)) / 1.2;
    v.obj.position.set(v.x, h, v.z);
    v.obj.rotation.set(tilt(g), v.yaw, PARKED_LEAN, 'YXZ');
  }

  /** In sella: si sterza con la visuale e con la levetta, si va solo su strada. */
  private updateRide(m: Extract<Mode, { kind: 'ride' }>, dt: number, inp: InputState): void {
    const p = this.player!;
    const v = m.v;
    const info = VEHICLE_INFO[v.kind];
    const hf = this.ground!; // con i ponti
    const R = this.world!.area.radius;
    // sterzo: levetta sinistra destra/sinistra, più dolce ad alta velocità
    const steerRate = 1.9 / (1 + Math.abs(m.speed) / 6);
    m.steer += (-inp.moveX - m.steer) * Math.min(1, dt * 6);
    p.yaw += m.steer * steerRate * dt;
    p.look(inp);
    const fx = -Math.sin(p.yaw);
    const fz = -Math.cos(p.yaw);
    const h0 = hf.heightAt(p.x, p.z);
    const grade = hf.heightAt(p.x + fx * 2, p.z + fz * 2) - h0;
    const g = grade / 2;
    const target = rideTarget(v.kind, inp.moveY, inp.run && !this.mapOpen, g, p.exhausted);
    const acc = target > m.speed ? 2.6 : 6;
    m.speed += Math.max(-acc * dt, Math.min(acc * dt, target - m.speed));
    // avanzamento: pieno, poi lungo i soli assi (scivola lungo il bordo della strada,
    // rallentando quanto più si punta fuori)
    const step = m.speed * dt;
    const ok = (x: number, z: number) => Math.hypot(x, z) < R && canRide(this.world!.grid.at(x, z));
    const tries: [number, number, number][] = [
      [p.x + fx * step, p.z + fz * step, 1],
      [p.x + fx * step, p.z, Math.abs(fx)],
      [p.x, p.z + fz * step, Math.abs(fz)],
    ];
    let moved = false;
    if (Math.abs(step) > 1e-4) {
      for (const [x, z, part] of tries) {
        if (part > 0.35 && ok(x, z)) {
          p.ride(x, z, dt, info.eye);
          if (part < 1) m.speed *= Math.max(0, 1 - (1 - part) * dt * 3);
          moved = true;
          break;
        }
      }
      if (!moved) {
        m.speed = 0;
        if (performance.now() - this.offRoadNote > 2500) {
          this.offRoadNote = performance.now();
          this.flash(`Fuori strada: con ${v.kind === 'bike' ? 'la bici' : 'il monopattino'} si va solo sulle strade`);
        }
      }
    }
    if (!moved) p.ride(p.x, p.z, dt, info.eye);
    p.spend(rideStamina(v.kind, Math.abs(m.speed), g, inp.run) * dt);

    // il mezzo sotto il giocatore, un po' avanti: il manubrio si vede guardando in basso
    v.x = p.x + fx * 0.22;
    v.z = p.z + fz * 0.22;
    v.yaw = p.yaw;
    v.obj.position.set(v.x, hf.heightAt(v.x, v.z), v.z);
    v.obj.rotation.set(tilt(g), p.yaw, m.steer * 0.12 * Math.min(1, Math.abs(m.speed) / 4), 'YXZ');
    const bob = Math.sin(performance.now() / 160) * 0.012 * Math.min(1, Math.abs(m.speed) / 3);
    this.camera.position.set(p.x, p.y + bob, p.z);
    this.prompt(`In ${v.kind === 'bike' ? 'bicicletta' : 'monopattino'} · ${(Math.abs(m.speed) * 3.6).toFixed(0)} km/h · solo su strada · E / X: scendi`, 'Scendi');

    if (inp.action) {
      // scende di lato, se c'è spazio; il mezzo resta parcheggiato lì
      const rx = Math.cos(p.yaw);
      const rz = -Math.sin(p.yaw);
      const sx = p.x + rx * 0.9;
      const sz = p.z + rz * 0.9;
      v.x = p.x;
      v.z = p.z;
      if (Math.hypot(sx, sz) < R && COVER_INFO[this.world!.grid.at(sx, sz)].speed > 0) p.setPosition(sx, sz);
      this.parkVehicle(v);
      this.setMode({ kind: 'walk' });
    }
  }

  /** Dentro un edificio: guarda fuori dalla finestra corrente. */
  private faceWindow(): void {
    if (this.mode.kind !== 'indoor') return;
    const w = this.mode.b.windows[this.mode.win];
    this.player!.yaw = Math.atan2(-w.nx, -w.nz);
    this.player!.pitch = -0.05;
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

/** Risveglio: palpebre che si aprono a fatica, con la vista sfocata che torna nitida. */
function wakeUpEffect(): void {
  const el = document.getElementById('wake')!;
  el.classList.remove('play');
  void el.offsetWidth; // riavvia l'animazione
  el.classList.add('play');
  window.setTimeout(() => el.classList.remove('play'), 4200);
}

/**
 * Pulsanti della schermata visibile (pausa, fine partita): la croce del joypad sposta il fuoco,
 * A preme il pulsante col fuoco. true se la conferma è già stata usata da un pulsante (anche con
 * Invio sulla tastiera, che preme da sé il pulsante col fuoco): la conferma generica va ignorata.
 */
function screenButtons(inp: InputState): boolean {
  const screen = document.querySelector<HTMLElement>('.screen:not(.hidden):not(#menu):not(#loading)');
  if (!screen) return false;
  const buttons = [...screen.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.offsetParent !== null);
  if (!buttons.length) return false;
  const focused = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (inp.nav) {
    // su = +1: il pulsante sopra
    const next = focused < 0 ? 0 : (focused - inp.nav + buttons.length) % buttons.length;
    buttons[next].focus();
    return false;
  }
  if (focused < 0) return false;
  if (inp.padConfirm) {
    buttons[focused].click();
    return true;
  }
  return inp.confirm;
}
