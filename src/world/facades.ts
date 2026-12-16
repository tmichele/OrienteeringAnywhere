import * as THREE from 'three';
import type { BuildingStyle } from '../data/landcover';
import { hash2 } from './noise';

/**
 * Texture procedurali per gli edifici, disegnate su canvas. Le parti di muro sono quasi bianche:
 * il colore vero arriva dal colore per vertice, così una texture serve per tutte le tinte.
 */

/** Dimensioni in metri di una ripetizione della texture di facciata. */
export const FACADE_TILE: Record<BuildingStyle, [number, number]> = {
  house: [3.2, 3],
  block: [3, 3],
  industrial: [6, 4],
  shed: [2, 2],
  church: [5, 6],
};

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Intonaco: bianco con lieve rumore. */
function plaster(g: CanvasRenderingContext2D, w: number, h: number, seed: number, base = 238): void {
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = base - 14 * hash2(x, y, seed) - 8 * hash2(x >> 3, y >> 3, seed + 1);
      const o = (y * w + x) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = k;
      img.data[o + 3] = 255;
    }
  g.putImageData(img, 0, 0);
}

function finish(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** Finestra con vetro, telaio, davanzale ed eventuali scuri verdi (tipici del Veneto). */
function drawWindow(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  shutters: string | null,
): void {
  if (shutters) {
    g.fillStyle = shutters;
    g.fillRect(x - w * 0.52, y, w * 0.5, h);
    g.fillRect(x + w + w * 0.02, y, w * 0.5, h);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    for (let k = 0; k < h; k += 4) {
      g.fillRect(x - w * 0.52, y + k, w * 0.5, 1);
      g.fillRect(x + w + w * 0.02, y + k, w * 0.5, 1);
    }
  }
  g.fillStyle = '#f4f2ec';
  g.fillRect(x - 3, y - 3, w + 6, h + 6);
  const grad = g.createLinearGradient(x, y, x + w, y + h);
  grad.addColorStop(0, '#5d7486');
  grad.addColorStop(1, '#26333d');
  g.fillStyle = grad;
  g.fillRect(x, y, w, h);
  g.fillStyle = '#f4f2ec';
  g.fillRect(x + w / 2 - 1, y, 2, h);
  g.fillRect(x, y + h * 0.4, w, 2);
  g.fillStyle = '#d8d2c6';
  g.fillRect(x - 6, y + h + 3, w + 12, 5);
}

export function makeFacadeTextures(): Record<BuildingStyle, THREE.CanvasTexture> {
  const out = {} as Record<BuildingStyle, THREE.CanvasTexture>;

  // casa: 3.2 × 3 m, finestra con scuri verdi
  {
    const [c, g] = canvas(128, 120);
    plaster(g, 128, 120, 1);
    drawWindow(g, 46, 30, 36, 50, '#3f6b46');
    g.fillStyle = 'rgba(0,0,0,0.06)';
    g.fillRect(0, 116, 128, 4); // marcapiano
    out.house = finish(c);
  }
  // palazzina: 3 × 3 m, finestra più larga con balcone
  {
    const [c, g] = canvas(120, 120);
    plaster(g, 120, 120, 2);
    drawWindow(g, 34, 22, 52, 64, null);
    g.fillStyle = '#9c9890';
    g.fillRect(24, 92, 72, 6);
    g.fillStyle = '#5a5650';
    for (let x = 26; x < 96; x += 6) g.fillRect(x, 76, 2, 16);
    g.fillRect(24, 74, 72, 2);
    out.block = finish(c);
  }
  // capannone: 6 × 4 m, lamiera ondulata con finestre a nastro
  {
    const [c, g] = canvas(192, 128);
    plaster(g, 192, 128, 3, 228);
    g.fillStyle = 'rgba(0,0,0,0.08)';
    for (let x = 0; x < 192; x += 6) g.fillRect(x, 0, 2, 128);
    g.fillStyle = '#41505a';
    g.fillRect(0, 22, 192, 22);
    g.fillStyle = '#c9ccce';
    for (let x = 0; x < 192; x += 32) g.fillRect(x, 22, 3, 22);
    out.industrial = finish(c);
  }
  // capanno: assi di legno verticali (il colore lo dà la tinta)
  {
    const [c, g] = canvas(64, 64);
    plaster(g, 64, 64, 4, 222);
    for (let x = 0; x < 64; x += 8) {
      g.fillStyle = 'rgba(0,0,0,0.22)';
      g.fillRect(x, 0, 1, 64);
      g.fillStyle = `rgba(0,0,0,${0.05 + 0.08 * hash2(x, 0, 5)})`;
      g.fillRect(x + 1, 0, 7, 64);
    }
    out.shed = finish(c);
  }
  // chiesa: pietra a blocchi con finestra alta ad arco
  {
    const [c, g] = canvas(160, 192);
    plaster(g, 160, 192, 6, 236);
    g.strokeStyle = 'rgba(0,0,0,0.12)';
    for (let y = 0; y < 192; y += 16) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(160, y);
      g.stroke();
      for (let x = (y / 16) % 2 ? 0 : 20; x < 160; x += 40) {
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x, y + 16);
        g.stroke();
      }
    }
    g.fillStyle = '#2f3b44';
    g.fillRect(66, 60, 28, 80);
    g.beginPath();
    g.arc(80, 60, 14, Math.PI, 0);
    g.fill();
    out.church = finish(c);
  }
  return out;
}

/** Coppi: canali verticali lungo la falda e file orizzontali. 1 × 1 m. */
export function makeRoofTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(64, 64);
  plaster(g, 64, 64, 7, 232);
  for (let x = 0; x < 64; x += 16) {
    const grad = g.createLinearGradient(x, 0, x + 16, 0);
    grad.addColorStop(0, 'rgba(0,0,0,0.28)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.10)');
    grad.addColorStop(1, 'rgba(0,0,0,0.28)');
    g.fillStyle = grad;
    g.fillRect(x, 0, 16, 64);
  }
  g.fillStyle = 'rgba(0,0,0,0.18)';
  for (let y = 0; y < 64; y += 26) g.fillRect(0, y, 64, 3);
  return finish(c);
}

/** Porte: a sinistra portone in legno a pannelli, a destra serranda metallica. */
export function makeDoorTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(128, 128);
  g.fillStyle = '#6b4a2e';
  g.fillRect(0, 0, 64, 128);
  g.strokeStyle = 'rgba(0,0,0,0.35)';
  g.lineWidth = 3;
  g.strokeRect(8, 8, 22, 50);
  g.strokeRect(34, 8, 22, 50);
  g.strokeRect(8, 66, 22, 54);
  g.strokeRect(34, 66, 22, 54);
  g.fillStyle = '#d9c38a';
  g.fillRect(50, 62, 6, 4);
  g.fillStyle = '#8d949a';
  g.fillRect(64, 0, 64, 128);
  g.fillStyle = 'rgba(0,0,0,0.25)';
  for (let y = 0; y < 128; y += 6) g.fillRect(64, y, 64, 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
