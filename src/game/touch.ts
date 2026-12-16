/**
 * Joypad virtuali sullo schermo per i dispositivi touch.
 *
 * Metà sinistra dello schermo: levetta di movimento (spinta fino in fondo = corsa).
 * Metà destra: levetta della visuale. Le levette sono "mobili": la base si sposta dove appoggi il dito.
 * In alto a sinistra i pulsanti di pausa e della mappa.
 */

const RADIUS = 60; // px: escursione massima della manopola
const RUN_THRESHOLD = 0.9;

export interface StickState {
  x: number; // destra positiva, in [-1, 1]
  y: number; // in basso positivo (come i joypad)
}

/** Converte lo spostamento del dito (px) in valori della levetta, limitati al cerchio unitario. */
export function stickFromDrag(dx: number, dy: number, radius = RADIUS): StickState {
  const d = Math.hypot(dx, dy);
  if (d === 0) return { x: 0, y: 0 };
  const k = Math.min(d, radius) / radius / d;
  return { x: dx * k, y: dy * k };
}

class Stick {
  readonly el: HTMLDivElement;
  private knob: HTMLDivElement;
  private pointer: number | null = null;
  private ox = 0;
  private oy = 0;
  value: StickState = { x: 0, y: 0 };

  constructor(
    parent: HTMLElement,
    private side: 'left' | 'right',
    label: string,
  ) {
    this.el = document.createElement('div');
    this.el.className = `touch-stick ${side}`;
    this.el.innerHTML = `<div class="touch-base"><span>${label}</span></div><div class="touch-knob"></div>`;
    this.knob = this.el.querySelector('.touch-knob') as HTMLDivElement;
    parent.appendChild(this.el);
    this.rest();
  }

  /** Posizione di riposo della base, in basso sul suo lato. */
  private rest(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const m = Math.max(90, Math.min(w, h) * 0.17);
    this.place(this.side === 'left' ? m : w - m, h - m);
    this.el.classList.remove('active');
  }

  private place(x: number, y: number): void {
    this.ox = x;
    this.oy = y;
    this.el.style.transform = `translate(${x}px, ${y}px)`;
    this.knob.style.transform = 'translate(-50%, -50%)';
  }

  owns(id: number): boolean {
    return this.pointer === id;
  }

  get free(): boolean {
    return this.pointer === null;
  }

  start(id: number, x: number, y: number): void {
    this.pointer = id;
    this.place(x, y);
    this.el.classList.add('active');
    this.value = { x: 0, y: 0 };
  }

  move(x: number, y: number): void {
    const v = stickFromDrag(x - this.ox, y - this.oy);
    this.value = v;
    this.knob.style.transform = `translate(calc(-50% + ${v.x * RADIUS}px), calc(-50% + ${v.y * RADIUS}px))`;
    this.el.classList.toggle('full', Math.hypot(v.x, v.y) >= RUN_THRESHOLD);
  }

  end(): void {
    this.pointer = null;
    this.value = { x: 0, y: 0 };
    this.el.classList.remove('full');
    this.rest();
  }

  relayout(): void {
    if (this.free) this.rest();
  }
}

export class TouchControls {
  readonly root: HTMLDivElement;
  private left: Stick;
  private right: Stick;
  private pauseEdge = false;
  private mapEdge = false;
  private mapBtn: HTMLButtonElement;
  private actionEdge = false;
  private binoEdge = false;
  private binoBtn: HTMLButtonElement;
  private markEdge = false;
  private markBtn: HTMLButtonElement;
  private actionBtn: HTMLButtonElement;
  /** true se lo schermo è touch (o forzato con ?touch=1). */
  readonly enabled: boolean;

