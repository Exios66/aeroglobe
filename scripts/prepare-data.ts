/**
 * Fills `public/data/` before a build. DATA_SOURCE chooses what goes in,
 * besides the simulated sample day:
 *
 * - `recorded` (default): the newest recording already in `public/data/`, or a fresh OpenSky snapshot if there is none.
 * - `snapshot`: a fresh OpenSky snapshot. If OpenSky cannot be reached, that recording is kept.
 * - `sample`: that recording, without asking OpenSky.
 * - `fixtures` (default in CI): the simulated sample day alone. Needs no network and always gives the same files.
 */
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { carryDay, hasRecording, replaceDir } from '../pipeline/carry';
import { decodeHour } from '../shared/trackCodec';
import { latestDay, selectHour, type Catalog } from '../src/services/staticData';

const OUT = 'public/data';
const SOURCES = ['recorded', 'snapshot', 'sample', 'fixtures'];
/** Recordings of real flights, as opposed to the sample day. */
const RECORDINGS = ['adsblol', 'opensky'];

const source = process.env.DATA_SOURCE ?? (process.env.CI ? 'fixtures' : 'recorded');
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
  const hour = day && selectHour(day, null);
  if (!day || !hour?.aircraft) throw new Error('data contains no aircraft');
  const entries = decodeHour(JSON.parse(await readFile(join(dir, hour.file), 'utf8')));
  const tracks = entries.filter(({ points }) => {
    const first = points[0];
    return first && points.some((point) => point.t > first.t && (point.lat !== first.lat || point.lon !== first.lon));
  }).length;
  if (tracks === 0) throw new Error('data contains no observed flight trails');
  return `Prepared ${day.date} (${day.source}): ${entries.length} aircraft entries, including ${tracks} observed trails.`;
}

const staging = await mkdtemp(join(tmpdir(), 'aeroglobe-build-'));
const data = join(staging, 'data');
const fresh = join(staging, 'snapshot');

try {
  run('simulate', data, 300);
  const keep = async () => {
    const kept = await carryDay(OUT, data, RECORDINGS);
    if (kept) console.log(`Kept the recording of ${kept}.`);
    else if (await hasRecording(OUT, RECORDINGS)) {
      throw new Error(`${OUT} has a recording that would be lost: it is in an older format, lacks files, or has the sample day's date. `
        + 'Move it elsewhere, or build with DATA_SOURCE=fixtures to replace it.');
    }
    return kept;
  };
  let recording = source === 'recorded' || source === 'sample' ? await keep() : null;
  if (!recording && (source === 'recorded' || source === 'snapshot')) {
    try {
      // Four looks over a minute show how fast each aircraft is turning and climbing.
      run('snapshot', fresh, 90, ['--count', '4', '--interval', '20', '--budget', '62']);
      await requireTracks(fresh);
      recording = await carryDay(fresh, data, ['opensky']);
    } catch (error) {
      console.warn('No new OpenSky snapshot:', error instanceof Error ? error.message : error);
    }
  }
  if (!recording && source === 'snapshot') recording = await keep();
  if (!recording) console.log('No recording; the sample day stands alone.');
  console.log(await requireTracks(data));
  await replaceDir(data, OUT);
} finally {
  await rm(staging, { recursive: true, force: true });
}
