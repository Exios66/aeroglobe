import { describe, expect, it, vi } from 'vitest';
import { blankEast, globeCredits, lampStrength, outlineStrength } from '../../src/globe/environment';
import {
  dayGrade, infraredWater, lampGrade, landsatGrade, narrowStars, partOfAncestor, seaTiles, skyGrade, splitSea,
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
  // Bands 7, 4 and 3, sampled from Landsat's infrared tiles.
  type Rgb = [number, number, number];
  const WATER: Rgb = [0, 1, 49];
  const FOREST: Rgb = [11, 165, 69];
  const CONCRETE: Rgb = [137, 126, 140];
  const SNOW: Rgb = [10, 236, 250];

  it('tells water from land in infrared, whatever is in the water', () => {
    for (const [name, band7, band4] of [['a silty river', 0, 1], ['an estuary', 4, 16], ['a mud flat awash', 10, 30]] as const) {
      expect(infraredWater(band7, band4, 1), name).toBe(1);
    }
    for (const [band7, band4] of [FOREST, CONCRETE, SNOW, [60, 80, 90]]) expect(infraredWater(band7, band4, 1)).toBe(0);
    // Deep shade in the mountains is as dark, and has no water near it.
    expect(infraredWater(8, 11, 0)).toBe(0);
  });

  it('comes close to the colours of the picture it replaces', () => {
    const grade = landsatGrade('night');
    const sea: Sea = { colour: Uint8ClampedArray.from([0, 0, 255, 255]), mask: Uint8ClampedArray.from([0, 0, 0, 255]) };
    // Mean colours of the same ground in Landsat and in the Blue Marble.
    for (const [near, far] of [[[92, 105, 70], [48, 56, 26]], [[176, 157, 127], [120, 108, 77]], [[224, 195, 158], [175, 143, 105]]]) {
      const pixels = Uint8ClampedArray.from([...near, 255]);
      grade(pixels, Uint8ClampedArray.from([...CONCRETE, 255]), sea);
      const wanted = graded(dayGrade('night'), far as [number, number, number]);
      for (let c = 0; c < 3; c++) expect(Math.abs(pixels[c] - wanted[c])).toBeLessThan(16);
    }
  });

  const BLUE = [9, 20, 60];
  /** Grades one Landsat pixel, given its infrared and what is known of the water there: is it water, and how far out. */
  const over = (rgb: number[], infrared: Rgb | null, mask: [number, number]) => {
    const pixels = Uint8ClampedArray.from([...rgb, 255]);
    landsatGrade('night')(pixels, infrared && Uint8ClampedArray.from([...infrared, 255]), {
      colour: Uint8ClampedArray.from([...BLUE, 255]),
      mask: Uint8ClampedArray.from([...mask, 0, 255]),
    });
    return [...pixels];
  };
  const INLAND: [number, number] = [0, 0];
  const SHORE: [number, number] = [255, 128];
  const OPEN_SEA: [number, number] = [255, 255];

  it('paints silty and hazy water with the water of the other picture, and leaves dark forest alone', () => {
    // The Hudson, San Francisco Bay and haze off Hong Kong.
    for (const rgb of [[60, 75, 50], [50, 87, 67], [107, 143, 133]]) expect(over(rgb, WATER, SHORE), rgb.join()).toEqual([...BLUE, 255]);
    const forest = over([10, 43, 24], FOREST, SHORE);
    expect(forest).toEqual(over([10, 43, 24], FOREST, INLAND));
    expect(forest[1]).toBeGreaterThan(forest[2]);
    // An airport built on land that the map of water does not know yet.
    expect(over([176, 157, 127], CONCRETE, SHORE)).toEqual(over([176, 157, 127], CONCRETE, INLAND));
    // Shade in the mountains, far from water.
    expect(over([44, 52, 53], [8, 11, 46], INLAND)).not.toEqual([...BLUE, 255]);
  });

  it('leaves out cloud and ice on the open sea, and keeps green islands', () => {
    expect(over([248, 250, 251], [180, 220, 230], OPEN_SEA)).toEqual([...BLUE, 255]);
    expect(over([248, 250, 251], SNOW, OPEN_SEA)).toEqual([...BLUE, 255]);
    expect(over([47, 71, 29], FOREST, OPEN_SEA)).toEqual(over([47, 71, 29], FOREST, INLAND));
  });

  it('keeps snow white, in the sun and in shade', () => {
    const [r, g, b] = over([255, 255, 255], SNOW, INLAND);
    const wanted = graded(dayGrade('night'), [250, 250, 250]);
    for (const [c, value] of [r, g, b].entries()) expect(Math.abs(value - wanted[c])).toBeLessThan(6);
    const shade = over([149, 178, 208], [6, 150, 180], INLAND);
    expect(shade[2]).toBeGreaterThanOrEqual(shade[0]); // not khaki
    expect(shade[1]).toBeGreaterThan(80);
  });

  it('is transparent where Landsat has no picture of the land, or only some of its channels', () => {
    expect(over([0, 0, 0], [0, 0, 0], INLAND)[3]).toBe(0);
    expect(over([0, 1, 0], WATER, SHORE)).toEqual([...BLUE, 255]); // black water
    // The end of a strip in the Atacama, where only red is left.
    expect(over([118, 0, 0], [112, 119, 147], INLAND)[3]).toBe(0);
    expect(over([132, 54, 32], [111, 120, 159], INLAND)[3]).toBe(0);
    expect(over([224, 170, 110], [200, 170, 190], INLAND)[3]).toBe(255); // red desert
  });

  it('makes do without the infrared picture, or without the water', () => {
    expect(over([107, 143, 133], null, OPEN_SEA)).toEqual([...BLUE, 255]);
    expect(over([92, 105, 70], null, INLAND)[2]).toBeLessThan(BLUE[2]);
    const pixels = Uint8ClampedArray.from([92, 105, 70, 255, 0, 0, 0, 255]);
    landsatGrade('night')(pixels, null, null);
    expect([pixels[3], pixels[7]]).toEqual([255, 0]);
  });

  it('finds the water of the other picture, and how far from the shore it is', () => {
    const size = 16;
    const land = [48, 56, 26, 255];
    const pixels = Uint8ClampedArray.from({ length: size * size * 4 }, (_, i) => (
      (Math.floor(i / 4) % size < 8 ? land : [10, 27, 61, 255])[i % 4]
    ));
    // Two columns of the bay are murky, and look like land.
    for (let y = 0; y < size; y++) for (const x of [8, 9]) pixels.set([27, 44, 20, 255], (y * size + x) * 4);
    const map = new Uint8ClampedArray(size * size * 4).map((_, i) => (Math.floor(i / 4) % size < 8 ? 0 : 255));
    const { water, mask } = splitSea(pixels, map, size, 'night');
    const at = (data: Uint8ClampedArray, x: number, y: number) => [...data.slice((y * size + x) * 4, (y * size + x) * 4 + 4)];
    expect(at(mask, 2, 10)).toEqual([0, 0, 0, 255]);
    expect(at(mask, 7, 10)).toEqual([0, 96, 0, 255]);
    expect(at(mask, 8, 10)[1]).toBeGreaterThan(128);
    expect(at(mask, 9, 10)).toEqual([255, 255, 0, 255]);
    expect(at(water, 2, 10)[3]).toBe(0);
    expect(at(water, 8, 10)[3]).toBe(0); // part land: the water beside it will do
    const [r, g, b, alpha] = at(water, 9, 10);
    expect(alpha).toBe(255);
    expect(b).toBeGreaterThan(Math.max(r, g) * 1.5);
    // Without the map, water is told by its colour.
    const one = (rgb: number[]) => splitSea(Uint8ClampedArray.from([...rgb, 255]), null, 1, 'night').mask[0];
    expect(one([10, 27, 61])).toBe(255);
    expect(one([40, 130, 140])).toBe(255);
    expect(one([48, 56, 26])).toBe(0);
  });

  it('colours murky water alike whatever the compression made of it, so that tiles meet without a seam', () => {
    const map = Uint8ClampedArray.from([255, 255, 255, 255]);
    const colour = (rgb: number[]) => [...splitSea(Uint8ClampedArray.from([...rgb, 255]), map, 1, 'night').water.slice(0, 3)];
    // San Francisco Bay on either side of the edge between two tiles.
    const [west, east] = [colour([27, 44, 36]), colour([27, 46, 18])];
    for (let c = 0; c < 3; c++) expect(Math.abs(west[c] - east[c])).toBeLessThan(3);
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
      const address = (kind: string) => (x: number, y: number, level: number) => `${kind}/${level}/${y}/${x}`;
      const tile = seaTiles(address('sea'), address('map'), 'night');
      const both = Promise.all([tile(3, 4, 8), tile(3, 4, 8)]);
      await vi.runAllTimersAsync();
      await expect(both).resolves.toEqual([null, null]);
      expect(fetched.mock.calls.map(([url]) => url).sort()).toEqual([...Array(3).fill('map/8/4/3'), ...Array(3).fill('sea/8/4/3')]);
      const again = tile(3, 4, 8);
      await vi.runAllTimersAsync();
      await expect(again).resolves.toBeNull();
      expect(fetched).toHaveBeenCalledTimes(12);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
