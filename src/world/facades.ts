import * as THREE from 'three';
import { hash2 } from './noise';

/**
 * Texture procedurali per gli edifici, disegnate su canvas. Le parti di muro sono quasi bianche:
 * il colore vero arriva dal colore per vertice, così una texture serve per tutte le tinte.
 *
 * Ogni ripetizione orizzontale contiene una sola apertura (finestra, arco…) al centro, con muro
 * pieno ai due lati: i muri usano un numero intero di ripetizioni, così le finestre non vengono
 * tagliate negli spigoli e tra due finestre vicine c'è sempre un tratto di muro.
 */
export type Facade =
  | 'verdi' // intonaco, finestre con scuri verdi (la casa veneta tipica)
  | 'legno' // intonaco, scuri in legno
  | 'tapparelle' // intonaco, finestre con avvolgibili (case più recenti)
  | 'palazzina' // condominio: finestre larghe con avvolgibili
  | 'mattoni' // mattoni a vista, finestre con arco ribassato
  | 'pietra' // muratura di pietra (colli)
  | 'fienile' // barchessa: archi aperti tra pilastri di mattoni
  | 'assi' // capanno in assi di legno
  | 'pannelli' // capannone in pannelli di cemento con finestre a nastro
  | 'lamiera' // capannone in lamiera ondulata
  | 'chiesa'; // pietra a conci con finestre alte ad arco

/** Dimensioni in metri di una ripetizione della texture. In verticale una ripetizione è un piano. */
export const FACADE_TILE: Record<Facade, [number, number]> = {
  verdi: [3.2, 3],
  legno: [3.2, 3],
  tapparelle: [3.2, 3],
  palazzina: [3, 3],
  mattoni: [3.2, 3],
  pietra: [3.2, 3],
  fienile: [4.6, 6.2],
  assi: [2, 2],
  pannelli: [5, 4],
  lamiera: [6, 4],
  chiesa: [5, 6],
};

/** Coordinata u di un tratto di muro pieno (senza aperture), per muri corti, zoccoli e cornici. */
export const BLANK_U: [number, number] = [0.02, 0.12];

/** Pixel per metro delle texture di facciata. */
const PX = 80;

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = Math.round(w);
  c.height = Math.round(h);
  return [c, c.getContext('2d')!];
}

/** Intonaco: bianco con lieve rumore e qualche macchia (umidità, rappezzi). */
function plaster(g: CanvasRenderingContext2D, w: number, h: number, seed: number, base = 238): void {
  w = Math.round(w);
  h = Math.round(h);
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = base - 12 * hash2(x, y, seed) - 7 * hash2(x >> 3, y >> 3, seed + 1) - 6 * hash2(x >> 5, y >> 5, seed + 2);
      const o = (y * w + x) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = k;
      img.data[o + 3] = 255;
    }
  g.putImageData(img, 0, 0);
}

/** Mattoni a vista: corsi di 6,5 cm sfalsati, ogni mattone con la sua tonalità; malta più chiara. */
function bricks(g: CanvasRenderingContext2D, w: number, h: number, seed: number): void {
  g.fillStyle = '#f2efe8';
  g.fillRect(0, 0, w, h);
  const bh = 0.065 * PX;
  const bw = 0.25 * PX;
  for (let r = 0, y = 0; y < h; r++, y += bh) {
    for (let x = r % 2 ? -bw / 2 : 0; x < w; x += bw) {
      const k = Math.round(150 + 55 * hash2(Math.round(x), r, seed));
      g.fillStyle = `rgb(${k},${k},${k})`;
      g.fillRect(Math.round(x) + 1, Math.round(y) + 1, Math.round(bw) - 1, Math.round(bh) - 1);
    }
  }
}

