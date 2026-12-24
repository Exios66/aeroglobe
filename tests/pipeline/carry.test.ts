// @vitest-environment node
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { carryDay, hasRecording, replaceDir } from '../../pipeline/carry';
import type { Catalog, CatalogDay } from '../../pipeline/types';

let root: string;
const from = () => join(root, 'from');
const into = () => join(root, 'into');
const catalogOf = async (dir: string) => JSON.parse(await readFile(join(dir, 'catalog.json'), 'utf8')) as Catalog;

async function put(path: string, body: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, body);
}

async function dataDir(dir: string, days: { date: string; source: string; featured?: boolean; aircraft?: number }[]) {
  const built: CatalogDay[] = days.map(({ date, source, featured = false, aircraft = 5 }) => ({
    date, source, featured, attribution: `by ${source}`, flightsFile: `flights/${date}.json`,
    hours: [{ h: 18, file: `tracks/${date}/18.json`, bytes: 10, aircraft }],
  }));
  for (const day of built) {
    await put(join(dir, day.flightsFile), `flights of ${day.date}`);
    await put(join(dir, day.hours[0].file), `tracks of ${day.date}`);
  }
  const catalog: Catalog = {
    schemaVersion: 2, generatedAt: '2026-01-01T00:00:00Z', days: built,
    airportsFile: 'ref/airports.json', airlinesFile: 'ref/airlines.json', timezonesFile: 'ref/timezones.topo.json',
  };
  await put(join(dir, 'catalog.json'), JSON.stringify(catalog));
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'aeroglobe-carry-'));
  await dataDir(into(), [{ date: '2026-10-12', source: 'simulated', featured: true }]);
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe('carryDay', () => {
  it('brings the newest real snapshot and its files, keeping its attribution and the sample day', async () => {
    await dataDir(from(), [
      { date: '2026-11-07', source: 'opensky' },
      { date: '2026-11-08', source: 'opensky' },
      { date: '2026-12-01', source: 'fixtures' },
    ]);
    expect(await carryDay(from(), into(), ['opensky'])).toBe('2026-11-08');
    const { days } = await catalogOf(into());
    expect(days.map((day) => [day.date, day.source, day.attribution])).toEqual([
      ['2026-11-08', 'opensky', 'by opensky'],
      ['2026-10-12', 'simulated', 'by simulated'],
    ]);
    expect(await readFile(join(into(), 'tracks/2026-11-08/18.json'), 'utf8')).toBe('tracks of 2026-11-08');
    expect(await readFile(join(into(), 'flights/2026-11-08.json'), 'utf8')).toBe('flights of 2026-11-08');
  });

  it.each([
    ['there is no such directory', async () => undefined],
    ['it has no day from that source', () => dataDir(from(), [{ date: '2026-11-08', source: 'fixtures' }])],
    ['the snapshot is empty', () => dataDir(from(), [{ date: '2026-11-08', source: 'opensky', aircraft: 0 }])],
    ['the date is taken', () => dataDir(from(), [{ date: '2026-10-12', source: 'opensky' }])],
    ['a file is missing', async () => {
      await dataDir(from(), [{ date: '2026-11-08', source: 'opensky' }]);
      await rm(join(from(), 'tracks/2026-11-08/18.json'));
    }],
  ])('changes nothing when %s', async (_reason, prepare) => {
    await prepare();
    const before = await catalogOf(into());
    expect(await carryDay(from(), into(), ['opensky'])).toBeNull();
    expect(await catalogOf(into())).toEqual(before);
  });
});

describe('hasRecording', () => {
  it('finds a recording that cannot be carried over, and no sample day, empty day or missing folder', async () => {
    const sources = ['adsblol', 'opensky'];
    expect(await hasRecording(from(), sources)).toBe(false);
    expect(await hasRecording(into(), sources)).toBe(false);
    await dataDir(from(), [{ date: '2026-11-08', source: 'opensky', aircraft: 0 }]);
    expect(await hasRecording(from(), sources)).toBe(false);
    await dataDir(from(), [{ date: '2026-10-12', source: 'adsblol' }]);
    await put(join(from(), 'catalog.json'), JSON.stringify({ ...await catalogOf(from()), schemaVersion: 1 }));
    expect(await carryDay(from(), into(), sources)).toBeNull();
    expect(await hasRecording(from(), sources)).toBe(true);
  });
});

describe('replaceDir', () => {
  it('leaves only the new files, readable by a web server, and no debris', async () => {
    await dataDir(from(), [{ date: '2026-11-08', source: 'opensky' }]);
    await replaceDir(from(), into());
    expect((await catalogOf(into())).days.map((day) => day.date)).toEqual(['2026-11-08']);
    expect(await readdir(join(into(), 'tracks'))).toEqual(['2026-11-08']);
    expect((await readdir(root)).sort()).toEqual(['from', 'into']);
    expect((await stat(into())).mode & 0o777).toBe(0o755);
  });

  it('creates the target when there is none', async () => {
    await replaceDir(into(), join(root, 'new'));
    expect((await catalogOf(join(root, 'new'))).days).toHaveLength(1);
  });
});
