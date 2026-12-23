import type { Theme } from '../hooks/useTheme';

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

const css = (rgb: Rgb) => `rgb(${rgb.map((channel) => Math.round(channel * 255)).join(' ')})`;

export function altitudeCss(altitudeFt: number, palette: AltitudePalette = 'dusk'): string {
  return css(altitudeRgb(altitudeFt, palette));
}

const LUMA: Rgb = [0.2126, 0.7152, 0.0722];

/** The altitude colour for a theme. On the pale day globe it is deepened until it stands out. */
export function fleetRgb(altitudeFt: number, palette: AltitudePalette, theme: Theme): Rgb {
  const rgb = altitudeRgb(altitudeFt, palette);
  if (theme === 'night') return rgb;
  const luma = rgb.reduce((sum, channel, i) => sum + channel * LUMA[i], 0);
  const vivid = rgb.map((channel) => Math.max(0, luma + (channel - luma) * 1.9));
  const vividLuma = vivid.reduce((sum, channel, i) => sum + channel * LUMA[i], 0);
  const target = 0.23 + 0.1 * luma;
  return vivid.map((channel) => Math.min(1, (channel * target) / (vividLuma || 1))) as Rgb;
}

/** The day colours bend between the palette's stops, so the gradient has this many samples to each stretch. */
const GRADIENT_STEPS = 3;

/** The whole scale as a CSS gradient, low to high from left to right, in the colours aircraft have in this theme. */
export function altitudeGradient(palette: AltitudePalette, theme: Theme): string {
  const heights = ALTITUDE_STOPS[palette].flatMap(([ft], i, stops) => {
    const next = stops[i + 1]?.[0];
    return next === undefined ? [ft] : Array.from({ length: GRADIENT_STEPS }, (_, k) => ft + ((next - ft) * k) / GRADIENT_STEPS);
  });
  const samples = heights.map((ft) => `${css(fleetRgb(ft, palette, theme))} ${((ft / ALTITUDE_MAX_FT) * 100).toFixed(1)}%`);
  return `linear-gradient(to right, ${samples.join(', ')})`;
}
