import * as THREE from 'three';
import { rng } from './noise';

/**
 * Texture disegnate al volo su canvas (niente file da scaricare): ciuffi d'erba e felci per i
 * dettagli vicini, e "grana" ripetibile del suolo (erba, lettiera, ghiaia, asfalto, terra) che il
 * terreno usa da vicino per non sembrare una tinta unita.
 */

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function finish(c: HTMLCanvasElement, srgb: boolean, repeat: boolean): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** Disegna una forma anche traslata di ±size, così la texture si ripete senza giunture. */
function wrapped(size: number, x: number, y: number, r: number, draw: (x: number, y: number) => void): void {
  for (const ox of [-size, 0, size])
    for (const oy of [-size, 0, size]) {
      const px = x + ox;
      const py = y + oy;
      if (px + r < 0 || py + r < 0 || px - r > size || py - r > size) continue;
      draw(px, py);
    }
}

const cache = new Map<string, THREE.Texture>();
function cached(key: string, make: () => THREE.Texture): THREE.Texture {
  let t = cache.get(key);
  if (!t) cache.set(key, (t = make()));
  return t;
}

/** Ciuffo d'erba: tanti fili sottili, verdi alla base e più chiari in punta (bianco: la tinta la dà l'istanza). */
export function grassClumpTexture(): THREE.Texture {
  return cached('grass-clump', () => {
    const [c, g] = canvas(256, 128);
    const rand = rng(41);
    // fili raccolti al centro, più bassi verso i lati: un ciuffo, non un rettangolo d'erba
    const gauss = () => (rand() + rand() + rand() - 1.5) / 1.5;
    for (let i = 0; i < 110; i++) {
      const off = gauss();
      const x = 128 + off * 112;
      const edge = 1 - off * off;
      const h = (40 + rand() * 80) * (0.35 + 0.65 * edge);
      const lean = off * 40 + (rand() - 0.5) * 30;
      const w = 1.4 + rand() * 1.8;
      const l = 0.8 + rand() * 0.25;
      const grad = g.createLinearGradient(0, 128, 0, 128 - h);
      grad.addColorStop(0, `rgb(${Math.round(150 * l)},${Math.round(175 * l)},${Math.round(120 * l)})`);
      grad.addColorStop(1, `rgb(${Math.round(235 * l)},${Math.round(245 * l)},${Math.round(190 * l)})`);
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(x - w, 128);
      g.quadraticCurveTo(x + lean * 0.2, 128 - h * 0.6, x + lean, 128 - h);
      g.quadraticCurveTo(x + lean * 0.2 + w * 0.5, 128 - h * 0.6, x + w, 128);
      g.fill();
    }
    // qualche spiga di graminacea
    for (let i = 0; i < 4; i++) {
      const x = 128 + gauss() * 70;
      const h = 100 + rand() * 24;
      g.strokeStyle = 'rgb(200,205,150)';
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(x, 128);
      g.lineTo(x + 4, 128 - h);
      g.stroke();
      g.fillStyle = 'rgb(214,206,150)';
      g.beginPath();
      g.ellipse(x + 4, 128 - h, 2.4, 7, 0.1, 0, Math.PI * 2);
      g.fill();
    }
    return finish(c, true, false);
  });
}

