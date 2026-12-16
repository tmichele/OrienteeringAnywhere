/**
 * Binocolo: ingrandimento, maschera a due cerchi e rilevamento in gradi.
 * Con il binocolo ci si ferma; la sensibilità della visuale scala con l'ingrandimento.
 */

export const BINO_ZOOM = 8;

const NAMES = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];

/** Rilevamento in gradi (0 = nord, 90 = est) dalla rotazione della visuale (yaw positivo = verso ovest). */
export function bearing(yaw: number): number {
  const d = (-yaw * 180) / Math.PI;
  return Math.round(((d % 360) + 360) % 360) % 360;
}

export function bearingLabel(yaw: number): string {
  const b = bearing(yaw);
  return `${String(b).padStart(3, '0')}° ${NAMES[Math.round(b / 45) % 8]}`;
}

/** Tremolio delle mani (radianti), piccolo rispetto al campo visivo ingrandito. */
export function handShake(t: number): [number, number] {
  return [
    Math.sin(t * 1.3) * 0.0011 + Math.sin(t * 3.1 + 1) * 0.0005,
    Math.sin(t * 1.7 + 2) * 0.0008 + Math.sin(t * 2.6) * 0.0004,
  ];
}

export class BinocularsView {
  private readonly root: HTMLElement;
  private readonly mask: HTMLCanvasElement;
  private readonly label: HTMLElement;

  constructor() {
    this.root = document.getElementById('bino')!;
    this.mask = document.getElementById('bino-mask') as HTMLCanvasElement;
    this.label = document.getElementById('bino-bearing')!;
    window.addEventListener('resize', () => this.draw());
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
    if (v) this.draw();
  }

  setBearing(yaw: number): void {
    const t = bearingLabel(yaw);
    if (this.label.textContent !== t) this.label.textContent = t;
  }

  /** Nero ovunque tranne due cerchi affiancati dai bordi sfumati. */
  private draw(): void {
    const c = this.mask;
    const w = window.innerWidth;
    const h = window.innerHeight;
    c.width = w;
    c.height = h;
    const g = c.getContext('2d')!;
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'destination-out';
    const r = Math.min(h * 0.47, w * 0.3);
    for (const cx of [w / 2 - r * 0.58, w / 2 + r * 0.58]) {
      const grad = g.createRadialGradient(cx, h / 2, r * 0.86, cx, h / 2, r);
      grad.addColorStop(0, 'rgba(0,0,0,1)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(cx, h / 2, r, 0, Math.PI * 2);
      g.fill();
    }
    // leggera vignettatura dentro le lenti
    g.globalCompositeOperation = 'source-over';
    const v = g.createRadialGradient(w / 2, h / 2, r * 0.6, w / 2, h / 2, r * 1.6);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.35)');
    g.fillStyle = v;
    g.fillRect(0, 0, w, h);
  }
}
