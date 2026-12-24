import { describe, expect, it } from 'vitest';
import { blankEast, globeCredits, lampStrength, outlineStrength } from '../../src/globe/environment';
import { dayGrade, lampGrade, narrowStars, skyGrade } from '../../src/globe/pictures';

const graded = (grade: (pixels: Uint8ClampedArray) => void, rgb: [number, number, number]) => {
  const pixels = Uint8ClampedArray.from([...rgb, 255]);
  grade(pixels);
  return [...pixels];
};

describe('globeCredits', () => {
  it('names only the sources in use', () => {
    const labels = (globeStyle: 'satellite' | 'chart' | 'street', borders: boolean) => (
      globeCredits({ globeStyle, borders }).map((credit) => credit.label)
    );
    expect(labels('satellite', true)).toEqual(['NASA Earth Observatory', 'Natural Earth']);
    expect(labels('satellite', false)).toEqual(['NASA Earth Observatory']);
    expect(labels('chart', false)).toEqual(['Natural Earth']);
    expect(labels('street', true)).toContain('© OpenStreetMap contributors');
  });

  it('links the OpenStreetMap credit to its copyright page', () => {
    const osm = globeCredits({ globeStyle: 'street', borders: true }).find((credit) => credit.label.includes('OpenStreetMap'));
    expect(osm?.href).toBe('https://www.openstreetmap.org/copyright');
  });
});

describe('blankEast', () => {
  it('counts the dark columns at the date line, and only there', () => {
    expect([4, 5, 6, 8].map((level) => blankEast(2 ** level - 1, level))).toEqual([0, 1, 2, 8]);
    expect(blankEast(0, 6)).toBe(0);
  });
});

describe('lampStrength', () => {
  it('is full over a continent, faint low over a city, and steady in between', () => {
    expect(lampStrength(15_000_000)).toBe(1);
    expect(lampStrength(1_500_000)).toBeCloseTo(1, 6);
    expect(lampStrength(100_000)).toBeCloseTo(0.1, 6);
    expect(lampStrength(300)).toBe(0.1);
    const between = [700_000, 400_000, 200_000, 120_000].map(lampStrength);
    expect(between).toEqual([...between].sort((a, b) => b - a));
  });

  it('copes with a camera below sea level', () => {
    expect(lampStrength(-20)).toBe(0.1);
  });
});

describe('outlineStrength', () => {
  it('is full over a continent and gone where the drawn coast would cut across the real one', () => {
    expect(outlineStrength(15_000_000)).toBe(1);
    expect(outlineStrength(700_000)).toBeCloseTo(1, 6);
    expect(outlineStrength(400_000)).toBeGreaterThan(0.3);
    expect(outlineStrength(180_000)).toBeCloseTo(0, 6);
    expect(outlineStrength(-20)).toBe(0);
  });
});

describe('picture grading', () => {
  // Colours sampled from the bundled pictures.
  it('keeps lamps and drops moonlit ground', () => {
    const lamp = lampGrade(1);
    expect(graded(lamp, [120, 115, 116])[3]).toBeGreaterThan(180); // Paris
    expect(graded(lamp, [11, 58, 81])[3]).toBe(0); // the Sahara by moonlight
    expect(graded(lamp, [11, 60, 82])[3]).toBe(0); // Antarctica
    expect(graded(lamp, [1, 14, 30])[3]).toBe(0); // the Atlantic
  });

  it('gives the nearly black pixels of a lake one even blue, and leaves shaded forest alone', () => {
    const day = dayGrade('day');
    const lake = ([[0, 5, 9], [1, 7, 5], [2, 8, 4]] as [number, number, number][]).map((rgb) => graded(day, rgb));
    for (const pixel of lake) expect(pixel).toEqual(lake[0]);
    expect(lake[0][2]).toBeGreaterThan(lake[0][0] * 2);
    const [r, g, b] = graded(day, [6, 18, 0]);
    expect(g).toBeGreaterThan(Math.max(r, b));
  });

  it('keeps water blue and darker than land, and snow short of white', () => {
    const night = dayGrade('night');
    const [r, , b] = graded(night, [10, 27, 61]);
    expect(b).toBeGreaterThan(r * 2);
    const sahara = graded(night, [199, 168, 122]);
    expect(sahara[0]).toBeGreaterThan(sahara[2]);
    expect(sahara[0]).toBeGreaterThan(b);
    expect(Math.max(...graded(night, [241, 241, 241]).slice(0, 3))).toBeLessThan(200);
  });

  it('turns the grain between stars into plain space', () => {
    expect(graded(skyGrade([5, 8, 26]), [12, 11, 9]).slice(0, 3)).toEqual([5, 8, 26]);
  });

  it('leaves out stars too faint to tell from noise, and keeps bright ones', () => {
    const sky = skyGrade([5, 8, 26]);
    expect(graded(sky, [32, 32, 32]).slice(0, 3)).toEqual([5, 8, 26]);
    expect(Math.min(...graded(sky, [210, 210, 210]))).toBeGreaterThan(150);
  });

  it('narrows a bright star to its centre and leaves faint ones alone', () => {
    const row = [20, 124, 217, 124, 20, 40, 50];
    const image = { data: Uint8ClampedArray.from(row.flatMap((v) => [v, v, v, 255])), width: row.length, height: 1 };
    narrowStars(image);
    expect([0, 1, 2, 3, 4, 5, 6].map((x) => image.data[x * 4])).toEqual([20, 13, 217, 13, 20, 40, 50]);
  });
});
