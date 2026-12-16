import type { LocalProjection } from '../geo';
import { cleanRing, orientedBox, signedArea } from '../world/buildings';
import { hash2 } from '../world/noise';
import { Cover, CoverGrid, isWater, type AreaFeature, type Feature, type Pt, type Tags } from './landcover';
import type { OsmResponse } from './osm';

/**
 * Punti di riferimento ben riconoscibili, dedotti da OpenStreetMap: chiese col loro campanile,
 * capitelli, croci, cime, torri dell'acqua, antenne, ciminiere, monumenti.
 */
export type PoiKind =
  | 'chiesa'
  | 'campanile'
  | 'torre'
  | 'serbatoio'
  | 'antenna'
  | 'ciminiera'
  | 'capitello'
  | 'croce'
  | 'vetta'
  | 'monumento';

/** Simbolo sulla mappa: croce bianca sull'edificio, torre (cerchio con punto), elemento artificiale (×), ometto (o). */
export type PoiSymbol = 'chiesa' | 'torre' | 'x' | 'o';

export const POI_INFO: Record<PoiKind, { name: string; symbol: PoiSymbol }> = {
  chiesa: { name: 'Chiesa', symbol: 'chiesa' },
  campanile: { name: 'Campanile', symbol: 'torre' },
  torre: { name: 'Torre', symbol: 'torre' },
  serbatoio: { name: 'Torre dell’acqua', symbol: 'torre' },
  antenna: { name: 'Antenna', symbol: 'torre' },
  ciminiera: { name: 'Ciminiera', symbol: 'torre' },
  capitello: { name: 'Capitello', symbol: 'x' },
  croce: { name: 'Croce', symbol: 'x' },
  vetta: { name: 'Cima', symbol: 'o' },
  monumento: { name: 'Monumento', symbol: 'x' },
};

export interface Poi {
  kind: PoiKind;
  x: number;
  z: number;
  /** Nome da mostrare quando lo si punta (es. "Campanile di San Giorgio"). */
  label: string;
  /** Altezza complessiva (m). */
  height: number;
  /** Lato o diametro della base (m). */
  size: number;
  /** Orientamento della pianta (radianti, attorno all'asse verticale). */
  yaw: number;
  /** Chiesa: contorno dell'edificio. */
  ring?: Pt[];
  /** Cima: con la croce di vetta. */
  cross?: boolean;
  /** Numero per variare colori e forme. */
  seed: number;
}

/** Tipo di punto di riferimento dai tag (le chiese si riconoscono a parte, dagli edifici). */
export function poiKind(t: Tags): PoiKind | null {
  const mm = t.man_made;
  const tt = t['tower:type'];
  const b = t.building;
  if (mm === 'bell_tower' || mm === 'campanile' || b === 'bell_tower' || b === 'campanile' || tt === 'bell_tower') return 'campanile';
  if (mm === 'water_tower' || b === 'water_tower' || (mm === 'tower' && tt === 'water')) return 'serbatoio';
  if (mm === 'mast' || mm === 'communications_tower' || (mm === 'tower' && (tt === 'communication' || tt === 'telecommunication')))
    return 'antenna';
  if (mm === 'chimney') return 'ciminiera';
  if (mm === 'tower' || t.historic === 'tower') return 'torre';
  if (t.historic === 'wayside_shrine') return 'capitello';
  if (t.historic === 'wayside_cross' || mm === 'cross') return 'croce';
  if (t.natural === 'peak') return 'vetta';
  if (mm === 'obelisk') return 'monumento';
  if (t.historic === 'monument' || (t.historic === 'memorial' && !['plaque', 'stolperstein', 'blue_plaque', 'bench'].includes(t.memorial ?? '')))
    return 'monumento';
  return null;
}

/** Torri e campanili hanno un modello proprio: niente edificio generico. */
export function isTowerBuilding(t: Tags): boolean {
  const k = poiKind(t);
  return k === 'campanile' || k === 'serbatoio' || k === 'torre' || k === 'ciminiera' || k === 'antenna';
}

const DEFAULTS: Record<PoiKind, { height: number; size: number }> = {
  chiesa: { height: 15, size: 12 },
  campanile: { height: 40, size: 4.6 },
  torre: { height: 18, size: 6 },
  serbatoio: { height: 30, size: 12 },
  antenna: { height: 42, size: 3.6 },
  ciminiera: { height: 34, size: 4 },
  capitello: { height: 2.9, size: 1.1 },
  croce: { height: 3.2, size: 1.4 },
  vetta: { height: 1.6, size: 1.8 },
  monumento: { height: 6.5, size: 2.6 },
};