/** Pietra: conci irregolari a corsi, malta chiara. */
function stones(g: CanvasRenderingContext2D, w: number, h: number, seed: number): void {
  g.fillStyle = '#efece4';
  g.fillRect(0, 0, w, h);
  let y = 0;
  for (let r = 0; y < h; r++) {
    const rh = Math.round((0.16 + 0.12 * hash2(r, 0, seed)) * PX);
    let x = -Math.round(hash2(r, 1, seed) * 30);
    for (let k = 0; x < w; k++) {
      const sw = Math.round((0.22 + 0.3 * hash2(r, k, seed + 1)) * PX);
      const v = Math.round(165 + 60 * hash2(r, k, seed + 2));
      g.fillStyle = `rgb(${v},${v},${v - 4})`;
      g.fillRect(x + 2, y + 2, sw - 3, rh - 3);
      x += sw;
    }
    y += rh;
  }
}

function finish(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

type Shutter = { color: string; slats: boolean } | null;

/**
 * Finestra vista da fuori: mazzetta in ombra (la finestra è incassata nel muro), telaio bianco a due
 * ante, vetri che riflettono il cielo, davanzale di pietra con la sua ombra, eventuali scuri aperti o
 * avvolgibile mezzo abbassato. (x, y) è l'angolo in alto a sinistra del vano.
 */
function drawWindow(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, shutter: Shutter, roller = 0): void {
  const frame = '#f1eee6';
  if (shutter) {
    const sw = w / 2;
    for (const sx of [x - sw - 2, x + w + 2]) {
      g.fillStyle = shutter.color;
      g.fillRect(sx, y - 2, sw, h + 2);
      g.fillStyle = 'rgba(0,0,0,0.28)';
      if (shutter.slats) for (let k = 4; k < h - 2; k += 5) g.fillRect(sx + 3, y + k, sw - 6, 2);
      else {
        g.fillRect(sx + sw / 2 - 1, y, 2, h);
        g.fillRect(sx + 4, y + h * 0.33, sw - 8, 2);
        g.fillRect(sx + 4, y + h * 0.66, sw - 8, 2);
      }
      g.fillStyle = 'rgba(0,0,0,0.18)';
      g.fillRect(sx + sw - 2, y - 2, 2, h + 2);
    }
  }
  // mazzetta: il vano è incassato, i lati in alto e a sinistra fanno ombra
  g.fillStyle = 'rgba(60,55,50,0.55)';
  g.fillRect(x, y, w, h);
  const ix = x + 5;
  const iy = y + 6;
  const iw = w - 8;
  const ih = h - 8;
  // vetri: riflesso del cielo in alto, interno scuro in basso
  const grad = g.createLinearGradient(ix, iy, ix + iw * 0.4, iy + ih);
  grad.addColorStop(0, '#8ea8bb');
  grad.addColorStop(0.45, '#4c6273');
  grad.addColorStop(1, '#1d262e');
  g.fillStyle = grad;
  g.fillRect(ix, iy, iw, ih);
  if (roller > 0) {
    // avvolgibile: stecche orizzontali che coprono la parte alta del vetro
    const rh = ih * roller;
    g.fillStyle = '#cfcac0';
    g.fillRect(ix, iy, iw, rh);
    g.fillStyle = 'rgba(0,0,0,0.16)';
    for (let k = 3; k < rh; k += 4) g.fillRect(ix, iy + k, iw, 1);
  }
  // telaio a due ante con traverso
  g.strokeStyle = frame;
  g.lineWidth = 3;
  g.strokeRect(ix + 1.5, iy + 1.5, iw - 3, ih - 3);
  g.fillStyle = frame;
  g.fillRect(ix + iw / 2 - 1.5, iy, 3, ih);
  g.fillRect(ix, iy + Math.max(ih * roller, ih * 0.62), iw, 2);
  // davanzale sporgente e la sua ombra sul muro
  g.fillStyle = '#e4dfd4';
  g.fillRect(x - 6, y + h, w + 12, 6);
  g.fillStyle = 'rgba(0,0,0,0.16)';
  g.fillRect(x - 5, y + h + 6, w + 10, 4);
}

/** Texture di facciata, una per tipo. Origine in basso: v = 0 è il pavimento del piano. */
export function makeFacadeTextures(): Record<Facade, THREE.CanvasTexture> {
  const out = {} as Record<Facade, THREE.CanvasTexture>;
  const W32 = 3.2 * PX;
  const H3 = 3 * PX;
  // finestra di casa: 0,9 × 1,3 m, davanzale a 1 m dal pavimento
  const houseWindow = (g: CanvasRenderingContext2D, shutter: Shutter, roller = 0) => {
    const w = 0.9 * PX;
    const h = 1.3 * PX;
    drawWindow(g, (W32 - w) / 2, H3 - 1.0 * PX - h, w, h, shutter, roller);
  };
  {
    const [c, g] = canvas(W32, H3);
    plaster(g, W32, H3, 1);
    houseWindow(g, { color: '#3d6a47', slats: true });
    out.verdi = finish(c);
  }
  {
    const [c, g] = canvas(W32, H3);
    plaster(g, W32, H3, 11);
    houseWindow(g, { color: '#6e4b2f', slats: false });
    out.legno = finish(c);
  }
  {
    const [c, g] = canvas(W32, H3);
    plaster(g, W32, H3, 12);
    houseWindow(g, null, 0.3);
    // cassonetto dell'avvolgibile sopra il vano
    g.fillStyle = 'rgba(0,0,0,0.08)';
    g.fillRect((W32 - 0.9 * PX) / 2 - 4, H3 - 1.0 * PX - 1.3 * PX - 14, 0.9 * PX + 8, 10);
    out.tapparelle = finish(c);
  }
  {
    // palazzina: portafinestra 1,2 × 2,2 m (si apre sui balconi), avvolgibile a metà
    const W = 3 * PX;
    const [c, g] = canvas(W, H3);
    plaster(g, W, H3, 2);
    drawWindow(g, (W - 1.2 * PX) / 2, H3 - 0.05 * PX - 2.2 * PX, 1.2 * PX, 2.2 * PX, null, 0.45);
    g.fillStyle = 'rgba(0,0,0,0.07)';
    g.fillRect(0, H3 - 4, W, 4); // marcapiano
    out.palazzina = finish(c);
  }
  {
    // mattoni: finestra con piattabanda ad arco ribassato e scuri di legno
    const [c, g] = canvas(W32, H3);
    bricks(g, W32, H3, 3);
    const w = 0.9 * PX;
    const h = 1.3 * PX;
    const x = (W32 - w) / 2;
    const y = H3 - 1.0 * PX - h;
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.beginPath();
    g.ellipse(x + w / 2, y + 2, w / 2 + 8, 16, 0, Math.PI, 0);
    g.fill();
    drawWindow(g, x, y, w, h, { color: '#5b3f28', slats: false });
    out.mattoni = finish(c);
  }
  {
    const [c, g] = canvas(W32, H3);
    stones(g, W32, H3, 4);
    const w = 0.8 * PX;
    const h = 1.2 * PX;
    const x = (W32 - w) / 2;
    const y = H3 - 1.0 * PX - h;
    g.fillStyle = '#f4f1ea'; // contorno in pietra lavorata
    g.fillRect(x - 8, y - 8, w + 16, h + 16);
    drawWindow(g, x, y, w, h, { color: '#5b3f28', slats: false });
    out.pietra = finish(c);
  }
  {
    // barchessa: pilastri di mattoni e un grande arco aperto (buio dentro), aperture del fienile sopra
    const W = 4.6 * PX;
    const H = 6.2 * PX;
    const [c, g] = canvas(W, H);
    bricks(g, W, H, 5);
    const aw = 3.2 * PX;
    const ax = (W - aw) / 2;
    const top = H - 3.9 * PX; // imposta dell'arco
    g.fillStyle = 'rgba(255,255,255,0.4)'; // ghiera dell'arco
    g.beginPath();
    g.arc(W / 2, top, aw / 2 + 10, Math.PI, 0);
    g.lineTo(ax + aw + 10, H);
    g.lineTo(ax - 10, H);
    g.fill();
    const dark = g.createLinearGradient(0, top - aw / 2, 0, H);
    dark.addColorStop(0, '#1b1612');
    dark.addColorStop(1, '#3a3027');
    g.fillStyle = dark;
    g.beginPath();
    g.arc(W / 2, top, aw / 2, Math.PI, 0);
    g.lineTo(ax + aw, H);
    g.lineTo(ax, H);
    g.fill();
    for (const fx of [W * 0.3, W * 0.7]) {
      g.fillStyle = '#2a221c';
      g.fillRect(fx - 18, 0.35 * PX, 36, 44);
      g.fillStyle = 'rgba(240,235,225,0.9)';
      for (let k = 0; k < 4; k++) g.fillRect(fx - 18 + k * 12, 0.35 * PX, 3, 44);
    }
    out.fienile = finish(c);
  }
  {
    // assi di legno verticali con coprigiunti
    const W = 2 * PX;
    const [c, g] = canvas(W, W);
    plaster(g, W, W, 6, 220);
    for (let x = 0; x < W; x += 16) {
      g.fillStyle = `rgba(0,0,0,${0.04 + 0.1 * hash2(x, 0, 5)})`;
      g.fillRect(x + 2, 0, 14, W);
      g.fillStyle = 'rgba(0,0,0,0.3)';
      g.fillRect(x, 0, 2, W);
      g.fillStyle = 'rgba(255,255,255,0.12)';
      g.fillRect(x + 2, 0, 1, W);
    }
    for (let k = 0; k < 40; k++) {
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.fillRect(Math.floor(hash2(k, 1, 7) * W), Math.floor(hash2(k, 2, 7) * W), 2, 2); // nodi e chiodi
    }
    out.assi = finish(c);
  }
  {
    // capannone prefabbricato: pannelli di cemento di 2,5 m, finestra a nastro in alto
    const W = 5 * PX;
    const H = 4 * PX;
    const [c, g] = canvas(W, H);
    plaster(g, W, H, 8, 232);
    g.fillStyle = 'rgba(0,0,0,0.22)';
    for (let x = 0; x < W; x += 2.5 * PX) g.fillRect(x, 0, 3, H);
    g.fillStyle = 'rgba(255,255,255,0.18)';
    for (let x = 3; x < W; x += 2.5 * PX) g.fillRect(x, 0, 2, H);
    const wy = H - 3.6 * PX;
    const wh = 0.8 * PX;
    g.fillStyle = 'rgba(0,0,0,0.18)';
    g.fillRect(0, wy - 4, W, wh + 8);
    const grad = g.createLinearGradient(0, wy, 0, wy + wh);
    grad.addColorStop(0, '#7f97a8');
    grad.addColorStop(1, '#2b3640');
    g.fillStyle = grad;
    g.fillRect(0, wy, W, wh);
    g.fillStyle = '#b9bdbf';
    for (let x = 0; x < W; x += 1.25 * PX) g.fillRect(x, wy, 4, wh);
    out.pannelli = finish(c);
  }
  {
    // lamiera ondulata (grecata) con finestre a nastro
    const W = 6 * PX;
    const H = 4 * PX;
    const [c, g] = canvas(W, H);
    plaster(g, W, H, 3, 230);
    for (let x = 0; x < W; x += 12) {
      const gr = g.createLinearGradient(x, 0, x + 12, 0);
      gr.addColorStop(0, 'rgba(0,0,0,0.16)');
      gr.addColorStop(0.5, 'rgba(255,255,255,0.08)');
      gr.addColorStop(1, 'rgba(0,0,0,0.16)');
      g.fillStyle = gr;
      g.fillRect(x, 0, 12, H);
    }
    const wy = H - 3.5 * PX;
    g.fillStyle = '#3d4b55';
    g.fillRect(0, wy, W, 0.6 * PX);
    g.fillStyle = '#c9ccce';
    for (let x = 0; x < W; x += PX) g.fillRect(x, wy, 4, 0.6 * PX);
    out.lamiera = finish(c);
  }
  {
    // chiesa: conci di pietra e finestra alta ad arco con cornice
    const W = 5 * PX;
    const H = 6 * PX;
    const [c, g] = canvas(W, H);
    plaster(g, W, H, 9, 238);
    g.strokeStyle = 'rgba(0,0,0,0.1)';
    g.lineWidth = 2;
    for (let y = 0, r = 0; y < H; y += 0.4 * PX, r++) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(W, y);
      g.stroke();
      for (let x = r % 2 ? 0 : 0.4 * PX; x < W; x += 0.8 * PX) {
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x, y + 0.4 * PX);
        g.stroke();
      }
    }
    const w = 0.9 * PX;
    const x = (W - w) / 2;
    const y0 = H - 4.6 * PX;
    const y1 = H - 2.2 * PX;
    g.fillStyle = '#f7f4ee';
    g.beginPath();
    g.arc(W / 2, y0, w / 2 + 8, Math.PI, 0);
    g.lineTo(x + w + 8, y1 + 8);
    g.lineTo(x - 8, y1 + 8);
    g.fill();
    const grad = g.createLinearGradient(0, y0 - w / 2, 0, y1);
    grad.addColorStop(0, '#5d6f88');
    grad.addColorStop(1, '#262d3a');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(W / 2, y0, w / 2, Math.PI, 0);
    g.lineTo(x + w, y1);
    g.lineTo(x, y1);
    g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.45)';
    g.lineWidth = 2;
    for (let k = 1; k < 5; k++) {
      g.beginPath();
      g.moveTo(x, y0 + ((y1 - y0) * k) / 5);
      g.lineTo(x + w, y0 + ((y1 - y0) * k) / 5);
      g.stroke();
    }
    out.chiesa = finish(c);
  }
  return out;
}

