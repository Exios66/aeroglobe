import {
  ArcType, BoundingSphere, Cartesian3, Color, ComponentDatatype, Geometry, GeometryAttribute, GeometryAttributes, GeometryInstance,
  PolylineColorAppearance, PolylineGeometry, Primitive, PrimitiveType, VertexFormat, Appearance, BlendingState, CullFace,
  type Viewer,
} from 'cesium';
import type { Theme } from '../hooks/useTheme';

/** Fine drawing on the globe that is not traffic: ink over the night globe and over the day one. */
export const GLOBE_INK: Record<Theme, { line: string; text: string; halo: string; accent: string }> = {
  night: { line: '#ecf0ff', text: '#dfe5fb', halo: '#070b24', accent: '#ffc15e' },
  day: { line: '#24327e', text: '#1f2a5e', halo: '#ffffff', accent: '#243494' },
};

export type LineStyle = 'solid' | 'dashed' | 'faded';

/**
 * Cesium's polyline shader widened by a pixel for a soft edge, also passing on how far along and
 * across the line each fragment lies. The width is in pixels, so `v_across` ignores perspective.
 */
const lineVs = () => new PolylineColorAppearance().vertexShaderSource
  .replace('out vec4 v_color;', 'in vec2 st;\nout vec4 v_color;\nout float v_along;\nout float v_across;\nout float v_width;')
  .replace('abs(expandAndWidth.y) + 0.5;', 'abs(expandAndWidth.y) + 1.0;')
  .replace('v_color = color;', 'v_color = color;\n    v_along = st.s;\n    v_across = czm_writeNonPerspective(st.t, gl_Position.w);\n    v_width = width;');

/**
 * Dashes are anchored to the path, so they stay put while the camera moves. Their length doubles
 * or halves with distance to stay near the same size on screen.
 */
const PATTERN: Record<LineStyle, string> = {
  solid: '',
  dashed: `
  float perPixel = max(fwidth(v_along), 1e-7);
  float period = exp2(ceil(log2(perPixel * 9.0)));
  float phase = abs(fract(v_along / period) - 0.5) * period / perPixel;
  alpha *= 1.0 - smoothstep(-0.6, 0.6, phase - 0.29 * period / perPixel);`,
  faded: `
  alpha *= smoothstep(0.0, 0.16, v_along) * smoothstep(1.0, 0.84, v_along);`,
};

const lineFs = (style: LineStyle, casing: number, casingRgb: string) => `
in vec4 v_color;
in float v_along;
in float v_across;
in float v_width;
void main() {
  float fromEdge = (0.5 - abs(czm_readNonPerspective(v_across, gl_FragCoord.w) - 0.5)) * v_width;
  float alpha = v_color.a * smoothstep(0.0, 1.0, fromEdge);${PATTERN[style]}
  float core = ${casing > 0 ? `smoothstep(${casing.toFixed(1)}, ${(casing + 1).toFixed(1)}, fromEdge)` : '1.0'};
  vec4 shown = mix(vec4(${casingRgb}, alpha * 0.55), vec4(v_color.rgb, alpha), core);
  if (shown.a < 0.004) discard;
  out_FragColor = czm_gammaCorrect(shown);
}`;

export interface LineInput {
  positions: Cartesian3[];
  /** One colour for each position, or one for the whole line. */
  colors: Color[] | Color;
  width: number;
}

/**
 * Lines of constant width in pixels, drawn as one primitive that is complete when it is created.
 * `casing` adds that many pixels of `casingColor` on each side to hold the line off its background.
 */
export function createLines(lines: LineInput[], style: LineStyle, casing = 0, casingColor = GLOBE_INK.night.halo): Primitive | null {
  const geometryInstances = lines.filter((line) => line.positions.length > 1).map(({ positions, colors, width }) => new GeometryInstance({
    geometry: new PolylineGeometry({
      positions,
      colors: Array.isArray(colors) ? colors : positions.map(() => colors),
      colorsPerVertex: true,
      width: width + casing * 2,
      vertexFormat: VertexFormat.POSITION_AND_ST,
      arcType: ArcType.NONE,
    }),
  }));
  if (!geometryInstances.length) return null;
  const { red, green, blue } = Color.fromCssColorString(casingColor);
  const casingRgb = `vec3(${red.toFixed(4)}, ${green.toFixed(4)}, ${blue.toFixed(4)})`;
  return new Primitive({
    geometryInstances,
    appearance: new PolylineColorAppearance({
      translucent: true,
      vertexShaderSource: lineVs(),
      fragmentShaderSource: lineFs(style, casing, casingRgb),
    }),
    asynchronous: false,
    allowPicking: false,
    compressVertices: false,
  });
}

const WALL_VS = `
in vec3 position3DHigh;
in vec3 position3DLow;
in vec4 color;
in vec3 wall;
in float batchId;
out vec4 v_color;
out vec3 v_wall;
void main() {
  gl_Position = czm_modelViewProjectionRelativeToEye * czm_computePosition();
  v_color = color;
  v_wall = wall;
}`;

/**
 * `v_wall` is minutes along the path, height in steps of 10,000 ft, and height as a share of the
 * path's. The rulings fade before they crowd together.
 */
const WALL_FS = `
in vec4 v_color;
in vec3 v_wall;
float ruling(float value) {
  float perPixel = fwidth(value);
  float line = 1.0 - smoothstep(0.4, 1.3, abs(fract(value + 0.5) - 0.5) / max(perPixel, 1e-6));
  return line * (1.0 - smoothstep(0.03, 0.10, perPixel));
}
void main() {
  float height = clamp(v_wall.z, 0.0, 1.0);
  float body = 0.07 + 0.42 * pow(height, 1.7);
  float level = ruling(v_wall.y) * step(0.2, v_wall.y) * 0.3;
  float upright = ruling(v_wall.x / 5.0) * (0.05 + 0.2 * height);
  float alpha = (body + level + upright) * v_color.a;
  if (alpha < 0.004) discard;
  out_FragColor = czm_gammaCorrect(vec4(v_color.rgb, alpha));
}`;

