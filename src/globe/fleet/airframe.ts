/**
 * The airliner, built in code so it can be tuned and needs no download.
 *
 * Model space is x to the right wing, y to the nose, z up, in fuselage lengths: the nose is at
 * y = 0.5 and the tail cone ends at y = -0.5. Proportions follow a modern single-aisle twin.
 */

/** What each surface is made of; the fragment shader decides how it looks. */
export const Material = { BODY: 0, WING: 1, LIVERY: 2, INTAKE: 3, PORT_LIGHT: 4, STARBOARD_LIGHT: 5, TAIL_LIGHT: 6 } as const;
type MaterialId = (typeof Material)[keyof typeof Material];

type Point = [number, number, number];

export interface Airframe {
  /** x, y, z, material, then the normal's x, y, z. */
  vertices: Float32Array;
  indices: Uint16Array;
  triangles: number;
}

export const FLOATS_PER_VERTEX = 7;

/** Fuselage stations from nose to tail: y, half width, height of the centre line. */
const FUSELAGE: Point[] = [
  [0.5, 0.004, -0.012],
  [0.492, 0.017, -0.01],
  [0.47, 0.031, -0.006],
  [0.435, 0.043, -0.002],
  [0.38, 0.05, 0],
  [-0.16, 0.05, 0],
  [-0.29, 0.042, 0.007],
  [-0.41, 0.025, 0.021],
  [-0.485, 0.01, 0.033],
  [-0.5, 0.002, 0.036],
];

/** The same outline with only the stations that show when the aircraft is a few pixels long. */
const FUSELAGE_COARSE: Point[] = [FUSELAGE[0], FUSELAGE[3], FUSELAGE[5], FUSELAGE[9]];

/** A flying surface section: leading edge y, chord, and where it sits across and up. */
interface Section {
  x: number;
  z: number;
  lead: number;
  chord: number;
  thickness: number;
}

const WING: Section[] = [
  { x: 0.03, z: -0.026, lead: 0.15, chord: 0.215, thickness: 0.026 },
  { x: 0.17, z: -0.013, lead: 0.077, chord: 0.12, thickness: 0.015 },
  { x: 0.455, z: 0.016, lead: -0.075, chord: 0.046, thickness: 0.005 },
];
const WINGLET: Section = { x: 0.482, z: 0.068, lead: -0.112, chord: 0.02, thickness: 0.003 };
const TAILPLANE: Section[] = [
  { x: 0.012, z: 0.024, lead: -0.365, chord: 0.1, thickness: 0.011 },
  { x: 0.172, z: 0.038, lead: -0.45, chord: 0.036, thickness: 0.004 },
];
/** The fin's sections stack upward, so `x` here is height. */
const FIN: Section[] = [
  { x: 0.03, z: 0, lead: -0.285, chord: 0.165, thickness: 0.014 },
  { x: 0.185, z: 0, lead: -0.42, chord: 0.062, thickness: 0.005 },
];
/** Distance from the centre line to each engine, in fuselage lengths. */
export const ENGINE_SPAN = 0.158;
const ENGINE = { x: ENGINE_SPAN, z: -0.052, front: 0.165, length: 0.105, radius: 0.025 };

class Builder {
  private readonly vertices: number[] = [];
  private readonly indices: number[] = [];

  vertex(p: Point, normal: Point, material: MaterialId): number {
    const length = Math.hypot(...normal) || 1;
    this.vertices.push(...p, material, normal[0] / length, normal[1] / length, normal[2] / length);
    return this.vertices.length / FLOATS_PER_VERTEX - 1;
  }

  /** A flat triangle, wound counter-clockwise seen from outside. */
  triangle(a: Point, b: Point, c: Point, material: MaterialId): void {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const normal: Point = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    if (Math.hypot(...normal) < 1e-9) return;
    this.indices.push(this.vertex(a, normal, material), this.vertex(b, normal, material), this.vertex(c, normal, material));
  }

  /** A quad a-b-c-d; `flip` reverses the winding, for surfaces mirrored to the other side. */
  quad(a: Point, b: Point, c: Point, d: Point, material: MaterialId, flip = false): void {
    if (flip) {
      this.triangle(a, c, b, material);
      this.triangle(a, d, c, material);
    } else {
      this.triangle(a, b, c, material);
      this.triangle(a, c, d, material);
    }
  }

  /** Smooth-shaded rings around the y axis; stations run from front to back. */
  tube(stations: Point[], sides: number, x: number, material: MaterialId): void {
    const rings = stations.map(([y, radius, z], i) => {
      const before = stations[Math.max(0, i - 1)];
      const after = stations[Math.min(stations.length - 1, i + 1)];
      const slope = (after[1] - before[1]) / (before[0] - after[0] || 1);
      const ring: number[] = [];
      for (let side = 0; side < sides; side++) {
        const angle = (side / sides) * 2 * Math.PI;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        ring.push(this.vertex([x + radius * c, y, z + radius * s], [c, slope, s], material));
      }
      return ring;
    });
    for (let i = 0; i + 1 < rings.length; i++) {
      for (let side = 0; side < sides; side++) {
        const next = (side + 1) % sides;
        const [a, b, c, d] = [rings[i][side], rings[i][next], rings[i + 1][next], rings[i + 1][side]];
        this.indices.push(a, b, c, a, c, d);
      }
    }
  }

