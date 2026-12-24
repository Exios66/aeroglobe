/**
 * Measures how far projections are off after half a minute to an hour, on the raw traces of a full day. The design and
 * its limits are described in `evaluation.ts`.
 *
 *   npm run evaluate -- --date 2026-12-22 --traces <folder>
 *
 * The folder is the archive's own `traces/`, unpacked whole or in part. Its 256 folders are named by the last two digits
 * of the aircraft's address, so any of them are a fair sample. `--write` also saves the figures to
 * docs/evaluation.json.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { normalizeTrace } from '../pipeline/normalize';
import { parseTraceFile } from '../pipeline/readsb';
import { cutAt, scoreHorizons, type HorizonResult, type Method, type Trial } from './evaluation';

const OUTPUT = fileURLToPath(new URL('../docs/evaluation.json', import.meta.url));
/** The model's turn was tuned on the aircraft in these folders, so they take no part in measuring it. */
const TUNED_ON = /[08]$/;
/** Hours in UTC. The first is the hour the app opens on; the others show how much one instant differs from the next. */
const CUTS = [16, 2, 4, 6, 8, 10, 12, 14, 18, 20, 22];
const NAMES: Record<Method, string> = { model: 'model', heldStill: 'held still', constantVelocity: 'constant velocity' };

const { values: options } = parseArgs({
  options: {
    date: { type: 'string' }, traces: { type: 'string' }, write: { type: 'boolean', default: false },
  },
});

async function run(date: string, traces: string) {
  const start = Date.parse(`${date}T00:00:00Z`) / 1000;
  if (!Number.isFinite(start)) throw new Error('--date must be YYYY-MM-DD');
  const cuts = CUTS.map((hour) => ({ hour, trials: [] as Trial[] }));
  let files = 0;
  for (const folder of (await readdir(traces)).sort()) {
    if (TUNED_ON.test(folder)) continue;
    for (const file of await readdir(join(traces, folder))) {
      const track = normalizeTrace(parseTraceFile(await readFile(join(traces, folder, file))));
      files++;
      if (!track) continue;
      for (const { hour, trials } of cuts) {
        const trial = cutAt(track, start + hour * 3600);
        if (trial) trials.push(trial);
      }
    }
  }
  if (!files) throw new Error(`${traces} has no traces`);
  return {
    date, source: 'adsblol', files,
    cuts: cuts.map(({ hour, trials }) => ({ hour, aircraft: trials.length, horizons: scoreHorizons(trials) })),
  };
}

const km = (metres: number) => (metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`);

function print(hour: number, aircraft: number, horizons: HorizonResult[]): void {
  console.log(`\nCut at ${String(hour).padStart(2, '0')}:00 UTC, ${aircraft} aircraft in the air`);
  for (const { minutes, landed, notHeard, notShown, rows } of horizons) {
    console.log(`  after ${minutes} min: ${rows[0]?.n ?? 0} measured, ${landed} landed, ${notHeard} not heard, ${notShown} no longer shown`);
    for (const row of rows) {
      console.log(`    ${row.group.padEnd(9)} ${NAMES[row.method].padEnd(18)} median ${km(row.medianM)} (${row.medianIntervalM.map(km).join(' to ')}), 90th percentile ${km(row.p90M)}, ${(row.within10km * 100).toFixed(1)}% within 10 km`);
    }
  }
}

try {
  if (!options.date || !options.traces) throw new Error('--date and --traces are needed');
  const result = await run(options.date, options.traces);
  for (const { hour, aircraft, horizons } of result.cuts) print(hour, aircraft, horizons);
  if (options.write) {
    const json = JSON.stringify(result, null, 2).replace(/\{\s*"group"[^{}]*\}/g, (row) => row.replace(/\s+/g, ' '));
    await writeFile(OUTPUT, `${json}\n`);
    console.log('\nSaved to docs/evaluation.json');
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