/** Coppi: canali lungo la falda, file sfalsate, ogni coppo con la sua tonalità (tetti vecchi, chiazzati). 1 × 1 m. */
export function makeRoofTexture(): THREE.CanvasTexture {
  const S = 128;
  const [c, g] = canvas(S, S);
  g.fillStyle = '#e8e4de';
  g.fillRect(0, 0, S, S);
  const cw = S / 5; // 5 coppi al metro
  const rh = S / 3; // file di 33 cm
  for (let col = 0; col < 5; col++)
    for (let row = -1; row < 4; row++) {
      const x = col * cw;
      const y = row * rh + (col % 2 ? rh / 2 : 0);
      const k = Math.round(205 + 45 * hash2(col, row & 3, 21));
      const d = Math.round(k * 0.55);
      const gr = g.createLinearGradient(x, 0, x + cw, 0);
      gr.addColorStop(0, `rgb(${d},${d},${d})`);
      gr.addColorStop(0.45, `rgb(${k},${k},${k})`);
      gr.addColorStop(1, `rgb(${d},${d},${d})`);
      g.fillStyle = gr;
      g.fillRect(x + 1, y, cw - 2, rh - 1);
      g.fillStyle = 'rgba(0,0,0,0.3)'; // bordo inferiore del coppo sopra
      g.fillRect(x + 1, y + rh - 4, cw - 2, 3);
    }
  return finish(c);
}

