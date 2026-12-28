import { POI_INFO, type Poi } from '../data/landmarks';
import type { Heightfield } from '../data/elevation';
import { Cover, type CoverGrid } from '../data/landcover';
import { vegClass } from './undergrowth';

/**
 * Mappa da orienteering in stile ISOM, disegnata dalla griglia del suolo e dall'altimetria.
 * Nord in alto. Non contiene alcun riferimento alla posizione del giocatore: solo il terreno
 * e (sovrapposto a parte) il cerchio della lanterna.
 */

type RGB = [number, number, number];

/**
 * Colori di base della specifica ISOM 2017-2 (equivalenti sRGB dei riferimenti Pantone):
 * nero, marrone PMS 471, giallo PMS 136, blu PMS 299, verde PMS 361, viola PMS Purple.
 * Le aree usano le retinature della specifica (percentuali del colore pieno su carta bianca).
 */
export const ISOM = {
  black: [0, 0, 0] as RGB,
  brown: [209, 95, 30] as RGB,
  yellow: [255, 191, 63] as RGB,
  blue: [0, 163, 224] as RGB,
  green: [67, 176, 42] as RGB,
  purple: [187, 41, 187] as RGB,
};

/** Retino: t (0..1) del colore c su carta bianca. */
export function tint(c: RGB, t: number): RGB {
  return [Math.round(255 + (c[0] - 255) * t), Math.round(255 + (c[1] - 255) * t), Math.round(255 + (c[2] - 255) * t)];
}

const hex = (c: RGB) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

const C: Record<string, RGB> = {
  white: [255, 255, 255],
  open: ISOM.yellow, // 401 terreno aperto: giallo 100%
  roughOpen: tint(ISOM.yellow, 0.5), // 403 terreno aperto incolto: giallo 50%
  farm: ISOM.yellow, // 412 coltivato: giallo con retino di punti neri
  paved: tint(ISOM.brown, 0.5), // 501 area pavimentata: marrone 50%
  slow: tint(ISOM.green, 0.2), // 406 vegetazione, corsa lenta: verde 20%
  walk: tint(ISOM.green, 0.5), // 408 vegetazione, camminata: verde 50%
  fight: ISOM.green, // 410 vegetazione, impenetrabile: verde 100%
  rock: tint(ISOM.black, 0.3), // 214 roccia nuda
  water: ISOM.blue, // 301 specchio d'acqua non attraversabile: blu pieno con riva nera
  waterEdge: ISOM.black,
  stream: ISOM.blue, // 304 corso d'acqua
  road: tint(ISOM.brown, 0.5), // 502 strada larga: marrone 50% tra bordi neri
  black: ISOM.black,
  building: tint(ISOM.black, 0.65), // 521 edificio: nero 65%
  contour: ISOM.brown, // 101 curve di livello
  dot: ISOM.black,
  greenDot: ISOM.green, // 413 frutteto: retino di punti verdi
  marsh: ISOM.blue, // 308 palude: righe blu
};

/** Priorità dei simboli lineari: in un pixel che contiene più celle vince il più alto. */
function linePriority(c: Cover): number {
  switch (c) {
    case Cover.BUILDING:
      return 6;
    case Cover.CLIFF:
      return 5;
    case Cover.STREAM:
      return 4;
    case Cover.PATH:
    case Cover.TRACK:
      return 3;
    case Cover.ROAD:
      return 2;
    default:
      return 0;
  }
}

/** Equidistanza delle curve di livello in base al dislivello dell'area (come nelle carte reali). */
export function contourInterval(relief: number): number {
  if (relief < 120) return 2.5;
  if (relief < 350) return 5;
  if (relief < 800) return 10;
  return 20;
}

export interface MapRaster {
  size: number;
  /** Metri per pixel. */
  mpp: number;
  rgba: Uint8ClampedArray;
  interval: number;
}

/**
 * Rasterizza la mappa (senza elementi sovrapposti): un pixel per ~mpp metri,
 * centrato sull'origine, lato 2*half.
 */
