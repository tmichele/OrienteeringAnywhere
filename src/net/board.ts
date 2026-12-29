import { FIREBASE } from './config';
import { raceId, type Race, type RaceInfo, type StartMode } from './race';

/**
 * Classifica: per ogni gara i tempi di chi ha trovato la lanterna, e l'elenco delle gare (più giocate
 * o più recenti) col record. Online su Firestore (API REST, niente SDK da scaricare); se il progetto
 * Firebase non è configurato, resta sul dispositivo.
 */

export interface Entry {
  name: string;
  /** Secondi. */
  time: number;
  /** Metri percorsi. */
  distance: number;
}

export interface RaceRow extends RaceInfo {
  id: string;
  plays: number;
  best: number;
  bestName: string;
  updated: number;
}

export interface Board {
  readonly online: boolean;
  /** Registra il tempo; restituisce la posizione e quante volte è stata finita la gara. */
  submit(race: RaceInfo, e: Entry): Promise<{ rank: number; total: number }>;
  top(race: Race, n: number): Promise<Entry[]>;
  races(order: 'plays' | 'recent', n: number): Promise<RaceRow[]>;
  race(r: Race): Promise<RaceRow | null>;
}

const round1 = (t: number) => Math.round(t * 10) / 10;

// ---------------------------------------------------------------- sul dispositivo

interface LocalData {
  races: Record<string, RaceRow>;
  results: Record<string, Entry[]>;
}

export class LocalBoard implements Board {
  readonly online = false;
  constructor(private key = 'oa:board') {}

  private load(): LocalData {
    try {
      const d = JSON.parse(localStorage.getItem(this.key) ?? 'null') as LocalData | null;
      if (d && d.races && d.results) return d;
    } catch {
      /* dati rovinati: si riparte */
    }
    return { races: {}, results: {} };
  }

  async submit(race: RaceInfo, e: Entry): Promise<{ rank: number; total: number }> {
    const d = this.load();
    const id = raceId(race);
    const time = round1(e.time);
    const list = (d.results[id] ??= []);
    list.push({ name: e.name, time, distance: Math.round(e.distance) });
    list.sort((a, b) => a.time - b.time);
    const old = d.races[id];
    const best = old && old.best <= time ? old : { best: time, bestName: e.name };
    d.races[id] = { ...race, id, plays: (old?.plays ?? 0) + 1, best: best.best, bestName: best.bestName, updated: Date.now() };
    localStorage.setItem(this.key, JSON.stringify(d));
    return { rank: list.filter((x) => x.time < time).length + 1, total: d.races[id].plays };
  }

  async top(race: Race, n: number): Promise<Entry[]> {
    return (this.load().results[raceId(race)] ?? []).slice(0, n);
  }

  async races(order: 'plays' | 'recent', n: number): Promise<RaceRow[]> {
    const all = Object.values(this.load().races);
    all.sort((a, b) => (order === 'plays' ? b.plays - a.plays || b.updated - a.updated : b.updated - a.updated));
    return all.slice(0, n);
  }

  async race(r: Race): Promise<RaceRow | null> {
    return this.load().races[raceId(r)] ?? null;
  }
}

// ---------------------------------------------------------------- Firestore (REST)

type Value =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { nullValue: null };

export function toValue(v: string | number): Value {
  return typeof v === 'string' ? { stringValue: v } : Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
}
const dbl = (v: number): Value => ({ doubleValue: v });

export function fromValue(v: Record<string, unknown> | undefined): string | number | null {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue as string;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('timestampValue' in v) return Date.parse(v.timestampValue as string);
  return null;
}

interface Doc {
  name: string;
  fields?: Record<string, Record<string, unknown>>;
  updateTime?: string;
}

function rowFromDoc(doc: Doc): RaceRow {
  const f = doc.fields ?? {};
  const num = (k: string) => Number(fromValue(f[k]) ?? 0);
  const str = (k: string) => String(fromValue(f[k]) ?? '');
  return {
    id: doc.name.slice(doc.name.lastIndexOf('/') + 1),
    lat: num('lat'),
    lon: num('lon'),
    r: num('r'),
    seed: num('seed'),
    mode: (str('mode') === 'risveglio' ? 'risveglio' : 'paracadute') as StartMode,
    place: str('place'),
    plays: num('plays'),
    best: num('best'),
    bestName: str('bestName'),
    updated: num('updatedAt'),
  };
}

function randomId(): string {
  const a = new Uint8Array(15);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[b % 62]).join('');
}

export class FirestoreBoard implements Board {
  readonly online = true;
  private readonly root: string;
  private readonly base: string;

  constructor(
    private apiKey: string,
    projectId: string,
  ) {
    this.root = `projects/${projectId}/databases/(default)/documents`;
    this.base = `https://firestore.googleapis.com/v1/${this.root}`;
  }

