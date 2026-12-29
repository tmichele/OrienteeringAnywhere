import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FirestoreBoard, fromValue, LocalBoard, toValue } from '../src/net/board';
import { cleanName, formatTime, raceFromUrl, raceId, raceUrl, type RaceInfo } from '../src/net/race';
import { placeName } from '../src/data/osm';

const race: RaceInfo = { lat: 45.4321, lon: 11.81234, r: 800, seed: 4242, mode: 'risveglio', place: 'Saonara' };

describe('gare condivise', () => {
  it('il link riporta alla stessa gara', () => {
    const url = raceUrl(race, 'https://example.org/gioco/?lat=1&x=2#a');
    const back = raceFromUrl(new URL(url).search)!;
    expect(raceId(back)).toBe(raceId(race));
    expect(back.mode).toBe('risveglio');
    expect(url.startsWith('https://example.org/gioco/?')).toBe(true);
  });

  it('senza seme non è una gara', () => {
    expect(raceFromUrl('?lat=45.4&lon=11.8&r=800')).toBeNull();
  });

  it('nomi puliti e tempi leggibili', () => {
    expect(cleanName('  Anna   Maria ')).toBe('Anna Maria');
    expect(cleanName('a')).toBeNull();
    expect(cleanName('<b>x</b>')).toBe('bx/b');
    expect(formatTime(75.34)).toBe('1:15.3');
    expect(formatTime(9.96)).toBe('0:10.0');
  });

  it('il paese di riferimento è il più vicino, preferendo i paesi alle località', () => {
    const osm = {
      elements: [
        { type: 'node' as const, lat: 45.433, lon: 11.812, tags: { place: 'locality', name: 'Campagna' } },
        { type: 'node' as const, lat: 45.436, lon: 11.81, tags: { place: 'village', name: 'Saonara' } },
        { type: 'node' as const, lat: 45.5, lon: 11.9, tags: { place: 'town', name: 'Lontano' } },
      ],
    };
    expect(placeName(osm, 45.4321, 11.81234)).toBe('Saonara');
    expect(placeName(null, 45, 11)).toBeNull();
  });
});

describe('classifica sul dispositivo', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
    let now = 1_000;
    vi.spyOn(Date, 'now').mockImplementation(() => (now += 1000));
  });

  it('tempi in ordine, record e posizione', async () => {
    const b = new LocalBoard();
    expect(await b.submit(race, { name: 'Anna', time: 300.04, distance: 900 })).toEqual({ rank: 1, total: 1 });
    expect(await b.submit(race, { name: 'Bruno', time: 250, distance: 800 })).toEqual({ rank: 1, total: 2 });
    expect(await b.submit(race, { name: 'Carla', time: 400, distance: 1200 })).toEqual({ rank: 3, total: 3 });
    expect((await b.top(race, 10)).map((e) => e.name)).toEqual(['Bruno', 'Anna', 'Carla']);
    const row = (await b.race(race))!;
    expect(row).toMatchObject({ plays: 3, best: 250, bestName: 'Bruno', place: 'Saonara' });
    const other = { ...race, seed: 1 };
    await b.submit(other, { name: 'Anna', time: 99, distance: 10 });
    expect((await b.races('plays', 5)).map((r) => r.seed)).toEqual([4242, 1]);
    expect((await b.races('recent', 5))[0].seed).toBe(1);
  });
});

describe('classifica online (Firestore)', () => {
  it('valori Firestore', () => {
    expect(toValue(3)).toEqual({ integerValue: '3' });
    expect(toValue(3.5)).toEqual({ doubleValue: 3.5 });
    expect(fromValue({ integerValue: '12' })).toBe(12);
    expect(fromValue({ stringValue: 'x' })).toBe('x');
  });

  it('una sola scrittura: tempo nuovo e gara aggiornata insieme', async () => {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array) => a.fill(7) });
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
      calls.push({ url, body: init?.body ? JSON.parse(init.body) : undefined });
      if (url.includes('/races/') && !init?.body) return new Response('{}', { status: 404 });
      if (url.includes(':runAggregationQuery')) return Response.json([{ result: { aggregateFields: { n: { integerValue: '0' } } } }]);
      return Response.json({});
    });
    const b = new FirestoreBoard('KEY', 'proj');
    const res = await b.submit(race, { name: 'Anna', time: 123.45, distance: 456.7 });
    expect(res.rank).toBe(1);
    const commit = calls.find((c) => c.url.includes(':commit'))!;
    expect(commit.url).toContain('projects/proj/databases/(default)/documents:commit?key=KEY');
    const writes = (commit.body as { writes: { update: { name: string; fields: Record<string, unknown> }; updateMask?: { fieldPaths: string[] } }[] }).writes;
    expect(writes).toHaveLength(2);
    expect(writes[0].update.name).toMatch(/races\/45\.43210_11\.81234_800_4242_r\/results\//);
    expect(writes[0].update.fields).toEqual({ name: { stringValue: 'Anna' }, time: { doubleValue: 123.5 }, distance: { integerValue: '457' } });
    expect(writes[1].updateMask!.fieldPaths).toEqual(['lat', 'lon', 'r', 'seed', 'mode', 'place', 'bestName']);
    vi.unstubAllGlobals();
  });
});
