import { LocalProjection, worldHalfSize, type Area } from '../geo';
import { loadHeightfield, type Heightfield } from './elevation';
import { CoverGrid, type Feature } from './landcover';
import { fetchOsm, parseOsm } from './osm';

export interface WorldData {
  area: Area;
  proj: LocalProjection;
  half: number;
  hf: Heightfield;
  grid: CoverGrid;
  features: Feature[];
  /** false se OpenStreetMap non era raggiungibile e il suolo è generico. */
  osmOk: boolean;
}

export interface LoadCallbacks {
  status: (msg: string) => void;
  /** Chiamata se OSM fallisce: true = continua solo con l'altimetria, false = riprova. */
  osmFailed: (err: Error) => Promise<boolean>;
}

/** Dimensione della griglia del suolo: celle di ~1 m, al massimo 2048 per lato (~2 m sulle aree grandi). */
export function coverGridSize(half: number): number {
  return Math.min(2048, Math.ceil(2 * half));
}

export async function loadWorldData(area: Area, cb: LoadCallbacks, signal?: AbortSignal): Promise<WorldData> {
  const proj = new LocalProjection(area.center);
  const half = worldHalfSize(area.radius);

  let elevMsg = 'Altimetria: in attesa…';
  let osmMsg = 'OpenStreetMap: in attesa…';
  const report = () => cb.status(`${elevMsg}\n${osmMsg}`);
  report();

  const hfP = loadHeightfield(
    proj,
    half,
    (d, t) => {
      elevMsg = `Altimetria: ${d}/${t} tile`;
      report();
    },
    signal,
  );
  const osmP = (async () => {
    for (;;) {
      osmMsg = 'OpenStreetMap: scarico boschi, prati, acque, strade…';
      report();
      try {
        const data = await fetchOsm(proj.bbox(half), signal);
        osmMsg = `OpenStreetMap: ${data.elements.length} elementi ricevuti`;
        report();
        return data;
      } catch (e) {
        if (signal?.aborted) throw e;
        osmMsg = 'OpenStreetMap: non raggiungibile';
        report();
        const err = e instanceof Error ? e : new Error(String(e));
        const goOn = await cb.osmFailed(err);
        if (goOn) return null;
        // altrimenti riprova
      }
    }
  })();

  const [hf, osm] = await Promise.all([hfP, osmP]);
  elevMsg = 'Altimetria: pronta';
  report();

  const features = osm ? parseOsm(osm, proj) : [];
  const grid = new CoverGrid(coverGridSize(half), half);
  grid.paint(features);
  return { area, proj, half, hf, grid, features, osmOk: osm !== null };
}
