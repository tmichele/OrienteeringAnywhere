import type { BBox, LocalProjection } from '../geo';
import {
  classifyArea,
  classifyLine,
  Cover,
  type BuildingInfo,
  type BuildingStyle,
  type Feature,
  type Pt,
  type Tags,
} from './landcover';
import { isTowerBuilding } from './landmarks';

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

export function buildQuery(b: BBox): string {
  const bb = `(${b.south.toFixed(6)},${b.west.toFixed(6)},${b.north.toFixed(6)},${b.east.toFixed(6)})`;
  return `[out:json][timeout:90];
(
  way["natural"]${bb};
  way["landuse"]${bb};
  way["leisure"]${bb};
  way["waterway"]${bb};
  way["highway"]${bb};
  way["building"]${bb};
  relation["type"="multipolygon"]["natural"]${bb};
  relation["type"="multipolygon"]["landuse"]${bb};
  relation["type"="multipolygon"]["leisure"]${bb};
  relation["type"="multipolygon"]["water"]${bb};
  relation["type"="multipolygon"]["waterway"]${bb};
  relation["type"="multipolygon"]["building"]${bb};
  way["man_made"~"^(tower|water_tower|bell_tower|campanile|chimney)$"]${bb};
  node["man_made"~"^(tower|water_tower|bell_tower|campanile|mast|communications_tower|chimney|cross|obelisk)$"]${bb};
  node["historic"~"^(wayside_shrine|wayside_cross|memorial|monument|tower)$"]${bb};
  node["amenity"="place_of_worship"]${bb};
  node["natural"="peak"]${bb};
  node["place"~"^(city|town|village|hamlet|suburb|quarter|neighbourhood|locality)$"](around:4000,${((b.south + b.north) / 2).toFixed(6)},${((b.west + b.east) / 2).toFixed(6)});
);
out geom;`;
}

interface OsmGeomPoint {
  lat: number;
  lon: number;
}

interface OsmWay {
  type: 'way';
  id: number;
  tags?: Tags;
  geometry?: (OsmGeomPoint | null)[];
}

interface OsmRelation {
  type: 'relation';
  id: number;
  tags?: Tags;
  members?: { type: string; role: string; geometry?: (OsmGeomPoint | null)[] }[];
}

export interface OsmNode {
  type: 'node';
  id?: number;
  lat?: number;
  lon?: number;
  tags?: Tags;
}

export interface OsmResponse {
  elements: (OsmWay | OsmRelation | OsmNode)[];
}

