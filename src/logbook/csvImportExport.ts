import { haversineDistance } from '../utils/geo';
import type { LogbookEntry } from './db';

const CSV_HEADER = 'id,date,flight,dep,arr,aircraft,registration,seat,notes,linked';
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Serializes the logbook to a stable, versioned JSON document. */
export function toJson(entries: LogbookEntry[]): string {
  return JSON.stringify({ v: 1, entries }, null, 2);
}

/** What a file held: the flights that can be kept, and how many rows could not be. */
export interface LogbookImport {
  entries: LogbookEntry[];
  skipped: number;
}

/** Parses the JSON export. Throws when the document as a whole is not one. */
export function fromJson(json: string): LogbookImport {
  const body = JSON.parse(json) as { v: number; entries: unknown };
  if (!Array.isArray(body.entries) || typeof body.v !== 'number') {
    throw new Error('not a logbook export (expected { v, entries })');
  }
  return readEntries(body.entries);
}

/**
 * CSV export (RFC 4180: CRLF rows, quoting only where required, never the header row).
 * Cells that could be misread as spreadsheet formulas (=, +, -, @) are neutralized with a
 * leading apostrophe so opening the export can never execute anything. A cell that already has
 * apostrophes there gains one too, so `fromCsv` can always take exactly one off.
 */
export function toCsv(entries: LogbookEntry[]): string {
  const rows = entries.map((entry) => [
    entry.id,
    entry.date,
    entry.flightNumber ?? '',
    entry.depIcao ?? '',
    entry.arrIcao ?? '',
    entry.aircraftType ?? '',
    entry.registration ?? '',
    entry.seat ?? '',
    entry.notes ?? '',
    entry.linkedFlightId ?? '',
  ].map(csvCell));
  return [CSV_HEADER, ...rows.map((row) => row.join(','))].join('\r\n');
}

export function csvCell(value: string): string {
  let cell = value;
  if (/^'*[=+@-]/.test(cell)) cell = `'${cell}`;
  return /["\r\n,]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

/**
 * Parses the CSV export with a full-file tokenizer so quoted cells may embed commas,
 * quotes, and newlines exactly as `toCsv` writes them. Blank rows are ignored. Throws when the
 * header is not a logbook's.
 */
export function fromCsv(csv: string): LogbookImport {
  const [header = [], ...rows] = parseCsvDocument(csv).filter((cells) => cells.some((cell) => cell.trim()));
  if (header.join(',') !== CSV_HEADER) {
    throw new Error(`not a logbook CSV (expected header "${CSV_HEADER}")`);
  }
  return readEntries(rows.map((cells) => {
    const [id, date, flightNumber, depIcao, arrIcao, aircraftType, registration, seat, notes, linkedFlightId] = cells
      .map((cell) => cell.replace(/^'(?='*[=+@-])/, ''));
    return { id, date, flightNumber, depIcao, arrIcao, aircraftType, registration, seat, notes, linkedFlightId };
  }));
}

/**
 * Tokenizes a whole CSV document into rows of cells, honouring RFC 4180 quoting so cells may
 * embed commas, escaped quotes, and newlines exactly as `toCsv` writes them.
 */
function parseCsvDocument(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let current = '';
  let inQuotes = false;
  let sawAnyCell = false;

  const pushCell = () => {
    row.push(current);
    current = '';
    sawAnyCell = true;
  };
  const pushRow = () => {
    pushCell();
    if (sawAnyCell) {
      rows.push(row);
      row = [];
      sawAnyCell = false;
    }
  };

  for (let index = 0; index < csv.length; index++) {
    const char = csv[index];
    if (inQuotes) {
      if (char === '"') {
        if (csv[index + 1] === '"') {
          current += '"';
          index++;
        } else {
          inQuotes = false;
        }
      } else {
        current += char;
      }
      continue;
    }
    if (char === '"' && current === '') {
      inQuotes = true;
      continue;
    }
    if (char === ',') {
      pushCell();
      continue;
    }
    if (char === '\r') {
      if (csv[index + 1] === '\n') index++;
      pushRow();
      continue;
    }
    if (char === '\n') {
      pushRow();
      continue;
    }
    current += char;
    sawAnyCell = true;
  }
  if (current !== '' || sawAnyCell) pushRow();
  return rows;
}

/**
 * A real calendar-day check, not just the digit shape: `2026-02-31` constructs a rolled-over
 * March date, so its normalized UTC fields cannot round-trip to the same day.
 */
export function isValidIsoDay(date: string): boolean {
  if (!ISO_DATE.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime())
    && parsed.getUTCFullYear() === Number(date.slice(0, 4))
    && parsed.getUTCMonth() + 1 === Number(date.slice(5, 7))
    && parsed.getUTCDate() === Number(date.slice(8, 10));
}

function readEntries(candidates: unknown[]): LogbookImport {
  const entries = candidates.map(readEntry).filter((entry) => entry !== null);
  return { entries, skipped: candidates.length - entries.length };
}

/** A field as text. Anything but text or a number is dropped, because the panel could not show it. */
function text(value: unknown): string | undefined {
  return typeof value === 'string' || Number.isFinite(value) ? String(value) || undefined : undefined;
}

/** Keeps only the fields of a logbook entry, or null without a real date and both airports. */
function readEntry(candidate: unknown): LogbookEntry | null {
  const source = (candidate ?? {}) as Record<keyof LogbookEntry, unknown>;
  const date = text(source.date);
  const depIcao = text(source.depIcao);
  const arrIcao = text(source.arrIcao);
  if (!date || !isValidIsoDay(date) || !depIcao || !arrIcao) return null;
  const flightNumber = text(source.flightNumber);
  return {
    id: text(source.id) ?? `${date}-${(flightNumber ?? depIcao).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    date,
    flightNumber,
    depIcao,
    arrIcao,
    aircraftType: text(source.aircraftType),
    registration: text(source.registration),
    seat: text(source.seat),
    notes: text(source.notes),
    linkedFlightId: text(source.linkedFlightId),
  };
}

/** Distance helper for the panel; pairs are [lon, lat]. */
export function pairKm(origin: [number, number] | undefined, destination: [number, number] | undefined): number | null {
  if (!origin || !destination) return null;
  return haversineDistance(origin, destination);
}
