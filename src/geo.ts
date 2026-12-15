export interface LatLon {
  lat: number;
  lon: number;
}

export interface BBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** Area di gioco: centro e raggio in metri. */
export interface Area {
  center: LatLon;
  radius: number;
}

/** Confini (rettangolari, approssimati) del Veneto. */
export const VENETO: BBox = { south: 44.79, west: 10.62, north: 46.68, east: 13.1 };

export const RADIUS_MIN = 300;
export const RADIUS_MAX = 2000;

const M_PER_DEG_LAT = 111_320;

export function insideBBox(p: LatLon, b: BBox): boolean {
  return p.lat >= b.south && p.lat <= b.north && p.lon >= b.west && p.lon <= b.east;
}

/**
 * Proiezione locale equirettangolare centrata sull'area.
 * Coordinate del mondo: x verso est, z verso sud (convenzione Three.js: -z = nord), in metri.
 * Su pochi km l'errore è trascurabile.
 */
export class LocalProjection {
  private readonly kx: number;

  constructor(public readonly center: LatLon) {
    this.kx = M_PER_DEG_LAT * Math.cos((center.lat * Math.PI) / 180);
  }

  toLocal(lat: number, lon: number): [number, number] {
    return [(lon - this.center.lon) * this.kx, -(lat - this.center.lat) * M_PER_DEG_LAT];
  }

  toLatLon(x: number, z: number): LatLon {
    return { lat: this.center.lat - z / M_PER_DEG_LAT, lon: this.center.lon + x / this.kx };
  }

  /** Riquadro geografico che contiene il quadrato locale [-half, half]². */
  bbox(half: number): BBox {
    const nw = this.toLatLon(-half, -half);
    const se = this.toLatLon(half, half);
    return { south: se.lat, west: nw.lon, north: nw.lat, east: se.lon };
  }
}

/** Mezzo lato del quadrato di mondo che contiene il cerchio di gioco (con un piccolo margine). */
export function worldHalfSize(radius: number): number {
  return Math.ceil(radius * 1.08);
}