/** "San Giorgio" → "Chiesa di San Giorgio"; i nomi che dicono già cos'è restano come sono. */
export function churchLabel(name: string | undefined): string {
  if (!name) return 'Chiesa';
  if (/^(chiesa|duomo|pieve|santuario|oratorio|cappella|capitello|basilica|abbazia|tempio|cattedrale|parrocchia|convento|monastero)\b/i.test(name))
    return name;
  return `Chiesa di ${name}`;
}

/** "Chiesa di San Giorgio" → "Campanile di San Giorgio"; "Duomo di Treviso" → "Campanile · Duomo di Treviso". */
export function bellTowerLabel(church: string | undefined): string {
  if (!church) return 'Campanile';
  const m = /^(?:chiesa|parrocchia|pieve)\s+(.+)$/i.exec(church);
  return m ? `Campanile ${m[1]}` : `Campanile · ${church}`;
}

function poiLabel(kind: PoiKind, t: Tags): string {
  const base = POI_INFO[kind].name;
  const name = t.name;
  if (kind === 'vetta') return name ? `${name}${t.ele ? ` (${Math.round(parseFloat(t.ele))} m)` : ''}` : base;
  if (kind === 'campanile') return name ? (/campanile/i.test(name) ? name : `Campanile di ${name}`) : base;
  return name ? (name.toLowerCase().includes(base.toLowerCase()) ? name : `${base} · ${name}`) : base;
}

interface OsmNodeEl {
  type: 'node';
  id?: number;
  lat?: number;
  lon?: number;
  tags?: Tags;
}

interface OsmWayEl {
  type: 'way';
  tags?: Tags;
  geometry?: ({ lat: number; lon: number } | null)[];
}

const inRing = (x: number, z: number, r: Pt[]) => {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, zi] = r[i];
    const [xj, zj] = r[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
};

/**
 * Punti di riferimento dell'area: dai nodi e dalle torri di OSM e dagli edifici delle chiese.
 * Alle chiese abbastanza grandi senza un campanile vicino ne viene affiancato uno, come d'uso in Veneto.
 * Le chiese segnate solo da un nodo di culto dentro un edificio qualunque diventano chiese.
 */