/** Felce: fronde arcuate con le foglioline. */
export function fernTexture(): THREE.Texture {
  return cached('fern', () => {
    const [c, g] = canvas(256, 256);
    const rand = rng(43);
    for (let f = 0; f < 7; f++) {
      const a = -Math.PI / 2 + (f - 3) * 0.32 + (rand() - 0.5) * 0.15;
      const len = 150 + rand() * 80;
      const x0 = 128;
      const y0 = 256;
      const bend = (f - 3) * 0.12;
      const pt = (t: number): [number, number] => {
        const aa = a + bend * t * 2.4;
        return [x0 + Math.cos(aa) * len * t, y0 + Math.sin(aa) * len * t + len * 0.25 * t * t];
      };
      g.strokeStyle = 'rgb(120,150,80)';
      g.lineWidth = 2;
      g.beginPath();
      for (let t = 0; t <= 1.001; t += 0.05) {
        const [x, y] = pt(t);
        if (t === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
      for (let t = 0.12; t < 0.98; t += 0.045) {
        const [x, y] = pt(t);
        const [x2, y2] = pt(t + 0.01);
        const dir = Math.atan2(y2 - y, x2 - x);
        const ll = 26 * (1 - t) + 5;
        const l = 0.75 + rand() * 0.35;
        g.fillStyle = `rgb(${Math.round(150 * l)},${Math.round(200 * l)},${Math.round(110 * l)})`;
        for (const side of [-1, 1]) {
          const da = dir + side * 1.25;
          g.beginPath();
          g.ellipse(x + Math.cos(da) * ll * 0.5, y + Math.sin(da) * ll * 0.5, ll * 0.5, 3.2, da, 0, Math.PI * 2);
          g.fill();
        }
      }
    }
    return finish(c, true, false);
  });
}

/** Fiori di prato: steli sottili con corolle bianche, gialle o lilla (una per colonna della texture). */
export function flowerTexture(): THREE.Texture {
  return cached('flowers', () => {
    const [c, g] = canvas(256, 64);
    const rand = rng(53);
    const tints = ['#f4f2ea', '#f2d040', '#c9a0e0', '#f4f2ea'];
    for (let col = 0; col < 4; col++) {
      for (let i = 0; i < 6; i++) {
        const x = col * 64 + 10 + rand() * 44;
        const h = 26 + rand() * 32;
        g.strokeStyle = 'rgb(120,150,80)';
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(x, 64);
        g.quadraticCurveTo(x + (rand() - 0.5) * 8, 64 - h / 2, x + (rand() - 0.5) * 6, 64 - h);
        g.stroke();
        const cx = x;
        const cy = 64 - h;
        g.fillStyle = tints[col];
        for (let p = 0; p < 7; p++) {
          const a = (p / 7) * Math.PI * 2;
          g.beginPath();
          g.ellipse(cx + Math.cos(a) * 3, cy + Math.sin(a) * 2, 2.6, 1.4, a, 0, Math.PI * 2);
          g.fill();
        }
        g.fillStyle = col === 1 ? '#d09020' : '#e8c030';
        g.beginPath();
        g.arc(cx, cy, 1.6, 0, Math.PI * 2);
        g.fill();
      }
    }
    return finish(c, true, false);
  });
}

/** Canne palustri: steli dritti e foglie lunghe. */
export function reedTexture(): THREE.Texture {
  return cached('reed', () => {
    const [c, g] = canvas(128, 256);
    const rand = rng(47);
    for (let i = 0; i < 28; i++) {
      const x = 6 + rand() * 116;
      const h = 150 + rand() * 100;
      const lean = (rand() - 0.5) * 20;
      const l = 0.7 + rand() * 0.4;
      g.strokeStyle = `rgb(${Math.round(170 * l)},${Math.round(185 * l)},${Math.round(120 * l)})`;
      g.lineWidth = 2 + rand() * 2;
      g.beginPath();
      g.moveTo(x, 256);
      g.quadraticCurveTo(x, 256 - h * 0.6, x + lean, 256 - h);
      g.stroke();
      if (rand() < 0.35) {
        g.fillStyle = 'rgb(140,110,80)';
        g.beginPath();
        g.ellipse(x + lean, 256 - h + 14, 3.5, 13, 0, 0, Math.PI * 2);
        g.fill();
      }
    }
    return finish(c, true, false);
  });
}

/**
 * Grana del suolo, in scala di grigi attorno a 0,5 (si moltiplica per due sul colore del terreno):
 * 0 erba, 1 lettiera del bosco, 2 ghiaia di sterrati e sentieri, 3 asfalto, 4 terra dei campi.
 */
export function groundDetailTexture(kind: 0 | 1 | 2 | 3 | 4): THREE.Texture {
  return cached(`detail-${kind}`, () => {
    const S = 256;
    const [c, g] = canvas(S, S);
    const rand = rng(100 + kind);
    g.fillStyle = 'rgb(128,128,128)';
    g.fillRect(0, 0, S, S);
    const gray = (v: number, a = 1) => `rgba(${v},${v},${v},${a})`;
    // macchie morbide a grande scala
    for (let i = 0; i < 40; i++) {
      const x = rand() * S;
      const y = rand() * S;
      const r = 20 + rand() * 50;
      const v = rand() < 0.5 ? 100 : 156;
      wrapped(S, x, y, r, (px, py) => {
        const grad = g.createRadialGradient(px, py, 0, px, py, r);
        grad.addColorStop(0, gray(v, 0.35));
        grad.addColorStop(1, gray(v, 0));
        g.fillStyle = grad;
        g.fillRect(px - r, py - r, 2 * r, 2 * r);
      });
    }
    if (kind === 0) {
      // fili d'erba visti dall'alto: trattini chiari e scuri in tutte le direzioni
      for (let i = 0; i < 4200; i++) {
        const x = rand() * S;
        const y = rand() * S;
        const a = rand() * Math.PI * 2;
        const l = 3 + rand() * 7;
        const v = rand() < 0.5 ? 70 + rand() * 40 : 170 + rand() * 50;
        wrapped(S, x, y, l, (px, py) => {
          g.strokeStyle = gray(Math.round(v), 0.55);
          g.lineWidth = 1 + rand();
          g.beginPath();
          g.moveTo(px, py);
          g.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l);
          g.stroke();
        });
      }
    } else if (kind === 1) {
      // foglie secche e rametti
      for (let i = 0; i < 900; i++) {
        const x = rand() * S;
        const y = rand() * S;
        const r = 3 + rand() * 6;
        const v = 60 + rand() * 140;
        wrapped(S, x, y, r * 2, (px, py) => {
          g.fillStyle = gray(Math.round(v), 0.6);
          g.beginPath();
          g.ellipse(px, py, r, r * 0.5, rand() * Math.PI, 0, Math.PI * 2);
          g.fill();
        });
      }
      for (let i = 0; i < 120; i++) {
        const x = rand() * S;
        const y = rand() * S;
        const a = rand() * Math.PI;
        const l = 10 + rand() * 30;
        wrapped(S, x, y, l, (px, py) => {
          g.strokeStyle = gray(50, 0.6);
          g.lineWidth = 1.5;
          g.beginPath();
          g.moveTo(px, py);
          g.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l);
          g.stroke();
        });
      }
    } else if (kind === 2 || kind === 3) {
      // sassolini (ghiaia) o granuli fini (asfalto)
      const n = kind === 2 ? 2600 : 9000;
      for (let i = 0; i < n; i++) {
        const x = rand() * S;
        const y = rand() * S;
        const r = kind === 2 ? 1.2 + rand() * 3.2 : 0.6 + rand() * 1.1;
        const v = kind === 2 ? 70 + rand() * 150 : 90 + rand() * 80;
        wrapped(S, x, y, r, (px, py) => {
          g.fillStyle = gray(Math.round(v), 0.8);
          g.beginPath();
          g.arc(px, py, r, 0, Math.PI * 2);
          g.fill();
        });
      }
      if (kind === 3)
        for (let i = 0; i < 6; i++) {
          // crepe
          let x = rand() * S;
          let y = rand() * S;
          g.strokeStyle = gray(60, 0.5);
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(x, y);
          for (let k = 0; k < 8; k++) {
            x += (rand() - 0.5) * 30;
            y += (rand() - 0.5) * 30;
            g.lineTo(x, y);
          }
          g.stroke();
        }
    } else {
      // zolle di terra
      for (let i = 0; i < 1400; i++) {
        const x = rand() * S;
        const y = rand() * S;
        const r = 2 + rand() * 6;
        const v = 70 + rand() * 120;
        wrapped(S, x, y, r, (px, py) => {
          g.fillStyle = gray(Math.round(v), 0.5);
          g.beginPath();
          g.ellipse(px, py, r, r * (0.5 + rand() * 0.5), rand() * Math.PI, 0, Math.PI * 2);
          g.fill();
        });
      }
    }
    const t = finish(c, false, true);
    t.colorSpace = THREE.NoColorSpace;
    return t;
  });
}
