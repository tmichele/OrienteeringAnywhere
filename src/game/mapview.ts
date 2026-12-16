import type { MapPin, OrienteeringMap } from '../world/omap';
import { pinShapeHit, togglePin, type Landmark } from './pins';

const LENS_CSS = 220; // diametro della lente sullo schermo (px CSS)
export const ZOOM_MIN = 2;
export const ZOOM_MAX = 6;
/** Raggio (m) entro cui un clic aggancia il segnaposto a una casa o a un albero. */
const SNAP = 14;

/**
 * La mappa aperta sullo schermo: lente d'ingrandimento che segue mouse, dito o levetta destra,
 * e segnaposto con lettere da mettere o togliere con un clic/tocco (o con il tasto Segna).
 */
export class MapView {
  pins: MapPin[] = [];
  zoom = 3;
  private omap: OrienteeringMap | null = null;
  private landmarks: Landmark[] = [];
  private target: [number, number] = [0, 0];
  /** Centro della lente, in frazioni della mappa (0..1). */
  private lx = 0.5;
  private ly = 0.5;
  /** Spostamento verticale della lente sopra il dito, su touch. */
  private lift = 0;
  private visible = false;
  private readonly canvas = document.getElementById('omap-canvas') as HTMLCanvasElement;
  private readonly lens = document.getElementById('omap-lens') as HTMLCanvasElement;
  private press: { id: number; x: number; y: number; t: number } | null = null;

  constructor() {
    const c = this.canvas;
    const local = (e: PointerEvent | WheelEvent): [number, number] => {
      const r = c.getBoundingClientRect();
      return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    };
    c.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      c.setPointerCapture?.(e.pointerId);
      this.press = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
      this.lift = e.pointerType === 'touch' ? LENS_CSS / 2 + 34 : 0;
      [this.lx, this.ly] = local(e);
      this.drawLens();
    });
    c.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' && !this.press) return;
      if (e.pointerType !== 'touch') this.lift = 0;
      [this.lx, this.ly] = local(e);
      this.drawLens();
    });
    const up = (e: PointerEvent) => {
      const p = this.press;
      if (!p || p.id !== e.pointerId) return;
      this.press = null;
      // tocco o clic breve, senza trascinare: segnaposto
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 10 && performance.now() - p.t < 450) {
        [this.lx, this.ly] = local(e);
        this.pinAtLens();
      }
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', () => (this.press = null));
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.changeZoom(e.deltaY < 0 ? 1 : -1);
    }, { passive: false });
    window.addEventListener('resize', () => this.drawLens());
  }

  /** Nuova area: mappa di base e punti a cui agganciare i segnaposto. */
  setMap(omap: OrienteeringMap | null, landmarks: Landmark[]): void {
    this.omap = omap;
    this.landmarks = landmarks;
    this.pins = [];
  }

  /** Nuova sfida: lanterna e segnaposto azzerati. */
  setTarget(tx: number, tz: number): void {
    this.target = [tx, tz];
    this.pins = [];
    this.lx = this.ly = 0.5;
    this.redraw();
  }

  setVisible(v: boolean): void {
    this.visible = v;
    if (v) this.redraw();
  }

  /** Levetta destra del joypad: sposta la lente (frazioni della mappa). */
  moveLens(dx: number, dy: number): void {
    if (!dx && !dy) return;
    this.lift = 0;
    this.lx = Math.min(1, Math.max(0, this.lx + dx));
    this.ly = Math.min(1, Math.max(0, this.ly + dy));
    this.drawLens();
  }

  changeZoom(d: number): void {
    this.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, this.zoom + d * 0.5));
    this.drawLens();
  }

  /** Mette o toglie un segnaposto al centro della lente. Restituisce il segnaposto aggiunto, se c'è. */
  pinAtLens(): MapPin | null {
    if (!this.omap) return null;
    const size = this.omap.base.width;
    const px = this.lx * size;
    const py = this.ly * size;
    // clic sul disegno di un segnaposto (testa con la lettera o gambo): lo toglie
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
    this.drawLens();
  }

  /** La lente: un cerchio che mostra ingrandita la zona sotto il suo centro. */
  private drawLens(): void {
    const lens = this.lens;
    if (!this.visible || !this.omap) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const px = Math.round(LENS_CSS * dpr);
    if (lens.width !== px) lens.width = lens.height = px;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    lens.style.left = `${this.lx * w - LENS_CSS / 2}px`;
    lens.style.top = `${this.ly * h - LENS_CSS / 2 - this.lift}px`;
    const size = this.canvas.width;
    // area della mappa (in pixel della mappa) che la lente mostra
    const span = ((LENS_CSS / this.zoom) * size) / Math.max(1, w);
    const sx = this.lx * size - span / 2;
    const sy = this.ly * size - span / 2;
    const g = lens.getContext('2d')!;
    g.clearRect(0, 0, px, px);
    g.save();
    g.beginPath();
    g.arc(px / 2, px / 2, px / 2 - 3 * dpr, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = '#fff';
    g.fillRect(0, 0, px, px);
    g.imageSmoothingEnabled = true;
    g.drawImage(this.canvas, sx, sy, span, span, 0, 0, px, px);
    // mirino al centro
    g.strokeStyle = 'rgba(0,0,0,0.55)';
    g.lineWidth = 1.5 * dpr;
    const m = px / 2;
    const k = 9 * dpr;
    g.beginPath();
    g.moveTo(m - k, m);
    g.lineTo(m - 3 * dpr, m);
    g.moveTo(m + 3 * dpr, m);
    g.lineTo(m + k, m);
    g.moveTo(m, m - k);
    g.lineTo(m, m - 3 * dpr);
    g.moveTo(m, m + 3 * dpr);
    g.lineTo(m, m + k);
    g.stroke();
    g.restore();
    // montatura della lente
    g.beginPath();
    g.arc(px / 2, px / 2, px / 2 - 3 * dpr, 0, Math.PI * 2);
    g.lineWidth = 5 * dpr;
    g.strokeStyle = '#3b3b3b';
    g.stroke();
    g.fillStyle = 'rgba(30,30,30,0.85)';
    g.font = `bold ${Math.round(12 * dpr)}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.fillText(`${this.zoom.toString().replace('.', ',')}×`, px / 2, px - 14 * dpr);
  }
}