  constructor() {
    const forced = new URLSearchParams(location.search).get('touch');
    this.enabled =
      forced === '1' || (forced !== '0' && (navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches));

    this.root = document.createElement('div');
    this.root.id = 'touch';
    this.root.className = 'hidden';
    document.body.appendChild(this.root);
    this.left = new Stick(this.root, 'left', 'muovi');
    this.right = new Stick(this.root, 'right', 'guarda');
    const pause = document.createElement('button');
    pause.className = 'touch-pause';
    pause.setAttribute('aria-label', 'Pausa');
    pause.textContent = 'II';
    pause.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.pauseEdge = true;
    });
    this.root.appendChild(pause);
    this.mapBtn = document.createElement('button');
    this.mapBtn.className = 'touch-map';
    this.mapBtn.setAttribute('aria-label', 'Mappa');
    this.mapBtn.textContent = 'Mappa';
    this.mapBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.mapEdge = true;
    });
    this.root.appendChild(this.mapBtn);
    this.binoBtn = document.createElement('button');
    this.binoBtn.className = 'touch-bino';
    this.binoBtn.setAttribute('aria-label', 'Binocolo');
    this.binoBtn.textContent = 'Binocolo';
    this.binoBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.binoEdge = true;
    });
    this.root.appendChild(this.binoBtn);
    this.markBtn = document.createElement('button');
    this.markBtn.className = 'touch-mark';
    this.markBtn.setAttribute('aria-label', 'Segna');
    this.markBtn.textContent = 'Segna';
    this.markBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.markEdge = true;
    });
    this.root.appendChild(this.markBtn);
    this.actionBtn = document.createElement('button');
    this.actionBtn.className = 'touch-action hidden';
    this.actionBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.actionEdge = true;
    });
    this.root.appendChild(this.actionBtn);

    this.root.addEventListener('pointerdown', (e) => {
      const stick = e.clientX < window.innerWidth / 2 ? this.left : this.right;
      if (!stick.free) return;
      e.preventDefault();
      this.root.setPointerCapture?.(e.pointerId);
      stick.start(e.pointerId, e.clientX, e.clientY);
    });
    this.root.addEventListener('pointermove', (e) => {
      for (const s of [this.left, this.right]) if (s.owns(e.pointerId)) s.move(e.clientX, e.clientY);
    });
    const end = (e: PointerEvent) => {
      for (const s of [this.left, this.right]) if (s.owns(e.pointerId)) s.end();
    };
    this.root.addEventListener('pointerup', end);
    this.root.addEventListener('pointercancel', end);
    window.addEventListener('resize', () => {
      this.left.relayout();
      this.right.relayout();
    });
  }

  setVisible(v: boolean): void {
    const show = v && this.enabled;
    this.root.classList.toggle('hidden', !show);
    if (!show) {
      this.left.end();
      this.right.end();
    }
  }

  get move(): StickState {
    return this.left.value;
  }

  get look(): StickState {
    return this.right.value;
  }

  get run(): boolean {
    const v = this.left.value;
    return Math.hypot(v.x, v.y) >= RUN_THRESHOLD;
  }

  /** Il pulsante della mappa serve solo a terra. */
  setMapButton(v: boolean): void {
    this.mapBtn.classList.toggle('hidden', !v);
    this.binoBtn.classList.toggle('hidden', !v);
    this.markBtn.classList.toggle('hidden', !v);
  }

  /**
   * Mappa aperta: le levette si fermano e i tocchi passano alla mappa (lente e segnaposto);
   * restano attivi solo i pulsanti.
   */
  setMapMode(on: boolean): void {
    this.root.classList.toggle('map-mode', on);
    if (on) {
      this.left.end();
      this.right.end();
    }
  }

  takeMark(): boolean {
    const m = this.markEdge;
    this.markEdge = false;
    return m;
  }

  takeBino(): boolean {
    const b = this.binoEdge;
    this.binoEdge = false;
    return b;
  }

  /** Pulsante contestuale (arrampicati, entra, scendi, esci); null = nascosto. */
  setAction(label: string | null): void {
    this.actionBtn.classList.toggle('hidden', !label);
    if (label && this.actionBtn.textContent !== label) this.actionBtn.textContent = label;
  }

  takeAction(): boolean {
    const a = this.actionEdge;
    this.actionEdge = false;
    return a;
  }

  takeMap(): boolean {
    const m = this.mapEdge;
    this.mapEdge = false;
    return m;
  }

  takePause(): boolean {
    const p = this.pauseEdge;
    this.pauseEdge = false;
    return p;
  }
}
