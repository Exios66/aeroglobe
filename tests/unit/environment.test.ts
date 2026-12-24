import { describe, expect, it, vi } from 'vitest';
import { blankEast, globeCredits, lampStrength, outlineStrength } from '../../src/globe/environment';
import {
  dayGrade, lampGrade, landsatGrade, landsatWater, narrowStars, partOfAncestor, seaTiles, skyGrade, splitSea,
  type Sea,
} from '../../src/globe/pictures';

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
    expect(labels('satellite', true)).toEqual(['NASA Earth Observatory', 'Landsat, NASA and USGS', 'Natural Earth']);
    expect(labels('satellite', false)).toEqual(['NASA Earth Observatory', 'Landsat, NASA and USGS']);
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
    expect(lampStrength(9_000_000)).toBeCloseTo(1, 6);
    expect(lampStrength(2_600_000)).toBeLessThan(0.9);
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

describe('the close picture of the land', () => {
  // Colours sampled from Landsat tiles.
  it('tells water from land that is as dark', () => {
    const water: [string, number, number, number][] = [
      ['New York harbour', 2, 23, 8], ['Lake Michigan', 3, 33, 44], ['Lake Geneva', 6, 18, 26],
      ['the Gulf by Dubai', 6, 33, 60], ['San Francisco Bay, silty', 50, 87, 67], ['its south end', 43, 82, 54], ['the Rio Negro', 0, 2, 0],
    ];
    for (const [name, r, g, b] of water) expect(landsatWater(r, g, b, 1), name).toBeGreaterThan(0.9);
    const land: [string, number, number, number][] = [
      ['an alpine valley in shade', 7, 30, 1], ['forest near Seattle', 10, 43, 2], ['a slope in shade', 17, 45, 10],
      ['the Amazon', 47, 71, 29], ['Manhattan', 92, 105, 70], ['snow', 230, 232, 240], ['snow in shade', 110, 150, 180],
    ];
    for (const [name, r, g, b] of land) expect(landsatWater(r, g, b, 1), name).toBeLessThan(0.1);
    // Haze over the forest of Gabon has the colour of silt, far from any water.
    expect(landsatWater(77, 100, 83, 1)).toBeGreaterThan(0.9);
    expect(landsatWater(77, 100, 83, 0)).toBe(0);
  });

  it('comes close to the colours of the picture it replaces', () => {
    const grade = landsatGrade('night');
    const sea: Sea = { colour: Uint8ClampedArray.from([0, 0, 255, 255]), mask: Uint8ClampedArray.from([0, 0, 0, 255]) };
    // Mean colours of the same ground in Landsat and in the Blue Marble.
    for (const [near, far] of [[[92, 105, 70], [48, 56, 26]], [[176, 157, 127], [120, 108, 77]], [[224, 195, 158], [175, 143, 105]]]) {
      const pixels = Uint8ClampedArray.from([...near, 255]);
      grade(pixels, sea);
      const wanted = graded(dayGrade('night'), far as [number, number, number]);
      for (let c = 0; c < 3; c++) expect(Math.abs(pixels[c] - wanted[c])).toBeLessThan(16);
    }
  });

  const BLUE = [9, 20, 60];
  /** Grades one Landsat pixel, given what the Blue Marble has there: water, water all around, water or a dark lake. */
  const over = (rgb: number[], mask: [number, number, number]) => {
    const pixels = Uint8ClampedArray.from([...rgb, 255]);
    landsatGrade('night')(pixels, {
      colour: Uint8ClampedArray.from([...BLUE, 255]),
      mask: Uint8ClampedArray.from([...mask, 255]),
    });
    return [...pixels];
  };
  const INLAND: [number, number, number] = [0, 0, 0];
  const BY_THE_SHORE: [number, number, number] = [255, 128, 255];
  const OPEN_SEA: [number, number, number] = [255, 255, 255];

  it('takes its water from the other picture, and trusts it on haze at sea but not on snow inland', () => {
    expect(over([2, 23, 8], INLAND)).toEqual([...BLUE, 255]);
    expect(over([63, 83, 103], BY_THE_SHORE)).toEqual([...BLUE, 255]);
    expect(over([110, 150, 180], INLAND)[0]).toBeGreaterThan(30);
  });

  it('leaves out cloud, ice and silt on the open sea, and keeps the beaches and islands', () => {
    // Ice off Alaska, and silt in the Caspian and the Yellow Sea.
    for (const rgb of [[248, 250, 251], [66, 134, 124], [107, 143, 133], [167, 175, 159]]) {
      expect(over(rgb, OPEN_SEA), rgb.join()).toEqual([...BLUE, 255]);
    }
    expect(over([240, 236, 225], BY_THE_SHORE)[0]).toBeGreaterThan(100); // a white beach
    expect(over([47, 71, 29], OPEN_SEA)).toEqual(over([47, 71, 29], INLAND)); // an island too small for the other picture
  });

  it('keeps snow white', () => {
    const [r, g, b] = over([255, 255, 255], INLAND);
    const wanted = graded(dayGrade('night'), [250, 250, 250]);
    for (const [c, value] of [r, g, b].entries()) expect(Math.abs(value - wanted[c])).toBeLessThan(6);
  });

  it('is transparent where Landsat has no picture of the land', () => {
    const size = 64;
    const tile = (sea: number, spot?: [number, number, number]) => {
      const pixels = new Uint8ClampedArray(size * size * 4);
      const mask = new Uint8ClampedArray(size * size * 4);
      for (let i = 0; i < pixels.length; i += 4) {
        pixels[i + 3] = 255;
        if (spot) pixels.set(spot, i);
        mask.set([sea, sea, sea, 255], i);
      }
      // A small lake, as black as a missing picture.
      if (spot) for (let y = 4; y < 12; y++) for (let x = 4; x < 12; x++) pixels.set([0, 1, 0], (y * size + x) * 4);
      landsatGrade('night')(pixels, { colour: mask.map((_, i) => [...BLUE, 255][i % 4]), mask });
      return pixels;
    };
    const blank = tile(0);
    expect(blank.filter((_, i) => i % 4 === 3).every((alpha) => alpha === 0)).toBe(true);
    const sea = tile(255);
    expect([...sea.slice(0, 4)]).toEqual([...BLUE, 255]);
    const lake = tile(0, [47, 71, 29]);
    expect([...lake.slice((6 * size + 6) * 4, (6 * size + 6) * 4 + 4)]).toEqual([...BLUE, 255]);
    expect(lake.filter((_, i) => i % 4 === 3).every((alpha) => alpha === 255)).toBe(true);
  });

  it('shows the picture below instead of water when the colour of the water is not known', () => {
    const pixels = Uint8ClampedArray.from([3, 33, 44, 255, 92, 105, 70, 255, 92, 105, 70, 255, 92, 105, 70, 255]);
    landsatGrade('night')(pixels, null);
    expect(pixels[3]).toBe(0);
    expect(pixels[7]).toBe(255);
  });

  it('finds the water of the other picture, and how far from the shore it is', () => {
    const size = 16;
    const land = [48, 56, 26, 255];
    const pixels = Uint8ClampedArray.from({ length: size * size * 4 }, (_, i) => (
      (Math.floor(i / 4) % size < 8 ? land : [10, 27, 61, 255])[i % 4]
    ));
    pixels.set([0, 0, 0, 255], 15 * 4); // a dark lake, or the gap at the date line
    const { water, mask } = splitSea(pixels, size, 'night');
    const at = (data: Uint8ClampedArray, x: number, y: number) => [...data.slice((y * size + x) * 4, (y * size + x) * 4 + 4)];
    expect(at(mask, 2, 10)).toEqual([0, 109, 0, 255]);
    expect(at(mask, 7, 10)[1]).toBeLessThan(128);
    expect(at(mask, 8, 10)[1]).toBeGreaterThan(128);
    expect(at(mask, 12, 10)).toEqual([255, 255, 255, 255]);
    expect([at(mask, 15, 0)[0], at(mask, 15, 0)[2]]).toEqual([0, 255]);
    expect(at(water, 2, 10)[3]).toBe(0);
    expect(at(water, 12, 10)[3]).toBe(255);
    // Turquoise shallows count as water, and forest does not.
    const one = (rgb: number[]) => splitSea(Uint8ClampedArray.from([...rgb, 255]), 1, 'night').mask[0];
    expect(one([40, 130, 140])).toBe(255);
    expect(one([13, 21, 6])).toBe(0);
    // Lake Michigan is nearly black there: water, but with no colour worth keeping.
    const lake = splitSea(Uint8ClampedArray.from([1, 17, 16, 255]), 1, 'night').mask;
    expect([lake[0], lake[2]]).toEqual([0, 255]);
  });

  it('finds the part of an ancestor tile that a tile covers', () => {
    expect(partOfAncestor(1206, 1539, 2, 256)).toEqual({ left: 128, top: 192, side: 64 });
    expect(partOfAncestor(7, 5, 0, 256)).toEqual({ left: 0, top: 0, side: 256 });
  });

  it('asks for a sea tile once at a time, tries again, and does not remember a failure', async () => {
    vi.useFakeTimers();
    try {
      const fetched = vi.fn().mockResolvedValue({ ok: false, status: 503 });
      vi.stubGlobal('fetch', fetched);
      const tile = seaTiles((x, y, level) => `sea/${level}/${y}/${x}`, 'night');
      const both = Promise.all([tile(3, 4, 8), tile(3, 4, 8)]);
      await vi.runAllTimersAsync();
      await expect(both).resolves.toEqual([null, null]);
      expect(fetched.mock.calls.map(([url]) => url)).toEqual(['sea/8/4/3', 'sea/8/4/3', 'sea/8/4/3']);
      const again = tile(3, 4, 8);
      await vi.runAllTimersAsync();
      await expect(again).resolves.toBeNull();
      expect(fetched).toHaveBeenCalledTimes(6);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