export function extractPois(data: OsmResponse | null, proj: LocalProjection, features: Feature[], half: number, grid?: CoverGrid): Poi[] {
  const out: Poi[] = [];
  const buildings = features.filter((f): f is AreaFeature => f.kind === 'area' && f.cover === Cover.BUILDING && !!f.building);
  const bbox = buildings.map((f) => {
    const r = f.rings[0];
    const xs = r.map((p) => p[0]);
    const zs = r.map((p) => p[1]);
    return [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  });
  const buildingAt = (x: number, z: number, pad = 0): AreaFeature | null => {
    for (let i = 0; i < buildings.length; i++) {
      const [x0, x1, z0, z1] = bbox[i];
      if (x < x0 - pad || x > x1 + pad || z < z0 - pad || z > z1 + pad) continue;
      if (inRing(x, z, buildings[i].rings[0])) return buildings[i];
    }
    return null;
  };
  const inside = (x: number, z: number) => Math.abs(x) < half - 5 && Math.abs(z) < half - 5;
  let seed = 1;

  for (const el of data?.elements ?? []) {
    if (el.type === 'node') {
      const n = el as OsmNodeEl;
      if (n.lat === undefined || n.lon === undefined) continue;
      const t = n.tags ?? {};
      const [x, z] = proj.toLocal(n.lat, n.lon);
      if (!inside(x, z)) continue;
      if (t.amenity === 'place_of_worship') {
        // il nodo dà nome e funzione all'edificio che lo contiene
        const b = buildingAt(x, z);
        if (b?.building) {
          b.building.style = 'church';
          if (!b.building.name && t.name) b.building.name = t.name;
        }
        continue;
      }
      const kind = poiKind(t);
      if (!kind) continue;
      const height = parseFloat(t.height ?? '');
      let at = { x, z, size: DEFAULTS[kind].size, yaw: hash2(seed, 7, 41) * Math.PI };
      const host = DEFAULTS[kind].size > 2 ? buildingAt(x, z) : null;
      if (host?.building) {
        // una torre segnata come nodo dentro il suo edificio: l'edificio è la torre
        if (host.building.landmark) continue;
        const r = cleanRing(host.rings[0]);
        if (Math.abs(signedArea(r)) < 150 && host.building.style !== 'church') {
          host.building.landmark = true;
          const box = orientedBox(r);
          at = { x: box.cx, z: box.cz, size: Math.max(2, 2 * Math.max(box.L, box.W)), yaw: Math.atan2(box.uz, box.ux) };
        }
        // altrimenti (campanile inglobato nella chiesa) resta dov'è il nodo
      }
      out.push({
        kind,
        ...at,
        label: poiLabel(kind, t),
        height: isFinite(height) && height > 0 ? Math.min(height, 150) : DEFAULTS[kind].height,
        cross: kind === 'vetta' ? t['summit:cross'] === 'yes' || t['summit:cross'] === 'Yes' : undefined,
        seed: seed++,
      });
    } else if (el.type === 'way') {
      const w = el as OsmWayEl;
      const t = w.tags ?? {};
      const kind = poiKind(t);
      if (!kind || !w.geometry) continue;
      const ring = cleanRing(w.geometry.filter((p): p is { lat: number; lon: number } => !!p).map((p) => proj.toLocal(p.lat, p.lon)));
      if (ring.length < 3) continue;
      const box = orientedBox(ring);
      if (!inside(box.cx, box.cz)) continue;
      const height = parseFloat(t.height ?? '');
      out.push({
        kind,
        x: box.cx,
        z: box.cz,
        label: poiLabel(kind, t),
        height: isFinite(height) && height > 0 ? Math.min(height, 150) : DEFAULTS[kind].height,
        size: Math.max(1.5, Math.min(30, 2 * Math.max(box.L, box.W))),
        yaw: Math.atan2(box.uz, box.ux),
        seed: seed++,
      });
    }
  }

  // chiese (dopo i nodi di culto, che possono averne rivelate altre)
  for (const b of buildings) {
    if (b.building!.style !== 'church' || b.building!.landmark) continue;
    let ring = cleanRing(b.rings[0]);
    if (ring.length < 3) continue;
    if (signedArea(ring) > 0) ring = ring.slice().reverse();
    const box = orientedBox(ring);
    if (!inside(box.cx, box.cz)) continue;
    const label = churchLabel(b.building!.name);
    const area = Math.abs(signedArea(ring));
    const church: Poi = { kind: 'chiesa', x: box.cx, z: box.cz, label, height: b.building!.eave, size: 2 * box.W, yaw: Math.atan2(box.uz, box.ux), ring, seed: seed++ };
    out.push(church);
    // un campanile per le chiese vere e proprie, se OSM non ne ha già uno lì accanto
    if (area < 140) continue;
    if (out.some((p) => p.kind === 'campanile' && Math.hypot(p.x - box.cx, p.z - box.cz) < 60)) continue;
    const s = Math.min(6, 3.8 + area / 400);
    const vx = -box.uz;
    const vz = box.ux;
    const h = hash2(church.seed, 3, 9);
    const cands: [number, number][] = [];
    for (const su of h < 0.5 ? [1, -1] : [-1, 1])
      for (const sv of h < 0.25 || h > 0.75 ? [1, -1] : [-1, 1])
        cands.push([box.cx + box.ux * su * (box.L - s * 0.5 - 0.6) + vx * sv * (box.W + s / 2 + 0.7), box.cz + box.uz * su * (box.L - s * 0.5 - 0.6) + vz * sv * (box.W + s / 2 + 0.7)]);
    for (const su of [1, -1]) cands.push([box.cx + box.ux * su * (box.L + s / 2 + 0.7), box.cz + box.uz * su * (box.L + s / 2 + 0.7)]);
    const free = ([x, z]: [number, number]) => {
      for (const [dx, dz] of [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const px = x + dx * s * 0.6;
        const pz = z + dz * s * 0.6;
        if (!inside(px, pz) || buildingAt(px, pz, 1)) return false;
        if (grid && isWater(grid.at(px, pz))) return false;
      }
      return true;
    };
    const at = cands.find(free);
    if (!at) continue;
    out.push({
      kind: 'campanile',
      x: at[0],
      z: at[1],
      label: bellTowerLabel(b.building!.name ? label : undefined),
      height: Math.round(30 + 16 * hash2(church.seed, 5, 2) + Math.min(14, area / 60)),
      size: s,
      yaw: church.yaw,
      seed: seed++,
    });
  }
  return out;
}

/** Le basi di torri e campanili diventano edificio sul suolo: non si attraversano e compaiono in mappa. */
export function paintPois(grid: CoverGrid, pois: Poi[]): void {
  for (const p of pois) {
    if (p.kind === 'chiesa' || p.size < 2.5) continue;
    const h = p.size / 2;
    const c = Math.cos(p.yaw);
    const s = Math.sin(p.yaw);
    const corner = (u: number, v: number): Pt => [p.x + u * c - v * s, p.z + u * s + v * c];
    const round = p.kind === 'serbatoio' || p.kind === 'ciminiera';
    const r = round ? h * 0.45 : h; // le torri tonde poggiano su un fusto stretto
    grid.fillPolygon([[corner(-r, -r), corner(r, -r), corner(r, r), corner(-r, r)]], Cover.BUILDING);
  }
}