  /** Closes a tube with a disc facing forward (1) or back (-1). */
  disc(x: number, y: number, z: number, radius: number, sides: number, facing: 1 | -1, material: MaterialId): void {
    for (let side = 0; side < sides; side++) {
      const from = (side / sides) * 2 * Math.PI;
      const to = ((side + 1) / sides) * 2 * Math.PI;
      const a: Point = [x + radius * Math.cos(from), y, z + radius * Math.sin(from)];
      const b: Point = [x + radius * Math.cos(to), y, z + radius * Math.sin(to)];
      if (facing > 0) this.triangle([x, y, z], b, a, material);
      else this.triangle([x, y, z], a, b, material);
    }
  }

  /**
   * Skins a flying surface between two sections with a four-sided aerofoil: leading edge, crest,
   * trailing edge, keel. `place` maps span, chord and thickness to model space.
   */
  surface(root: Section, tip: Section, place: (section: Section, y: number, up: number) => Point, flip: boolean, material: MaterialId): void {
    const outline = (section: Section): Point[] => [
      place(section, section.lead, 0),
      place(section, section.lead - section.chord * 0.35, section.thickness / 2),
      place(section, section.lead - section.chord, 0),
      place(section, section.lead - section.chord * 0.35, -section.thickness / 2),
    ];
    const inner = outline(root);
    const outer = outline(tip);
    for (let edge = 0; edge < 4; edge++) {
      const next = (edge + 1) % 4;
      this.quad(inner[edge], outer[edge], outer[next], inner[next], material, !flip);
    }
    this.quad(outer[0], outer[1], outer[2], outer[3], material, flip);
  }

  /** The same surface as one thin plate, seen from both sides. */
  plate(root: Section, tip: Section, place: (section: Section, y: number, up: number) => Point, material: MaterialId): void {
    const a = place(root, root.lead, 0);
    const b = place(tip, tip.lead, 0);
    const c = place(tip, tip.lead - tip.chord, 0);
    const d = place(root, root.lead - root.chord, 0);
    this.quad(a, b, c, d, material);
    this.quad(a, b, c, d, material, true);
  }

  light(at: Point, size: number, material: MaterialId): void {
    const [x, y, z] = at;
    const tips: Point[] = [[x + size, y, z], [x, y + size, z], [x - size, y, z], [x, y - size, z]];
    for (let i = 0; i < 4; i++) {
      this.triangle(tips[i], tips[(i + 1) % 4], [x, y, z + size], material);
      this.triangle(tips[(i + 1) % 4], tips[i], [x, y, z - size], material);
    }
  }

  build(): Airframe {
    return {
      vertices: new Float32Array(this.vertices),
      indices: new Uint16Array(this.indices),
      triangles: this.indices.length / 3,
    };
  }
}

const across = (side: number) => (section: Section, y: number, up: number): Point => [side * section.x, y, section.z + up];
const upright = (section: Section, y: number, up: number): Point => [up, y, section.x];

/** Detailed airframe for aircraft drawn large enough to show their shape. */
export function buildAirframe(): Airframe {
  const builder = new Builder();
  builder.tube(FUSELAGE, 12, 0, Material.BODY);
  for (const side of [1, -1]) {
    const place = across(side);
    const flip = side < 0;
    builder.surface(WING[0], WING[1], place, flip, Material.WING);
    builder.surface(WING[1], WING[2], place, flip, Material.WING);
    builder.surface(WING[2], WINGLET, place, flip, Material.LIVERY);
    builder.surface(TAILPLANE[0], TAILPLANE[1], place, flip, Material.WING);

    const { x, z, front, length, radius } = ENGINE;
    const nacelle: Point[] = [
      [front, radius * 0.86, z],
      [front - length * 0.12, radius, z],
      [front - length * 0.55, radius * 0.94, z],
      [front - length, radius * 0.55, z],
    ];
    builder.tube(nacelle, 8, side * x, Material.LIVERY);
    builder.disc(side * x, front, z, radius * 0.86, 8, 1, Material.INTAKE);
    builder.disc(side * x, front - length, z, radius * 0.55, 8, -1, Material.INTAKE);
    builder.light([side * (WING[2].x + 0.012), WING[2].lead - 0.012, WING[2].z + 0.004], 0.0065, side > 0 ? Material.STARBOARD_LIGHT : Material.PORT_LIGHT);
  }
  builder.surface(FIN[0], FIN[1], upright, true, Material.LIVERY);
  builder.light([0, -0.502, 0.036], 0.0065, Material.TAIL_LIGHT);
  return builder.build();
}

/** The same silhouette in a few dozen triangles, for the thousands that are only pixels long. */
export function buildDistantAirframe(): Airframe {
  const builder = new Builder();
  builder.tube(FUSELAGE_COARSE, 4, 0, Material.BODY);
  for (const side of [1, -1]) {
    const place = across(side);
    builder.plate(WING[0], WING[2], place, Material.WING);
    builder.plate(TAILPLANE[0], TAILPLANE[1], place, Material.WING);
  }
  builder.plate(FIN[0], FIN[1], upright, Material.LIVERY);
  return builder.build();
}