/** Scarica i dati da Overpass, provando più server in caso di errore. */
export async function fetchOsm(b: BBox, signal?: AbortSignal): Promise<OsmResponse> {
  const body = 'data=' + encodeURIComponent(buildQuery(b));
  let lastErr: unknown = null;
  for (const url of ENDPOINTS) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        body,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal,
      });
      if (!res.ok) throw new Error(`${new URL(url).host}: HTTP ${res.status}`);
      const json = (await res.json()) as OsmResponse;
      if (!json || !Array.isArray(json.elements)) throw new Error(`${new URL(url).host}: risposta non valida`);
      return json;
    } catch (e) {
      if (signal?.aborted) throw e;
      lastErr = e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

type LL = [number, number]; // [lat, lon]

function cleanGeom(g: (OsmGeomPoint | null)[] | undefined): LL[] {
  const out: LL[] = [];
  if (!g) return out;
  for (const p of g) if (p) out.push([p.lat, p.lon]);
  return out;
}

const same = (a: LL, b: LL) => a[0] === b[0] && a[1] === b[1];

/** Unisce i segmenti di un multipoligono in anelli chiusi, collegandoli per gli estremi. */
export function joinRings(parts: LL[][]): LL[][] {
  const left = parts.filter((p) => p.length >= 2).map((p) => p.slice());
  const rings: LL[][] = [];
  while (left.length) {
    const ring = left.pop()!;
    let grew = true;
    while (!same(ring[0], ring[ring.length - 1]) && grew) {
      grew = false;
      const end = ring[ring.length - 1];
      for (let i = 0; i < left.length; i++) {
        const p = left[i];
        if (same(p[0], end)) ring.push(...p.slice(1));
        else if (same(p[p.length - 1], end)) ring.push(...p.slice(0, -1).reverse());
        else continue;
        left.splice(i, 1);
        grew = true;
        break;
      }
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

const INDUSTRIAL = new Set(['industrial', 'warehouse', 'commercial', 'retail', 'factory', 'manufacture', 'hangar', 'supermarket']);
const SHED = new Set(['shed', 'garage', 'garages', 'hut', 'cabin', 'roof', 'carport', 'barn', 'farm_auxiliary', 'greenhouse', 'stable', 'service', 'kiosk', 'sty', 'cowshed']);
const CHURCH = new Set(['church', 'chapel', 'cathedral', 'religious']);
const BARN = new Set(['barn', 'farm_auxiliary', 'stable', 'cowshed']);
const BLOCK = new Set(['apartments', 'office', 'school', 'hospital', 'hotel', 'public', 'civic', 'university', 'government', 'college']);

/** Tipo, altezza e colori di un edificio dai tag OSM. */
export function buildingInfo(t: Tags): BuildingInfo {
  const b = t.building ?? 'yes';
  const levels = parseFloat(t['building:levels'] ?? '');
  const height = parseFloat(t.height ?? '');
  let style: BuildingStyle = 'house';
  if (INDUSTRIAL.has(b)) style = 'industrial';
  else if (SHED.has(b)) style = 'shed';
  else if (CHURCH.has(b) || t.amenity === 'place_of_worship') style = 'church';
  else if (BLOCK.has(b) || (isFinite(levels) && levels >= 4)) style = 'block';
  const defaults: Record<BuildingStyle, number> = { house: 6.2, block: 12.5, industrial: 8, shed: 3, church: 13 };
  // fienili e stalle sono alti (il fieno si ammassava sotto il tetto)
  let eave = BARN.has(b) ? 6.2 : defaults[style];
  if (isFinite(levels) && levels > 0) eave = levels * 3 + 0.4;
  else if (isFinite(height) && height > 0) eave = height * (t['roof:shape'] && t['roof:shape'] !== 'flat' ? 0.8 : 1);
  return {
    style,
    eave: Math.max(2.5, Math.min(eave, 120)),
    wallColor: t['building:colour'],
    roofColor: t['roof:colour'],
    roofShape: t['roof:shape'],
    type: b,
    material: t['building:material'],
    roofMaterial: t['roof:material'],
    name: t.name,
    landmark: isTowerBuilding(t) || undefined,
  };
}

/** Converte la risposta Overpass in feature in coordinate locali. */
export function parseOsm(data: OsmResponse, proj: LocalProjection): Feature[] {
  const out: Feature[] = [];
  const toPts = (ll: LL[]): Pt[] => ll.map(([la, lo]) => proj.toLocal(la, lo));
  const pushArea = (tags: Tags, rings: LL[][]) => {
    const cover = classifyArea(tags);
    if (cover === null || rings.length === 0) return;
    out.push({
      kind: 'area',
      cover,
      rings: rings.map(toPts),
      building: cover === Cover.BUILDING ? buildingInfo(tags) : undefined,
    });
  };

  for (const el of data.elements) {
    if (el.type === 'way') {
      const tags = el.tags ?? {};
      const g = cleanGeom(el.geometry);
      if (g.length < 2) continue;
      const closed = g.length >= 4 && same(g[0], g[g.length - 1]);
      const isLinear = !!(tags.highway || tags.natural === 'cliff' || (tags.waterway && tags.waterway !== 'riverbank' && tags.waterway !== 'dock'));
      if (closed && !isLinear) {
        pushArea(tags, [g]);
      } else if (isLinear && tags.area !== 'yes') {
        const ln = classifyLine(tags);
        if (ln) out.push({ kind: 'line', cover: ln.cover, width: ln.width, pts: toPts(g), bridge: ln.bridge, ford: ln.ford, paving: ln.paving });
      } else if (closed && tags.area === 'yes' && tags.highway) {
        pushArea({ landuse: 'residential' }, [g]); // piazze pedonali, parcheggi
      }
    } else if (el.type === 'relation') {
      const tags = el.tags ?? {};
      const parts = (el.members ?? [])
        .filter((m) => m.type === 'way' && (m.role === 'outer' || m.role === 'inner' || m.role === ''))
        .map((m) => cleanGeom(m.geometry));
      pushArea(tags, joinRings(parts));
    }
  }
  return out;
}

const PLACE_WEIGHT: Record<string, number> = { city: 5, town: 4, village: 3, suburb: 2.5, quarter: 2, hamlet: 1.6, neighbourhood: 1.3, locality: 1 };

/** Nome del centro abitato di riferimento: il più vicino, preferendo paesi e città alle località. */
export function placeName(osm: OsmResponse | null, lat: number, lon: number): string | null {
  let best: string | null = null;
  let bestScore = Infinity;
  for (const e of osm?.elements ?? []) {
    if (e.type !== 'node' || !e.tags?.place || !e.tags.name || e.lat === undefined || e.lon === undefined) continue;
    const w = PLACE_WEIGHT[e.tags.place];
    if (!w) continue;
    const d = Math.hypot((e.lat - lat) * 111_000, (e.lon - lon) * 111_000 * Math.cos((lat * Math.PI) / 180));
    const score = (d + 200) / w;
    if (score < bestScore) {
      bestScore = score;
      best = e.tags.name;
    }
  }
  return best;
}