  private async call<T>(path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.base}${path}${path.includes('?') ? '&' : '?'}key=${this.apiKey}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
      const err = new Error(`Classifica non raggiungibile (${res.status})`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    return (await res.json()) as T;
  }

  /** Documento o null se non c'è (con batchGet: una gara nuova non è un errore 404 in console). */
  private async getDoc(path: string): Promise<Doc | null> {
    const res = await this.call<{ found?: Doc; missing?: string }[]>(':batchGet', { documents: [`${this.root}${path}`] });
    return res.find((r) => r.found)?.found ?? null;
  }

  async race(r: Race): Promise<RaceRow | null> {
    const d = await this.getDoc(`/races/${raceId(r)}`);
    return d ? rowFromDoc(d) : null;
  }

  async submit(race: RaceInfo, e: Entry): Promise<{ rank: number; total: number }> {
    const id = raceId(race);
    const time = round1(e.time);
    const raceName = `${this.root}/races/${id}`;
    // due tentativi: se nel frattempo qualcun altro ha aggiornato la gara si rilegge e si riprova
    for (let attempt = 0; ; attempt++) {
      const cur = await this.getDoc(`/races/${id}`);
      const old = cur ? rowFromDoc(cur) : null;
      const isBest = !old || time < old.best;
      const fields: Record<string, Value> = {};
      const mask: string[] = [];
      const transforms: Record<string, unknown>[] = [
        { fieldPath: 'plays', increment: { integerValue: '1' } },
        { fieldPath: 'best', minimum: dbl(time) },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ];
      if (!old) {
        Object.assign(fields, {
          lat: dbl(race.lat),
          lon: dbl(race.lon),
          r: toValue(Math.round(race.r)),
          seed: toValue(Math.round(race.seed)),
          mode: toValue(race.mode),
          place: toValue(race.place.slice(0, 60)),
        });
        mask.push('lat', 'lon', 'r', 'seed', 'mode', 'place');
        transforms.push({ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' });
      }
      if (isBest) {
        fields.bestName = toValue(e.name);
        mask.push('bestName');
      }
      const writes = [
        {
          update: {
            name: `${raceName}/results/${randomId()}`,
            fields: { name: toValue(e.name), time: dbl(time), distance: toValue(Math.round(e.distance)) },
          },
          updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: false },
        },
        {
          update: { name: raceName, fields },
          updateMask: { fieldPaths: mask },
          updateTransforms: transforms,
          currentDocument: cur ? { updateTime: cur.updateTime } : { exists: false },
        },
      ];
      try {
        await this.call(':commit', { writes });
        break;
      } catch (err) {
        if (attempt >= 2) throw err;
      }
    }
    const [count, after] = await Promise.all([
      this.call<{ result?: { aggregateFields?: Record<string, Record<string, unknown>> } }[]>(`/races/${id}:runAggregationQuery`, {
        structuredAggregationQuery: {
          structuredQuery: {
            from: [{ collectionId: 'results' }],
            where: { fieldFilter: { field: { fieldPath: 'time' }, op: 'LESS_THAN', value: dbl(time) } },
          },
          aggregations: [{ alias: 'n', count: {} }],
        },
      }),
      this.race(race),
    ]);
    const better = Number(fromValue(count[0]?.result?.aggregateFields?.n) ?? 0);
    return { rank: better + 1, total: after?.plays ?? 1 };
  }

  async top(race: Race, n: number): Promise<Entry[]> {
    const rows = await this.call<{ document?: Doc }[]>(`/races/${raceId(race)}:runQuery`, {
      structuredQuery: {
        from: [{ collectionId: 'results' }],
        orderBy: [{ field: { fieldPath: 'time' }, direction: 'ASCENDING' }],
        limit: n,
      },
    });
    return rows
      .filter((r) => r.document)
      .map((r) => {
        const f = r.document!.fields ?? {};
        return { name: String(fromValue(f.name) ?? ''), time: Number(fromValue(f.time) ?? 0), distance: Number(fromValue(f.distance) ?? 0) };
      });
  }

  async races(order: 'plays' | 'recent', n: number): Promise<RaceRow[]> {
    const rows = await this.call<{ document?: Doc }[]>(':runQuery', {
      structuredQuery: {
        from: [{ collectionId: 'races' }],
        orderBy: [{ field: { fieldPath: order === 'plays' ? 'plays' : 'updatedAt' }, direction: 'DESCENDING' }],
        limit: n,
      },
    });
    return rows.filter((r) => r.document).map((r) => rowFromDoc(r.document!));
  }
}

/** La classifica online se Firebase è configurato, altrimenti quella sul dispositivo. */
export function makeBoard(): Board {
  return FIREBASE.apiKey && FIREBASE.projectId ? new FirestoreBoard(FIREBASE.apiKey, FIREBASE.projectId) : new LocalBoard();
}
