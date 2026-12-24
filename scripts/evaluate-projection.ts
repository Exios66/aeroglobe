/**
 * Measures how far the motion model's projections land from the recorded truth. The design of the measurement
 * and its limits are described in `evaluation.ts`.
 *
 *   npm run evaluate                      scores the recording in public/data/
 *   npm run evaluate -- --data <place>    scores one in another folder or at a URL
 *   npm run evaluate -- --write           also saves the figures to docs/evaluation.json
 *
 * Git does not track the recording. The published one is at https://exios66.github.io/aeroglobe/data/ until a new
 * one replaces it, so the result names the SHA-256 of the file it was measured on.
 */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { fetchChunkStates, latestDay, selectHour, type Catalog, type CatalogDay } from '../src/services/staticData';
import { Fleet, SILENCE_LIMIT_S } from '../src/sim/fleet';
import type { Flight } from '../src/types/flight';
import {
  EVERYONE, FROM_ONE_REPORT, FROM_TWO_REPORTS, gainOverConstantVelocity, holdOut, IMPLAUSIBLE_MS, recordingQuality, score,
  type ErrorRow, type Exclusions, type HoldOutDesign, type Method, type RecordingQuality,
} from './evaluation';
import { BOOTSTRAP, quantile } from './statistics';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUTPUT = join(ROOT, 'docs/evaluation.json');
const PUBLISHED = 'https://exios66.github.io/aeroglobe/data/';

