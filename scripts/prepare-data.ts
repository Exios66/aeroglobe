/**
 * Fills `public/data/` before a build. DATA_SOURCE chooses what goes in:
 *
 * - `snapshot` (default): the simulated sample day, and a fresh OpenSky snapshot. If OpenSky cannot be
 *   reached, the last real snapshot already in `public/data/` is kept.
 * - `sample`: rebuilds the sample day and keeps that snapshot, without asking OpenSky.
 * - `fixtures` (default in CI): the simulated sample day alone. Needs no network and always gives the same files.
 */
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { carryDay, replaceDir } from '../pipeline/carry';
import { decodeSamples, type HourChunk } from '../shared/trackCodec';
import { latestDay, latestHour, type Catalog } from '../src/services/staticData';

const OUT = 'public/data';
const SOURCES = ['snapshot', 'sample', 'fixtures'];

const source = process.env.DATA_SOURCE ?? (process.env.CI ? 'fixtures' : 'snapshot');
if (!SOURCES.includes(source)) throw new Error(`DATA_SOURCE must be one of ${SOURCES.join(', ')}`);

function run(command: string, out: string, timeoutS: number, args: string[] = []) {
  execFileSync(process.execPath, ['--import', 'tsx', 'pipeline/cli.ts', command, '--out', out, ...args], {
    stdio: 'inherit', timeout: timeoutS * 1000,
  });
}

/** Fails unless the hour the app opens on has aircraft that move; describes it otherwise. */
async function requireTracks(dir: string): Promise<string> {
  const catalog: Catalog = JSON.parse(await readFile(join(dir, 'catalog.json'), 'utf8'));
  const day = latestDay(catalog);
  const hour = day && latestHour(day);
  if (!day || !hour?.aircraft) throw new Error('data contains no aircraft');
  const chunk: HourChunk = JSON.parse(await readFile(join(dir, hour.file), 'utf8'));
  const tracks = chunk.a.filter((entry) => {
    const points = decodeSamples(entry.p, chunk.t0);
    const first = points[0];
    return first && points.some((point) => point.t > first.t && (point.lat !== first.lat || point.lon !== first.lon));
  }).length;
  if (tracks === 0) throw new Error('data contains no observed flight trails');
  return `Prepared ${day.date} (${day.source}): ${chunk.a.length} aircraft entries, including ${tracks} observed trails.`;
}

const staging = await mkdtemp(join(tmpdir(), 'aeroglobe-build-'));
const data = join(staging, 'data');
const fresh = join(staging, 'snapshot');

try {
  run('simulate', data, 300);
  let snapshot: string | null = null;
  if (source === 'snapshot') {
    try {
      // Four looks over a minute show how fast each aircraft is turning and climbing.
      run('snapshot', fresh, 90, ['--count', '4', '--interval', '20', '--budget', '62']);
      await requireTracks(fresh);
      snapshot = await carryDay(fresh, data, 'opensky');
    } catch (error) {
      console.warn('No new OpenSky snapshot:', error instanceof Error ? error.message : error);
    }
  }
  if (source !== 'fixtures' && !snapshot) {
    snapshot = await carryDay(OUT, data, 'opensky');
    console.log(snapshot ? `Kept the OpenSky snapshot of ${snapshot}.` : 'No OpenSky snapshot; the sample day stands alone.');
  }
  console.log(await requireTracks(data));
  await replaceDir(data, OUT);
} finally {
  await rm(staging, { recursive: true, force: true });
}
