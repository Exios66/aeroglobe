import { describe, expect, it } from 'vitest';
import { ALTITUDE_MAX_FT, ALTITUDE_STOPS, altitudeGradient, fleetRgb } from '../../src/theme/altitude';

describe('altitude colours', () => {
  it('darkens every altitude on the day globe enough to read on pale ground', () => {
    const luminance = (rgb: number[]) => {
      const [r, g, b] = rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ground = luminance([214, 226, 245].map((c) => c / 255));
    for (const palette of ['dusk', 'contrast'] as const) {
      for (let ft = 0; ft <= 45_000; ft += 1_500) {
        expect((ground + 0.05) / (luminance(fleetRgb(ft, palette, 'day')) + 0.05)).toBeGreaterThan(4.5);
        expect(fleetRgb(ft, palette, 'night').every((c) => c >= 0 && c <= 1)).toBe(true);
      }
    }
  });

  it.each(['night', 'day'] as const)('draws the legend in the colours aircraft have in the %s theme', (theme) => {
    for (const palette of ['dusk', 'contrast'] as const) {
      const samples = [...altitudeGradient(palette, theme).matchAll(/rgb\((\d+) (\d+) (\d+)\) ([\d.]+)%/g)]
        .map(([, r, g, b, percent]) => ({ rgb: [Number(r), Number(g), Number(b)], percent: Number(percent) }));
      expect(samples[0].percent).toBe(0);
      expect(samples[samples.length - 1].percent).toBe(100);
      for (const [ft] of ALTITUDE_STOPS[palette]) {
        const percent = Number(((ft / ALTITUDE_MAX_FT) * 100).toFixed(1));
        const drawn = fleetRgb(ft, palette, theme).map((channel) => Math.round(channel * 255));
        expect(samples.find((sample) => sample.percent === percent)?.rgb).toEqual(drawn);
      }
    }
  });
});
