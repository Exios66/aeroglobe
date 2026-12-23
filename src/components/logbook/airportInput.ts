import { searchAirports } from '../../search/places';
import { resolveAirportCode } from '../../search/routeQuery';
import type { AirportRow } from '../../services/staticData';

export type AirportAnswer = { icao: string } | { error: string };

/** How a suggestion is written into the field; its first word is the code. */
export function airportOption(code: string, city: string, name: string): string {
  return `${code}, ${city || name}`;
}

/**
 * Reads what was typed as one airport: a code, a suggestion, or a city that has only one airport
 * in the reference data.
 */
export function readAirport(text: string, airports: Map<string, AirportRow>): AirportAnswer {
  const typed = text.trim();
  if (!typed) return { error: 'Enter an airport' };
  const code = resolveAirportCode(typed, airports) ?? resolveAirportCode(typed.split(',')[0], airports);
  if (code) return { icao: code };
  // Without the reference tables an ICAO code can still be logged as it is.
  if (airports.size === 0 && /^[A-Za-z]{4}$/.test(typed)) return { icao: typed.toUpperCase() };
  const inCity = [...airports.values()].filter((row) => row[3].toLowerCase() === typed.toLowerCase());
  const found = inCity.length ? inCity.map((row) => row[0]) : searchAirports(typed, airports).map((hit) => hit.icao);
  if (found.length === 1) return { icao: found[0] };
  if (found.length > 1) {
    const codes = found.slice(0, 4).map((icao) => airports.get(icao)?.[1] ?? icao);
    return { error: `Several airports match: ${codes.join(', ')}. Enter one code.` };
  }
  return { error: `No airport matches “${typed}”` };
}
