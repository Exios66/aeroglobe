/**
 * Altitude is coloured like the sky at dusk: sodium amber at the horizon, through coral and
 * orchid, to pale ice at cruise. `contrast` runs from dark to light instead, so it also reads
 * without hue (it follows cividis).
 */
export type AltitudePalette = 'dusk' | 'contrast';

export const ALTITUDE_MAX_FT = 45_000;

type Stop = [altitudeFt: number, hex: string];

export const ALTITUDE_STOPS: Record<AltitudePalette, Stop[]> = {
  dusk: [
    [0, '#ffc15e'],
    [8_000, '#ff8466'],
    [18_000, '#e06fd0'],
    [28_000, '#8f8dff'],
    [36_000, '#8fd6ff'],
    [45_000, '#e6faff'],
  ],
  contrast: [
    [0, '#3b6fb6'],
    [12_000, '#6f8fae'],
    [24_000, '#a9ab86'],
    [36_000, '#dcc95a'],
    [45_000, '#fff27a'],
  ],
};

export type Rgb = [number, number, number];

function parse(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

/** Interpolated palette colour, each channel 0–1. Altitudes outside the scale take its end colours. */
export function altitudeRgb(altitudeFt: number, palette: AltitudePalette = 'dusk'): Rgb {
  const stops = ALTITUDE_STOPS[palette];
  const ft = Number.isFinite(altitudeFt) ? altitudeFt : 0;
  if (ft <= stops[0][0]) return parse(stops[0][1]);
  for (let i = 1; i < stops.length; i++) {
    if (ft > stops[i][0]) continue;
    const from = parse(stops[i - 1][1]);
    const to = parse(stops[i][1]);
    const f = (ft - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]);
    return [from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f, from[2] + (to[2] - from[2]) * f];
  }
  return parse(stops[stops.length - 1][1]);
}

export function altitudeCss(altitudeFt: number, palette: AltitudePalette = 'dusk'): string {
  return `rgb(${altitudeRgb(altitudeFt, palette).map((c) => Math.round(c * 255)).join(' ')})`;
}

/** The whole scale as a CSS gradient, low to high along `direction`. */
export function altitudeGradient(palette: AltitudePalette = 'dusk', direction = 'to right'): string {
  const stops = ALTITUDE_STOPS[palette].map(([ft, hex]) => `${hex} ${((ft / ALTITUDE_MAX_FT) * 100).toFixed(1)}%`);
  return `linear-gradient(${direction}, ${stops.join(', ')})`;
}