export function renderMapRaster(grid: CoverGrid, hf: Heightfield, half: number, size: number): MapRaster {
  const mpp = (2 * half) / size;
  const cls = new Uint8Array(size * size);
  // celle della griglia coperte da ogni pixel
  const sub = Math.max(1, Math.round(mpp / grid.cell));
  const step = mpp / sub;
  for (let py = 0; py < size; py++) {
    const z0 = -half + py * mpp;
    for (let px = 0; px < size; px++) {
      const x0 = -half + px * mpp;
      let best: Cover = grid.at(x0 + mpp / 2, z0 + mpp / 2);
      let bp = linePriority(best);
      for (let a = 0; a < sub; a++)
        for (let b = 0; b < sub; b++) {
          const c = grid.at(x0 + (b + 0.5) * step, z0 + (a + 0.5) * step);
          const p = linePriority(c);
          if (p > bp) {
            bp = p;
            best = c;
          }
        }
      cls[py * size + px] = best;
    }
  }

  // curve di livello
  const relief = hf.max() - hf.min();
  const interval = contourInterval(relief);
  const level = new Int32Array(size * size);
  for (let py = 0; py < size; py++)
    for (let px = 0; px < size; px++)
      level[py * size + px] = Math.floor(hf.heightAt(-half + (px + 0.5) * mpp, -half + (py + 0.5) * mpp) / interval);
  const contour = new Uint8Array(size * size); // 1 = normale, 2 = direttrice
  for (let py = 0; py < size - 1; py++)
    for (let px = 0; px < size - 1; px++) {
      const i = py * size + px;
      const l = level[i];
      for (const j of [i + 1, i + size]) {
        const m = level[j];
        if (m === l) continue;
        const crossed = Math.max(l, m);
        const index = ((crossed % 5) + 5) % 5 === 0;
        contour[i] = Math.max(contour[i], index ? 2 : 1);
        if (index) contour[j] = 2;
      }
    }

  const rgba = new Uint8ClampedArray(size * size * 4);
  const put = (i: number, c: RGB) => {
    rgba[i * 4] = c[0];
    rgba[i * 4 + 1] = c[1];
    rgba[i * 4 + 2] = c[2];
    rgba[i * 4 + 3] = 255;
  };
  const at = (px: number, py: number) =>
    px < 0 || py < 0 || px >= size || py >= size ? -1 : cls[py * size + px];
  // motivi a puntini legati alla posizione assoluta, così restano fermi tra mappe diverse
  const dotEvery = Math.max(4, Math.round(12 / mpp));
  for (let py = 0; py < size; py++)
    for (let px = 0; px < size; px++) {
      const i = py * size + px;
      const c = cls[i] as Cover;
      const dot = px % dotEvery === 1 && py % dotEvery === 1;
      let col: RGB;
      switch (c) {
        case Cover.GRASS:
          col = C.open;
          break;
        case Cover.FARMLAND:
          col = dot ? C.dot : C.farm;
          break;
        case Cover.ORCHARD:
          col = dot ? C.greenDot : C.open;
          break;
        case Cover.URBAN:
          col = C.paved;
          break;
        case Cover.SCRUB:
        case Cover.FOREST: {
          // percorribilità: bianco, verde 20% / 50% / 100% (la stessa che rallenta il giocatore)
          const k = vegClass(c, -half + (px + 0.5) * mpp, -half + (py + 0.5) * mpp);
          col = k === 0 ? C.white : k === 1 ? C.slow : k === 2 ? C.walk : C.fight;
          break;
        }
        case Cover.ROCK:
          col = dot ? C.dot : C.rock;
          break;
        case Cover.SNOW:
          // nevaio permanente: retino di punti blu
          col = dot ? C.marsh : C.white;
          break;
        case Cover.WETLAND:
          col = py % 4 === 0 ? C.marsh : C.white;
          break;
        case Cover.WATER: {
          const edge = [at(px - 1, py), at(px + 1, py), at(px, py - 1), at(px, py + 1)].some(
            (n) => n !== -1 && n !== Cover.WATER && n !== Cover.STREAM,
          );
          col = edge ? C.waterEdge : C.water;
          break;
        }
        case Cover.STREAM:
          col = C.stream;
          break;
        case Cover.ROAD: {
          const edge = [at(px - 1, py), at(px + 1, py), at(px, py - 1), at(px, py + 1)].some(
            (n) => n !== -1 && n !== Cover.ROAD,
          );
          col = edge ? C.black : C.road;
          break;
        }
        case Cover.TRACK:
          col = C.black;
          break;
        case Cover.PATH:
          // tratteggio: il sentiero si distingue dalla carrareccia
          col = (px + py) % 6 < 4 ? C.black : C.white;
          break;
        case Cover.CLIFF:
          col = C.black;
          break;
        case Cover.BUILDING: {
          // edificio: retino grigio con contorno nero
          const edge = [at(px - 1, py), at(px + 1, py), at(px, py - 1), at(px, py + 1)].some(
            (n) => n !== -1 && n !== Cover.BUILDING,
          );
          col = edge ? C.black : C.building;
          break;
        }
        default:
          col = C.roughOpen;
      }
      // le curve passano sopra alle aree, sotto a simboli neri, acqua ed edifici
      if (contour[i] && linePriority(c) === 0 && c !== Cover.WATER) col = C.contour;
      put(i, col);
    }
  return { size, mpp, rgba, interval };
}