/** Lamiera grecata dei tetti dei capannoni. 1 × 1 m. */
export function makeMetalRoofTexture(): THREE.CanvasTexture {
  const S = 64;
  const [c, g] = canvas(S, S);
  plaster(g, S, S, 31, 236);
  for (let x = 0; x < S; x += 16) {
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(x, 0, 3, S);
    g.fillStyle = 'rgba(255,255,255,0.18)';
    g.fillRect(x + 3, 0, 2, S);
  }
  return finish(c);
}

/** Tetti piani: guaina e ghiaietto. 4 × 4 m. */
export function makeFlatRoofTexture(): THREE.CanvasTexture {
  const S = 128;
  const [c, g] = canvas(S, S);
  plaster(g, S, S, 41, 232);
  g.fillStyle = 'rgba(0,0,0,0.08)';
  for (let k = 0; k < 400; k++) g.fillRect(Math.floor(hash2(k, 1, 42) * S), Math.floor(hash2(k, 2, 42) * S), 2, 2);
  g.fillStyle = 'rgba(0,0,0,0.1)';
  g.fillRect(0, S / 2, S, 2); // giunti della guaina
  return finish(c);
}

/** Ringhiera di ferro (con trasparenza): corrimano, bacchette verticali, piatto in basso. 1 × 1 m. */
export function makeRailingTexture(): THREE.CanvasTexture {
  const S = 64;
  const [c, g] = canvas(S, S);
  g.clearRect(0, 0, S, S);
  g.fillStyle = '#2b2d2e';
  g.fillRect(0, 0, S, 5);
  g.fillRect(0, S - 6, S, 4);
  for (let x = 2; x < S; x += 8) g.fillRect(x, 0, 2, S);
  return finish(c);
}

