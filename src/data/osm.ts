import type { BBox, LocalProjection } from '../geo';
import { classifyArea, classifyLine, Cover, type Feature, type Pt, type Tags } from './landcover';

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

export interface OsmResponse {
  elements: (OsmWay | OsmRelation | { type: 'node' })[];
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

function buildingHeight(t: Tags): number {
  const h = parseFloat(t.height ?? '');
  if (isFinite(h) && h > 0) return Math.min(h, 120);
  const lv = parseFloat(t['building:levels'] ?? '');
  if (isFinite(lv) && lv > 0) return Math.min(lv * 3 + 1, 120);
  return 6;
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
      height: cover === Cover.BUILDING ? buildingHeight(tags) : undefined,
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
        if (ln) out.push({ kind: 'line', cover: ln.cover, width: ln.width, pts: toPts(g) });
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
