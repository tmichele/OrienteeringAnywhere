import type { MapPin, OrienteeringMap } from '../world/omap';
import { pinShapeHit, togglePin, type Landmark } from './pins';

/** Ingrandimento massimo rispetto al foglio (zoom 1 = la cartina intera con la legenda). */
export const ZOOM_MAX = 6;
/** Ogni scatto di rotella, tasto o pulsante moltiplica o divide lo zoom per questo fattore. */
const ZOOM_STEP = 1.5;
/** Raggio (m) entro cui un clic aggancia il segnaposto a una casa o a un albero. */
const SNAP = 14;
const PAPER = '251,250,245';

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Quanto la vista si è "staccata" dal foglio: 0 a zoom 1 (la cartina com'è sul foglio, con la legenda),
 * 1 da zoom ~1,7 in su (la cartina riempie lo schermo, come con l'occhio vicino alla carta).
 */
export function detach(zoom: number): number {
  return smooth(1, 1.7, zoom);
}

/**
 * Punto della mappa (in pixel della mappa, lungo un asse) da tenere come riferimento perché il punto
 * mp resti sotto lo schermo in f cambiando zoom. Vista: schermo = A + (p − l)·s, con
 * A = (1 − k)·(S + l·b) + k·C (dal foglio, in S con scala b, al centro C dello schermo).
 * null se a zoom 1 qualunque riferimento va bene.
 */
export function anchorFor(f: number, mp: number, s: number, b: number, k: number, S: number, C: number): number | null {
  const den = (1 - k) * b - s;
  if (Math.abs(den) < 1e-6 * b) return null;
  return (f - (1 - k) * S - k * C - mp * s) / den;
}

/**
 * La mappa aperta sullo schermo. A zoom 1 è il foglio con la legenda; ingrandendo (rotella, pizzico,
 * + / −, croce del joypad) la cartina si avvicina all'occhio fino a riempire lo schermo, e si sposta
 * trascinandola o con la levetta destra. Clic o tocco (o Segna sul mirino) mette o toglie i segnaposto.
 */
export class MapView {
  pins: MapPin[] = [];
  private omap: OrienteeringMap | null = null;
  private landmarks: Landmark[] = [];
  private target: [number, number] = [0, 0];
  private visible = false;
  /** Zoom attuale (animato) e voluto, rispetto al foglio. */
  zoom = 1;
  private zoomTarget = 1;
  /** Punto dello schermo che resta fermo mentre lo zoom si anima. */
  private focus: [number, number] | null = null;
  /** Punto di riferimento della vista, in pixel della mappa. */
  private lx = 0;
  private ly = 0;
  /** Mirino: a zoom 1 lo muovono mouse e levetta; ingranditi è al centro dello schermo. */
  private cur: [number, number] | null = null;
  private curFromStick = false;
  private readonly canvas = document.getElementById('omap-canvas') as HTMLCanvasElement;
  private readonly view = document.getElementById('omap-view') as HTMLCanvasElement;
  private readonly root = document.getElementById('omap') as HTMLElement;
  private pointers = new Map<number, { x: number; y: number }>();
  private press: { id: number; x: number; y: number; t: number; moved: boolean } | null = null;
  private pinch: { d: number; z: number } | null = null;
  private raf = 0;
  private dirty = true;
  private last = 0;

  constructor() {
    const v = this.view;
    v.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      v.setPointerCapture?.(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 1) this.press = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
      else {
        this.press = null;
        this.pinch = { d: this.pinchDist(), z: this.zoom };
      }
    });
    v.addEventListener('pointermove', (e) => {
      const prev = this.pointers.get(e.pointerId);
      if (e.pointerType === 'mouse') {
        this.cur = [e.clientX, e.clientY];
        this.curFromStick = false;
      }
      if (!prev) return;
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      prev.x = e.clientX;
      prev.y = e.clientY;
      if (this.pinch && this.pointers.size >= 2) {
        // pizzico: lo zoom segue le dita, attorno al punto tra le due
        const [mx, my] = this.pinchMid();
        const z = clamp((this.pinch.z * this.pinchDist()) / Math.max(1, this.pinch.d), 1, ZOOM_MAX);
        this.setZoomAround(z, mx, my);
        this.zoomTarget = z;
        this.pan(dx / 2, dy / 2);
        return;
      }
      const p = this.press;
      if (p && p.id === e.pointerId) {
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) p.moved = true;
        if (p.moved) this.pan(dx, dy);
      }
    });
    const up = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinch = null;
      const p = this.press;
      if (!p || p.id !== e.pointerId) return;
      this.press = null;
      // tocco o clic breve, senza trascinare: segnaposto in quel punto
      if (!p.moved && performance.now() - p.t < 450) this.pinAt(e.clientX, e.clientY);
    };
    v.addEventListener('pointerup', up);
    v.addEventListener('pointercancel', (e) => {
      this.pointers.delete(e.pointerId);
      this.press = null;
      this.pinch = null;
    });
    v.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomBy(e.deltaY < 0 ? 1 : -1, e.clientX, e.clientY);
    }, { passive: false });
    for (const [id, d] of [['omap-zoom-in', 1], ['omap-zoom-out', -1]] as const) {
      document.getElementById(id)?.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.changeZoom(d);
      });
    }
    window.addEventListener('resize', () => {
      this.clampAnchor();
      this.dirty = true;
    });
  }

  /** Nuova area: mappa di base e punti a cui agganciare i segnaposto. */
  setMap(omap: OrienteeringMap | null, landmarks: Landmark[]): void {
    this.omap = omap;
    this.landmarks = landmarks;
    this.pins = [];
  }

  /** Nuova sfida: lanterna e segnaposto azzerati, cartina di nuovo intera sul foglio. */
  setTarget(tx: number, tz: number): void {
    this.target = [tx, tz];
    this.pins = [];
    this.zoom = this.zoomTarget = 1;
    this.focus = null;
    this.cur = null;
    if (this.omap) this.lx = this.ly = this.omap.base.width / 2;
    this.redraw();
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.pointers.clear();
    this.press = null;
    this.pinch = null;
    if (v) {
      this.redraw();
      this.last = performance.now();
      if (!this.raf) this.raf = requestAnimationFrame(() => this.tick());
    }
  }

  /** Levetta destra: ingranditi sposta la cartina, a zoom 1 muove il mirino sul foglio. */
  stick(x: number, y: number, dt: number): void {
    if (!x && !y) return;
    const speed = 650 * dt; // px dello schermo al secondo a levetta piena
    if (this.zoom > 1.05) {
      this.pan(-x * speed, -y * speed);
      return;
    }
    const r = this.canvas.getBoundingClientRect();
    const [cx, cy] = this.cur ?? [r.left + r.width / 2, r.top + r.height / 2];
    this.cur = [clamp(cx + x * speed * 0.6, r.left, r.right), clamp(cy + y * speed * 0.6, r.top, r.bottom)];
    this.curFromStick = true;
    this.dirty = true;
  }

  /** + / − / croce / pulsanti: zoom attorno al mirino. */
  changeZoom(d: number): void {
    const [fx, fy] = this.crosshair();
    this.zoomBy(d, fx, fy);
  }

  /** Mette o toglie un segnaposto sotto il mirino. Restituisce il segnaposto aggiunto, se c'è. */
  pinAtLens(): MapPin | null {
    const [x, y] = this.crosshair();
    return this.pinAt(x, y);
  }

  // —— vista ——

  /** Il foglio: posizione e scala della cartina a zoom 1 (pixel CSS per pixel della mappa). */
  private sheet(): { x: number; y: number; b: number } {
    const r = this.canvas.getBoundingClientRect();
    const size = this.omap?.base.width ?? 1;
    return { x: r.left, y: r.top, b: Math.max(1e-3, r.width / size) };
  }

  /** Trasformazione attuale: schermo = o + p·s. */
  private transform(): { ox: number; oy: number; s: number } {
    const sh = this.sheet();
    const k = detach(this.zoom);
    const s = sh.b * this.zoom;
    const ax = (1 - k) * (sh.x + this.lx * sh.b) + k * (window.innerWidth / 2);
    const ay = (1 - k) * (sh.y + this.ly * sh.b) + k * (window.innerHeight / 2);
    return { ox: ax - this.lx * s, oy: ay - this.ly * s, s };
  }

  private toMap(x: number, y: number): [number, number] {
    const t = this.transform();
    return [(x - t.ox) / t.s, (y - t.oy) / t.s];
  }

  /** Mirino: centro dello schermo quando la cartina lo riempie, altrimenti il cursore (o il centro del foglio). */
  private crosshair(): [number, number] {
    if (detach(this.zoom) > 0.5) return [window.innerWidth / 2, window.innerHeight / 2];
    if (this.cur) return this.cur;
    const r = this.canvas.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }

  private zoomBy(d: number, fx: number, fy: number): void {
    this.zoomTarget = clamp(this.zoomTarget * (d > 0 ? ZOOM_STEP : 1 / ZOOM_STEP), 1, ZOOM_MAX);
    if (this.zoomTarget < 1.02) this.zoomTarget = 1;
    this.focus = [fx, fy];
    this.dirty = true;
  }

  /** Cambia lo zoom tenendo fermo il punto della mappa che sta sotto (fx, fy). */
  private setZoomAround(z: number, fx: number, fy: number): void {
    const [mx, my] = this.toMap(fx, fy);
    this.zoom = z;
    const sh = this.sheet();
    const k = detach(z);
    const s = sh.b * z;
    const nx = anchorFor(fx, mx, s, sh.b, k, sh.x, window.innerWidth / 2);
    const ny = anchorFor(fy, my, s, sh.b, k, sh.y, window.innerHeight / 2);
    if (nx !== null) this.lx = nx;
    if (ny !== null) this.ly = ny;
    this.clampAnchor();
    this.dirty = true;
  }

  /** Sposta la cartina di (dx, dy) pixel dello schermo. */
  private pan(dx: number, dy: number): void {
    if (this.zoom < 1.02) return;
    const sh = this.sheet();
    const k = detach(this.zoom);
    // la vista si sposta di (s − (1 − k)·b) pixel dello schermo per pixel di mappa del riferimento
    const rate = sh.b * this.zoom - (1 - k) * sh.b;
    this.lx -= dx / rate;
    this.ly -= dy / rate;
    this.clampAnchor();
    this.dirty = true;
  }

  /** Il riferimento resta tale che la cartina copra lo schermo (o resti centrata se più piccola). */
  private clampAnchor(): void {
    if (!this.omap) return;
    const size = this.omap.base.width;
    const k = detach(this.zoom);
    const s = this.sheet().b * this.zoom;
    const lim = (half: number): [number, number] => {
      const lo = half / s;
      const hi = size - half / s;
      return lo > hi ? [size / 2, size / 2] : [lo, hi];
    };
    const [x0, x1] = lim(window.innerWidth / 2);
    const [y0, y1] = lim(window.innerHeight / 2);
    // vicino al foglio basta restare dentro la cartina
    this.lx = clamp(this.lx, k * x0, size - k * (size - x1));
    this.ly = clamp(this.ly, k * y0, size - k * (size - y1));
  }

  private pinchDist(): number {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 1;
  }

  private pinchMid(): [number, number] {
    const [a, b] = [...this.pointers.values()];
    return a && b ? [(a.x + b.x) / 2, (a.y + b.y) / 2] : [0, 0];
  }

  /** Segnaposto nel punto dello schermo (x, y): toglie quello cliccato, o ne mette uno (agganciato). */
  private pinAt(sx: number, sy: number): MapPin | null {
    if (!this.omap) return null;
    const size = this.omap.base.width;
    const [px, py] = this.toMap(sx, sy);
    if (px < 0 || py < 0 || px > size || py > size) return null;
    for (let i = this.pins.length - 1; i >= 0; i--) {
      const [x, y] = this.omap.toPx(this.pins[i].x, this.pins[i].z);
      if (pinShapeHit(px, py, x, y, this.omap.pinSize)) {
        this.pins = this.pins.filter((_, k) => k !== i);
        this.redraw();
        return null;
      }
    }
    const [x, z] = this.omap.toWorld(px, py);
    const before = this.pins.length;
    this.pins = togglePin(this.pins, x, z, this.landmarks, SNAP);
    this.redraw();
    return this.pins.length > before ? this.pins[this.pins.length - 1] : null;
  }

  private redraw(): void {
    if (!this.omap) return;
    this.omap.draw(this.canvas, this.target[0], this.target[1], this.pins);
    this.dirty = true;
  }

  private tick(): void {
    this.raf = 0;
    if (!this.visible) return;
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (Math.abs(this.zoom - this.zoomTarget) > 1e-3 && !this.pinch) {
      // zoom morbido (in scala logaritmica), attorno al punto scelto
      const lz = Math.log(this.zoom);
      const lt = Math.log(this.zoomTarget);
      let z = Math.exp(lz + (lt - lz) * Math.min(1, dt * 11));
      if (Math.abs(z - this.zoomTarget) < 2e-3) z = this.zoomTarget;
      const [fx, fy] = this.focus ?? this.crosshair();
      this.setZoomAround(z, fx, fy);
    }
    if (this.dirty) this.render();
    this.raf = requestAnimationFrame(() => this.tick());
  }

  private render(): void {
    this.dirty = false;
    const v = this.view;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = window.innerWidth;
    const H = window.innerHeight;
    if (v.width !== Math.round(W * dpr) || v.height !== Math.round(H * dpr)) {
      v.width = Math.round(W * dpr);
      v.height = Math.round(H * dpr);
    }
    const g = v.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const k = detach(this.zoom);
    this.root.classList.toggle('zoomed', k > 0.5);
    this.root.style.setProperty('--detach', k.toFixed(3));
    if (!this.omap || k <= 0) {
      if (this.curFromStick && this.cur) this.drawCrosshair(g, this.cur[0], this.cur[1], 1);
      return;
    }
    // la carta che si avvicina copre il foglio e la legenda
    g.fillStyle = `rgba(${PAPER},${k})`;
    g.fillRect(0, 0, W, H);
    const t = this.transform();
    const size = this.omap.base.width;
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.canvas, t.ox, t.oy, size * t.s, size * t.s);
    // bordi in ombra, come guardando la carta da vicino
    const vg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.6);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, `rgba(40,30,10,${0.28 * k})`);
    g.fillStyle = vg;
    g.fillRect(0, 0, W, H);
    if (k > 0.5) this.drawCrosshair(g, W / 2, H / 2, k);
    else if (this.curFromStick && this.cur) this.drawCrosshair(g, this.cur[0], this.cur[1], 1);
    // livello di zoom sotto i pulsanti + e − (in basso c'è la barra della stamina)
    const zb = document.querySelector('.omap-zoom')?.getBoundingClientRect();
    g.fillStyle = `rgba(30,30,30,${0.8 * k})`;
    g.font = 'bold 13px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(`${this.zoom.toFixed(1).replace('.', ',')}×`, zb ? zb.left + zb.width / 2 : W - 37, zb ? zb.bottom + 20 : H / 2 + 80);
  }

  private drawCrosshair(g: CanvasRenderingContext2D, x: number, y: number, a: number): void {
    g.strokeStyle = `rgba(0,0,0,${0.6 * a})`;
    g.lineWidth = 1.5;
    g.beginPath();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      g.moveTo(x + dx * 4, y + dy * 4);
      g.lineTo(x + dx * 12, y + dy * 12);
    }
    g.stroke();
  }
}