/**
 * Porte, in quattro riquadri da sinistra (u da 0 a 1): portoncino di legno a pannelli, serranda
 * metallica, portale di chiesa ad arco (trasparente sopra l'arco), basculante del garage.
 */
export const DOOR_SLOTS = { casa: 0, serranda: 1, portale: 2, garage: 3 } as const;

export function makeDoorTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(256, 128);
  g.clearRect(0, 0, 256, 128);
  // portoncino: cornice di pietra, due ante a pannelli, maniglia
  g.fillStyle = '#e8e3d8';
  g.fillRect(0, 0, 64, 128);
  g.fillStyle = '#5e3f26';
  g.fillRect(5, 5, 54, 123);
  g.strokeStyle = 'rgba(0,0,0,0.4)';
  g.lineWidth = 3;
  for (const x of [10, 34])
    for (const [y, h] of [[12, 48], [68, 54]] as const) g.strokeRect(x, y, 20, h);
  g.fillStyle = 'rgba(0,0,0,0.5)';
  g.fillRect(31, 5, 2, 123);
  g.fillStyle = '#d9c38a';
  g.fillRect(26, 66, 4, 6);
  // serranda
  g.fillStyle = '#8d949a';
  g.fillRect(64, 0, 64, 128);
  g.fillStyle = 'rgba(0,0,0,0.25)';
  for (let y = 0; y < 128; y += 6) g.fillRect(64, y, 64, 2);
  // portale: arco in pietra, battenti di legno borchiati
  g.fillStyle = '#ece6da';
  g.beginPath();
  g.arc(160, 34, 32, Math.PI, 0);
  g.lineTo(192, 128);
  g.lineTo(128, 128);
  g.fill();
  g.fillStyle = '#4e3521';
  g.beginPath();
  g.arc(160, 36, 25, Math.PI, 0);
  g.lineTo(185, 128);
  g.lineTo(135, 128);
  g.fill();
  g.fillStyle = 'rgba(0,0,0,0.45)';
  g.fillRect(159, 12, 2, 116);
  g.fillStyle = 'rgba(210,190,140,0.8)';
  for (let y = 50; y < 128; y += 14) for (const x of [142, 152, 168, 178]) g.fillRect(x, y, 2, 2);
  // basculante: lamiera a doghe orizzontali larghe
  g.fillStyle = '#b9b5ac';
  g.fillRect(192, 0, 64, 128);
  g.fillStyle = 'rgba(0,0,0,0.18)';
  for (let y = 8; y < 128; y += 16) g.fillRect(194, y, 60, 3);
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.fillRect(192, 0, 3, 128);
  g.fillRect(253, 0, 3, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Basamento in pietra a vista (sui pendii, sotto il piano terra): 256 px per 3,2 m. */
export const STONE_TILE = 3.2;
export function makeStoneTexture(): THREE.CanvasTexture {
  const S = 256;
  const [c, g] = canvas(S, S);
  stones(g, S, S, 77);
  return finish(c);
}