export interface WallPoint {
  top: Cartesian3;
  ground: Cartesian3;
  color: Color;
  minutes: number;
  altitudeFt: number;
}

/** A translucent wall from a path down to the ground, ruled every 10,000 ft and every five minutes. */
export function createWall(points: WallPoint[], opacity: number): Primitive | null {
  if (points.length < 2) return null;
  const count = points.length;
  const positions = new Float64Array(count * 6);
  const colors = new Uint8Array(count * 8);
  const wall = new Float32Array(count * 6);
  points.forEach(({ top, ground, color, minutes, altitudeFt }, i) => {
    Cartesian3.pack(top, positions as unknown as number[], i * 6);
    Cartesian3.pack(ground, positions as unknown as number[], i * 6 + 3);
    const alpha = Math.min(1, opacity) * 255;
    const rgba = [color.red * 255, color.green * 255, color.blue * 255, alpha];
    colors.set(rgba, i * 8);
    colors.set(rgba, i * 8 + 4);
    wall.set([minutes, altitudeFt / 10_000, 1, minutes, 0, 0], i * 6);
  });
  const indices = new Uint32Array((count - 1) * 6);
  for (let i = 0; i < count - 1; i++) {
    const at = i * 2;
    indices.set([at, at + 1, at + 2, at + 2, at + 1, at + 3], i * 6);
  }
  // Cesium hands attributes it does not know straight to the shader; only its types leave them out.
  const attributes = Object.assign(new GeometryAttributes(), {
    position: new GeometryAttribute({ componentDatatype: ComponentDatatype.DOUBLE, componentsPerAttribute: 3, values: positions }),
    color: new GeometryAttribute({ componentDatatype: ComponentDatatype.UNSIGNED_BYTE, componentsPerAttribute: 4, normalize: true, values: colors }),
    wall: new GeometryAttribute({ componentDatatype: ComponentDatatype.FLOAT, componentsPerAttribute: 3, values: wall }),
  });
  return new Primitive({
    geometryInstances: new GeometryInstance({
      geometry: new Geometry({
        attributes,
        indices,
        primitiveType: PrimitiveType.TRIANGLES,
        boundingSphere: BoundingSphere.fromVertices(Array.from(positions)),
      }),
    }),
    appearance: new Appearance({
      translucent: true,
      closed: false,
      vertexShaderSource: WALL_VS,
      fragmentShaderSource: WALL_FS,
      renderState: { depthTest: { enabled: true }, depthMask: false, cull: { enabled: false, face: CullFace.BACK }, blending: BlendingState.ALPHA_BLEND },
    }),
    asynchronous: false,
    allowPicking: false,
    compressVertices: false,
  });
}

const claims = new WeakMap<Viewer, ReadonlySet<string>>();
const NONE: ReadonlySet<string> = new Set();

/** Names the airports, by IATA code, that the selection already marks, so no code is drawn twice. */
export function claimAirports(viewer: Viewer, codes: ReadonlySet<string>): void {
  claims.set(viewer, codes);
}

export const claimedAirports = (viewer: Viewer): ReadonlySet<string> => claims.get(viewer) ?? NONE;

/** An airport's ring with its field at the centre, drawn at twice its size. */
export function ringImage(color: string, halo: string, sizePx = 18): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = sizePx * 2;
  const context = canvas.getContext('2d');
  if (!context) return canvas;
  const centre = sizePx;
  for (const [style, extra] of [[halo, 3], [color, 0]] as const) {
    context.strokeStyle = context.fillStyle = style;
    context.globalAlpha = extra ? 0.45 : 1;
    context.lineWidth = 2.6 + extra;
    context.beginPath();
    context.arc(centre, centre, centre * 0.62, 0, Math.PI * 2);
    context.stroke();
    context.beginPath();
    context.arc(centre, centre, 3.4 + extra / 2, 0, Math.PI * 2);
    context.fill();
  }
  return canvas;
}

export interface TextStyle {
  /** CSS font at the size it appears on screen. */
  font: string;
  color: string;
  halo: string;
}

/**
 * Small text as an image at twice its size. Cesium's own labels blur strokes this thin into their
 * outline, which leaves codes unreadable over city lights.
 */
export function textImage(text: string, { font, color, halo }: TextStyle): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) return canvas;
  context.font = font;
  const width = Math.ceil(context.measureText(text).width) + 8;
  const height = Math.ceil(Number.parseFloat(/([\d.]+)px/.exec(font)?.[1] ?? '12') * 1.3) + 6;
  canvas.width = width * 2;
  canvas.height = height * 2;
  context.scale(2, 2);
  context.font = font;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineJoin = 'round';
  context.lineWidth = 3;
  context.strokeStyle = halo;
  context.shadowColor = halo;
  context.shadowBlur = 8;
  context.globalAlpha = 0.5;
  context.strokeText(text, width / 2, height / 2);
  context.shadowBlur = 0;
  context.globalAlpha = 1;
  context.fillStyle = color;
  context.fillText(text, width / 2, height / 2);
  return canvas;
}

/** Runs `then` once the faces have loaded, or at once where that cannot be known. Drawn text keeps the face it had. */
export function whenFontReady(fonts: string[], then: () => void): void {
  if (document.fonts) Promise.all(fonts.map((font) => document.fonts.load(font))).then(then, then);
  else then();
}
