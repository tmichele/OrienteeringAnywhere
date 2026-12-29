/**
 * Comandi sullo schermo per i dispositivi touch.
 *
 * In basso a sinistra i pulsanti «Cammina» e «Corri» (tenuti premuti: si va dove si guarda) e «Salta».
 * Il resto dello schermo è la levetta della visuale, "mobile": la base si sposta dove appoggi il dito
 * (durante la caduta guida il paracadute, dentro un edificio cambia piano e finestra).
 * In alto a sinistra i pulsanti di pausa, mappa, binocolo e segnaposto.
 */

const RADIUS = 60; // px: escursione massima della manopola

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
  }

  end(): void {
    this.pointer = null;
    this.value = { x: 0, y: 0 };
    this.rest();
  }

  relayout(): void {
    if (this.free) this.rest();
  }

  setLabel(label: string): void {
    const span = this.el.querySelector('span')!;
    if (span.textContent !== label) span.textContent = label;
  }
}

/** Pulsante da tenere premuto (vale finché il dito resta sopra). */
class HoldButton {
  readonly el: HTMLButtonElement;
  private pointers = new Set<number>();

  constructor(parent: HTMLElement, cls: string, label: string) {
    this.el = document.createElement('button');
    this.el.className = cls;
    this.el.textContent = label;
    this.el.setAttribute('aria-label', label);
    this.el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      this.pointers.add(e.pointerId);
      this.el.classList.add('held');
    });
    const up = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      if (!this.pointers.size) this.el.classList.remove('held');
    };
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave'] as const) this.el.addEventListener(ev, up);
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    parent.appendChild(this.el);
  }

  get held(): boolean {
    return this.pointers.size > 0;
  }

  release(): void {
    this.pointers.clear();
    this.el.classList.remove('held');
  }
}

export class TouchControls {
  readonly root: HTMLDivElement;
  private right: Stick;
  private walkBtn: HoldButton;
  private runBtn: HoldButton;
  private jumpBtn: HTMLButtonElement;
  private jumpEdge = false;
  private pauseEdge = false;
  private mapEdge = false;
  private mapBtn: HTMLButtonElement;
  private actionEdge = false;
  private binoEdge = false;
  private binoBtn: HTMLButtonElement;
  private markEdge = false;
  private markBtn: HTMLButtonElement;
  private viewEdge = false;
  private viewBtn: HTMLButtonElement;
  private actionBtn: HTMLButtonElement;
  /** true se lo schermo è touch (o forzato con ?touch=1). */
  readonly enabled: boolean;

  constructor() {
    const forced = new URLSearchParams(location.search).get('touch');
    this.enabled =
      forced === '1' || (forced !== '0' && (navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches));

    // per il CSS: messaggi e indicatori spostati dove non li coprono i pulsanti
    document.body.classList.toggle('touch-ui', this.enabled);
    this.root = document.createElement('div');
    this.root.id = 'touch';
    this.root.className = 'hidden';
    document.body.appendChild(this.root);
    this.right = new Stick(this.root, 'right', 'guarda');
    this.walkBtn = new HoldButton(this.root, 'touch-walk', 'Cammina');
    this.runBtn = new HoldButton(this.root, 'touch-run', 'Corri');
    this.jumpBtn = document.createElement('button');
    this.jumpBtn.className = 'touch-jump';
    this.jumpBtn.textContent = 'Salta';
    this.jumpBtn.setAttribute('aria-label', 'Salta');
    this.jumpBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      this.jumpEdge = true;
    });
    this.root.appendChild(this.jumpBtn);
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
    this.viewBtn = document.createElement('button');
    this.viewBtn.className = 'touch-view';
    this.viewBtn.setAttribute('aria-label', 'Prima o terza persona');
    this.viewBtn.textContent = 'Visuale';
    this.viewBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.viewEdge = true;
    });
    this.root.appendChild(this.viewBtn);
    this.actionBtn = document.createElement('button');
    this.actionBtn.className = 'touch-action hidden';
    this.actionBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.actionEdge = true;
    });
    this.root.appendChild(this.actionBtn);

    // tocco in un punto libero dello schermo: levetta della visuale
    this.root.addEventListener('pointerdown', (e) => {
      if (!this.right.free) return;
      e.preventDefault();
      this.root.setPointerCapture?.(e.pointerId);
      this.right.start(e.pointerId, e.clientX, e.clientY);
    });
    this.root.addEventListener('pointermove', (e) => {
      if (this.right.owns(e.pointerId)) this.right.move(e.clientX, e.clientY);
    });
    const end = (e: PointerEvent) => {
      if (this.right.owns(e.pointerId)) this.right.end();
    };
    this.root.addEventListener('pointerup', end);
    this.root.addEventListener('pointercancel', end);
    window.addEventListener('resize', () => this.right.relayout());
  }

  setVisible(v: boolean): void {
    const show = v && this.enabled;
    this.root.classList.toggle('hidden', !show);
    if (!show) {
      this.right.end();
      this.walkBtn.release();
      this.runBtn.release();
    }
  }

  /** Avanti (y negativa, come i joypad) finché si tiene premuto «Cammina» o «Corri». */
  get move(): StickState {
    return { x: 0, y: this.walkBtn.held || this.runBtn.held ? -1 : 0 };
  }

  get look(): StickState {
    return this.right.value;
  }

  get run(): boolean {
    return this.runBtn.held;
  }

  takeJump(): boolean {
    const j = this.jumpEdge;
    this.jumpEdge = false;
    return j;
  }

  /** Mappa, binocolo, segnaposto e i pulsanti per muoversi servono solo a terra. */
  setMapButton(v: boolean): void {
    // in caduta la levetta guida il paracadute
    this.right.setLabel(v ? 'guarda' : 'guida il paracadute');
    this.mapBtn.classList.toggle('hidden', !v);
    this.binoBtn.classList.toggle('hidden', !v);
    this.markBtn.classList.toggle('hidden', !v);
    this.viewBtn.classList.toggle('hidden', !v);
    for (const b of [this.walkBtn.el, this.runBtn.el, this.jumpBtn]) b.classList.toggle('hidden', !v);
    if (!v) {
      this.walkBtn.release();
      this.runBtn.release();
    }
  }

  /**
   * Mappa aperta: le levette si fermano e i tocchi passano alla mappa (zoom, spostamento e segnaposto);
   * restano attivi solo i pulsanti.
   */
  setMapMode(on: boolean): void {
    this.root.classList.toggle('map-mode', on);
    if (on) {
      this.right.end();
      this.runBtn.release();
    }
  }

  takeMark(): boolean {
    const m = this.markEdge;
    this.markEdge = false;
    return m;
  }

  takeView(): boolean {
    const b = this.viewEdge;
    this.viewEdge = false;
    return b;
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