const PURPLE = hex(ISOM.purple);
const TREE_GREEN = hex(ISOM.green);

/** Segnaposto messo dal giocatore sulla mappa. */
export interface MapPin {
  x: number;
  z: number;
  /** Lettera mostrata sul segnaposto. */
  label: string;
  /** A cosa è agganciato. */
  kind: 'casa' | 'albero' | 'punto';
}

/** Mappa di base pronta da mostrare: raster + linee del nord, confine e scala. */
export class OrienteeringMap {
  readonly base: HTMLCanvasElement;
  readonly interval: number;
  readonly mpp: number;
  readonly half: number;

  /** trees: alberi scalabili, segnati come "albero isolato importante" (cerchio verde). */
  constructor(
    grid: CoverGrid,
    hf: Heightfield,
    half: number,
    radius: number,
    trees: { x: number; z: number }[] = [],
    pois: Poi[] = [],
  ) {
    const size = Math.min(1600, grid.size);
    const r = renderMapRaster(grid, hf, half, size);
    this.interval = r.interval;
    this.mpp = r.mpp;
    this.half = half;
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const g = cv.getContext('2d')!;
    g.putImageData(new ImageData(r.rgba as Uint8ClampedArray<ArrayBuffer>, size, size), 0, 0);
    const px = (m: number) => m / r.mpp;
    const cx = size / 2;

    // alberi scalabili: cerchio verde pieno con bordo scuro
    const tr = Math.max(size / 260, 3.5 / r.mpp);
    for (const t of trees) {
      const x = (t.x + half) / r.mpp;
      const y = (t.z + half) / r.mpp;
      g.beginPath();
      g.arc(x, y, tr, 0, Math.PI * 2);
      g.fillStyle = TREE_GREEN;
      g.fill();
      g.lineWidth = Math.max(1, tr * 0.35);
      g.strokeStyle = hex(ISOM.green.map((v) => Math.round(v * 0.55)) as RGB);
      g.stroke();
    }

    // punti di riferimento: croce bianca sulle chiese, torri (cerchio con punto), elementi artificiali (×), cime (o)
    const sym = Math.max(size / 140, 6 / r.mpp);
    g.lineCap = 'round';
    for (const p of pois) {
      const x = (p.x + half) / r.mpp;
      const y = (p.z + half) / r.mpp;
      const kind = POI_INFO[p.kind].symbol;
      g.strokeStyle = '#111';
      g.fillStyle = '#111';
      g.lineWidth = Math.max(1.2, sym * 0.34);
      if (kind === 'chiesa') {
        const a = sym * 1.05;
        g.strokeStyle = '#fff';
        g.lineWidth = Math.max(1.2, sym * 0.32);
        g.beginPath();
        g.moveTo(x, y - a);
        g.lineTo(x, y + a);
        g.moveTo(x - a * 0.62, y - a * 0.3);
        g.lineTo(x + a * 0.62, y - a * 0.3);
        g.stroke();
      } else if (kind === 'torre') {
        g.beginPath();
        g.arc(x, y, sym, 0, Math.PI * 2);
        g.fillStyle = '#fff';
        g.fill();
        g.stroke();
        g.beginPath();
        g.arc(x, y, sym * 0.38, 0, Math.PI * 2);
        g.fillStyle = '#111';
        g.fill();
      } else if (kind === 'x') {
        const a = sym * 0.8;
        g.beginPath();
        g.moveTo(x - a, y - a);
        g.lineTo(x + a, y + a);
        g.moveTo(x + a, y - a);
        g.lineTo(x - a, y + a);
        g.stroke();
      } else {
        g.beginPath();
        g.arc(x, y, sym * 0.7, 0, Math.PI * 2);
        g.stroke();
      }
    }

    // linee del nord ogni 250 m
    g.strokeStyle = hex(ISOM.blue);
    g.lineWidth = Math.max(1, size / 900);
    for (let x = 0; x <= half; x += 250)
      for (const s of x === 0 ? [0] : [-x, x]) {
        g.beginPath();
        g.moveTo(cx + px(s), 0);
        g.lineTo(cx + px(s), size);
        g.stroke();
      }

    // fuori dall'area di gioco: velatura e tratteggio viola
    g.save();
    g.beginPath();
    g.rect(0, 0, size, size);
    g.arc(cx, cx, px(radius), 0, Math.PI * 2, true);
    g.clip('evenodd');
    g.fillStyle = 'rgba(255,255,255,0.65)';
    g.fillRect(0, 0, size, size);
    g.strokeStyle = `rgba(${ISOM.purple.join(',')}, 0.55)`;
    g.lineWidth = Math.max(1, size / 700);
    const sp = Math.max(8, size / 80);
    for (let d = -size; d < size; d += sp) {
      g.beginPath();
      g.moveTo(d, size);
      g.lineTo(d + size, 0);
      g.stroke();
    }
    g.restore();
    g.strokeStyle = PURPLE;
    g.lineWidth = Math.max(2, size / 350);
    g.beginPath();
    g.arc(cx, cx, px(radius), 0, Math.PI * 2);
    g.stroke();

    // barra della scala
    const unit = [100, 200, 250, 500, 1000].find((u) => px(u) > size / 8) ?? 1000;
    const bx = size * 0.04;
    const by = size * 0.955;
    const bw = px(unit);
    const fs = Math.round(size / 45);
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.fillRect(bx - fs * 0.4, by - fs * 1.6, bw + fs * 0.8, fs * 2.3);
    g.fillStyle = '#222';
    g.fillRect(bx, by, bw, Math.max(3, size / 300));
    g.font = `bold ${fs}px system-ui, sans-serif`;
    g.textBaseline = 'bottom';
    g.fillText(`${unit} m`, bx, by - 3);

    // freccia del nord
    const nx = size * 0.95;
    const ny = size * 0.05;
    g.fillStyle = 'rgba(0, 80, 200, 0.9)';
    g.beginPath();
    g.moveTo(nx, ny);
    g.lineTo(nx - fs * 0.5, ny + fs * 1.4);
    g.lineTo(nx + fs * 0.5, ny + fs * 1.4);
    g.fill();
    g.textAlign = 'center';
    g.textBaseline = 'top';
    g.fillText('N', nx, ny + fs * 1.5);
    this.base = cv;
  }

