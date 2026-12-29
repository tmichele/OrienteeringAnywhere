import { LocalProjection, worldHalfSize, type Area } from '../geo';
import { loadHeightfield, type Heightfield } from './elevation';
import { CoverGrid, type Feature } from './landcover';
import { fetchOsm, parseOsm, placeName } from './osm';
import { extractPois, paintPois, type Poi } from './landmarks';
import { Bridges, carveChannels, makeDecks, paintWater } from './rivers';
import { gradeBuildings, gradeRoads } from './roads';

export interface WorldData {
  area: Area;
  proj: LocalProjection;
  half: number;
  hf: Heightfield;
  /** Altimetria a bassa risoluzione dei dintorni (colline all'orizzonte); null se non disponibile. */
  far: Heightfield | null;
  grid: CoverGrid;
  /** Solo acque, senza i ponti disegnati sopra (per gli alvei e per disegnare l'acqua sotto i ponti). */
  water: CoverGrid;
  /** Ponti sopra fiumi e torrenti. */
  bridges: Bridges;
  /** Punti di riferimento: chiese, campanili, capitelli, torri… */
  pois: Poi[];
  features: Feature[];
  /** Paese o frazione di riferimento (dai nodi place di OpenStreetMap), se c'è. */
  place: string | null;
  /** false se OpenStreetMap non era raggiungibile e il suolo è generico. */
  osmOk: boolean;
}

export interface LoadCallbacks {
  status: (msg: string) => void;
  /** Chiamata se OSM fallisce: true = continua solo con l'altimetria, false = riprova. */
  osmFailed: (err: Error) => Promise<boolean>;
}

/** Mezzo lato del terreno lontano (m): le colline fino a questa distanza restano visibili. */
export const FAR_HALF = 12_000;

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
  // dintorni: zoom 11 (~55 m/pixel), un vertice ogni ~94 m; se fallisce si gioca comunque
  const farP = loadHeightfield(proj, FAR_HALF, undefined, signal, { zoom: 11, n: 257, smooth: false }).catch((e) => {
    if (signal?.aborted) throw e;
    console.warn('Altimetria dei dintorni non disponibile', e);
    return null;
  });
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

  const [hf, osm, far] = await Promise.all([hfP, osmP, farP]);
  elevMsg = 'Altimetria: pronta';
  report();

  const features = osm ? parseOsm(osm, proj) : [];
  const grid = new CoverGrid(coverGridSize(half), half);
  grid.paint(features);
  const pois = extractPois(osm, proj, features, half, grid);
  paintPois(grid, pois);
  // strade e sentieri in piano di traverso, poi gli alvei sotto il piano campagna (i ponti restano al piano)
  gradeRoads(hf, features);
  // gli edifici su un piano: niente muri tagliati dal pendio
  gradeBuildings(hf, features);
  // i corsi d'acqua scorrono sotto il piano campagna; i ponti restano al piano
  const water = paintWater(features, grid.size, half);
  const orig = carveChannels(hf, water);
  const bridges = new Bridges(makeDecks(features, water, hf, orig));
  return { area, proj, half, hf, far, grid, water, bridges, pois, features, osmOk: osm !== null, place: placeName(osm, area.center.lat, area.center.lon) };
}