async function readBytes(place: string, file: string): Promise<Buffer> {
  if (!/^https?:/.test(place)) return readFile(join(place, file));
  const response = await fetch(new URL(file, place.endsWith('/') ? place : `${place}/`));
  if (!response.ok) throw new Error(`${response.url} answered with status ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/** The newest day that was observed. Scoring a simulated one would test the project against itself. */
function recordedDay(catalog: Catalog): CatalogDay {
  const day = latestDay({ ...catalog, days: catalog.days.filter(({ source }) => source !== 'simulated') });
  if (!day) throw new Error('the catalog has no recorded day, only simulated ones');
  return day;
}

/** Loads the hour the app opens on, decoded by the app's own loader. */
async function loadRecording(place: string) {
  const catalog = JSON.parse((await readBytes(place, 'catalog.json')).toString('utf8')) as Catalog;
  const day = recordedDay(catalog);
  const hour = selectHour(day, null);
  if (!hour) throw new Error(`the catalog lists no hours for ${day.date}`);
  const bytes = await readBytes(place, hour.file);
  // The loader fetches a base plus a file name. A data URL hands it exactly the bytes the checksum is taken of.
  const flights = await fetchChunkStates('data:application/json;base64,', bytes.toString('base64'));
  const { bounds } = new Fleet(flights);
  if (!bounds) throw new Error(`${hour.file} has no positions`);
  return {
    flights,
    recording: {
      date: day.date,
      source: day.source,
      file: hour.file,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length,
      gzipBytes: gzipSync(bytes).length,
      endsAt: new Date(bounds[1] * 1000).toISOString(),
    },
  };
}

const ALL_METHODS: Method[] = ['model', 'heldStill', 'constantVelocity'];

function evaluate(flights: Flight[]) {
  const describe = ({ known, gapS }: HoldOutDesign, { trials, excluded }: ReturnType<typeof holdOut>) => ({
    knownReports: known,
    gapS,
    medianGapS: quantile(trials.map((trial) => trial.gapS), 0.5),
    excluded,
  });
  const one = holdOut(flights, FROM_ONE_REPORT);
  const two = holdOut(flights, FROM_TWO_REPORTS);
  const projectedFromTwo = two.trials.filter(({ projected }) => projected);
  const turning = projectedFromTwo.filter(({ turnKnown }) => turnKnown);
  return {
    fromOneReport: {
      ...describe(FROM_ONE_REPORT, one),
      airborne: score(one.trials, ALL_METHODS),
      // Without constant velocity, which is what a projection from one report is.
      projected: score(one.trials.filter(({ projected }) => projected), ['model', 'heldStill']),
    },
    fromTwoReports: {
      ...describe(FROM_TWO_REPORTS, two),
      airborne: score(two.trials, ALL_METHODS, EVERYONE),
      projected: score(projectedFromTwo, ALL_METHODS, EVERYONE),
      projectedInKnownTurn: score(turning, ALL_METHODS, EVERYONE),
      gainInKnownTurn: gainOverConstantVelocity(turning),
    },
  };
}

const METHOD_NAMES: Record<Method, string> = { model: 'model', heldStill: 'held still', constantVelocity: 'constant velocity' };
const whole = (value: number) => Math.round(value).toLocaleString('en-US');
const percent = (share: number) => `${(share * 100).toFixed(1)}%`;

function printTable(title: string, rows: ErrorRow[]): void {
  const cells = rows.map((row, i) => [
    row.group === rows[i - 1]?.group ? '' : row.group,
    row.group === rows[i - 1]?.group ? '' : whole(row.n),
    METHOD_NAMES[row.method],
    whole(row.medianM),
    row.medianIntervalM.map(whole).join(' to '),
    whole(row.p90M),
    whole(row.p95M),
    percent(row.within500m),
    percent(row.within1km),
  ]);
  const table = [['group', 'n', 'method', 'median', '95% interval', 'p90', 'p95', '<= 500 m', '<= 1 km'], ...cells];
  const widths = table[0].map((_, column) => Math.max(...table.map((row) => row[column].length)));
  console.log(`\n${title}`);
  for (const row of table) {
    console.log(`  ${row.map((cell, column) => (column === 0 || column === 2 ? cell.padEnd(widths[column]) : cell.padStart(widths[column]))).join('  ')}`);
  }
}

function printExcluded(excluded: Exclusions, needed: string, gapS: [number, number]): void {
  console.log(`Left out: ${whole(excluded.reports)} without ${needed}, ${whole(excluded.onGround)} on the ground when last known, `
    + `${whole(excluded.gap)} with a gap outside ${gapS.join(' to ')} s, ${whole(excluded.notShown)} no longer shown by the model.`);
}

type Result = ReturnType<typeof evaluate> & {
  recording: Awaited<ReturnType<typeof loadRecording>>['recording'];
  quality: RecordingQuality;
  bootstrap: typeof BOOTSTRAP;
};

function printReport({ recording, quality, fromOneReport: one, fromTwoReports: two }: Result): void {
  console.log(`Recording of ${recording.date} (${recording.source}), ending ${recording.endsAt}`);
  console.log(`${recording.file}, ${whole(recording.bytes)} bytes, ${whole(recording.gzipBytes)} compressed`);
  console.log(`SHA-256 ${recording.sha256}`);

  console.log('\nDATA QUALITY');
  for (const [count, text] of [
    [quality.aircraft, 'aircraft'],
    [quality.reports, 'reports'],
    [quality.singleReport, 'aircraft with a single report'],
    [quality.silentAtEnd, `aircraft silent for more than ${SILENCE_LIMIT_S} s when the recording ended`],
    [quality.implausibleSegments, `of ${whole(quality.segments)} steps between reports imply more than ${IMPLAUSIBLE_MS} m/s (${whole(quality.aircraftWithImplausibleSegments)} aircraft)`],
    [quality.implausibleReportedSpeeds, `reports state more than ${IMPLAUSIBLE_MS} m/s; the model treats those speeds as missing`],
  ] as const) console.log(`  ${whole(count).padStart(6)}  ${text}`);

  console.log(`\nFROM ONE REPORT: the first report known, the last one hidden, a median of ${one.medianGapS} s later`);
  printExcluded(one.excluded, 'two reports', one.gapS);
  printTable('Every airborne aircraft, held still where the model declines to project. Error in meters.', one.airborne);
  printTable('Only the aircraft the model projects. From one report the model is constant velocity.', one.projected);

  console.log(`\nFROM TWO REPORTS: aircraft with three, the third hidden, a median of ${two.medianGapS} s later`);
  printExcluded(two.excluded, 'exactly three reports', two.gapS);
  printTable('Every airborne aircraft', two.airborne);
  printTable('Only the aircraft the model projects', two.projected);
  printTable('Of those, the ones whose two reports showed a turn', two.projectedInKnownTurn);
  const gain = two.gainInKnownTurn;
  console.log(`  In a turn the model was closer than constant velocity for ${gain.modelCloser} of ${gain.n} aircraft, `
    + `by a median of ${whole(gain.medianGainM)} m (${gain.medianGainIntervalM.map(whole).join(' to ')}).`);
}

/** Indented JSON with each row on one line, so that a change of result reads as a change of rows. */
function toJson(result: Result): string {
  return `${JSON.stringify(result, null, 2)
    .replace(/\{\s*"group"[^{}]*\}|\[[^{}[\]]*\]/g, (row) => row.replace(/\s+/g, ' '))}\n`;
}

const { values: options } = parseArgs({
  options: { data: { type: 'string', default: join(ROOT, 'public/data') }, write: { type: 'boolean', default: false } },
});

try {
  const { flights, recording } = await loadRecording(options.data);
  const result: Result = { recording, quality: recordingQuality(flights), bootstrap: BOOTSTRAP, ...evaluate(flights) };
  printReport(result);
  if (options.write) {
    await writeFile(OUTPUT, toJson(result));
    console.log('\nSaved to docs/evaluation.json');
  }
} catch (error) {
  console.error(`Could not evaluate ${options.data}: ${error instanceof Error ? error.message : error}`);
  console.error(`The published recording can be used instead: npm run evaluate -- --data ${PUBLISHED}`);
  process.exitCode = 1;
}