  /** Da coordinate del mondo a pixel della mappa, e viceversa. */
  toPx(x: number, z: number): [number, number] {
    return [(x + this.half) / this.mpp, (z + this.half) / this.mpp];
  }

  toWorld(px: number, py: number): [number, number] {
    return [px * this.mpp - this.half, py * this.mpp - this.half];
  }

  /** Disegna la mappa con il cerchio della lanterna in (tx, tz) e i segnaposto. */
  draw(target: HTMLCanvasElement, tx: number, tz: number, pins: MapPin[] = []): void {
    const size = this.base.width;
    if (target.width !== size) target.width = target.height = size;
    const g = target.getContext('2d')!;
    g.drawImage(this.base, 0, 0);
    const x = (tx + this.half) / this.mpp;
    const y = (tz + this.half) / this.mpp;
    // cerchio di 6 mm a 1:10.000 = 60 m di diametro
    const r = Math.max(size / 70, 30 / this.mpp);
    g.strokeStyle = PURPLE;
    g.lineWidth = Math.max(3, size / 260);
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = PURPLE;
    g.font = `bold ${Math.round(size / 32)}px system-ui, sans-serif`;
    g.textAlign = 'left';
    g.textBaseline = 'bottom';
    g.fillText('1', x + r * 0.85, y - r * 0.6);
    for (const p of pins) this.drawPin(g, p);
  }

  /** Raggio della testa dei segnaposto, in pixel della mappa. */
  get pinSize(): number {
    return this.base.width / 60;
  }

  /** Segnaposto a goccia arancione con la lettera, la punta sul punto segnato. */
  private drawPin(g: CanvasRenderingContext2D, p: MapPin): void {
    const [x, y] = this.toPx(p.x, p.z);
    const s = this.pinSize;
    g.save();
    g.translate(x, y);
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(-s * 0.35, -s * 0.9, -s, -s * 1.2, -s, -s * 1.9);
    g.arc(0, -s * 1.9, s, Math.PI, 0);
    g.bezierCurveTo(s, -s * 1.2, s * 0.35, -s * 0.9, 0, 0);
    g.fillStyle = '#f26a1b';
    g.fill();
    g.lineWidth = Math.max(1.5, s * 0.14);
    g.strokeStyle = '#7a2e06';
    g.stroke();
    g.fillStyle = '#fff';
    g.font = `bold ${Math.round(s * 1.25)}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(p.label, 0, -s * 1.85);
    g.restore();
  }
}
