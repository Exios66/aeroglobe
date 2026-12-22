/**
 * Camera maths for the fleet, free of Cesium and WebGL so it can be tested. Positions are taken
 * relative to the camera in double precision, which leaves nothing to jitter once they are floats.
 */

/** A perspective camera over the globe, reduced to what projecting a point needs. */
export interface View {
  /** Camera position, Earth-fixed metres. */
  x: number;
  y: number;
  z: number;
  /** Column-major view rotation times projection: camera-relative metres to clip space. */
  matrix: Float64Array;
  /** Canvas size in CSS pixels. */
  width: number;
  height: number;
  /** Pixels covered by one metre at one metre's depth. */
  pixelsPerMetre: number;
  /** Camera position with the ellipsoid scaled to a unit sphere, for the horizon test. */
  scaledX: number;
  scaledY: number;
  scaledZ: number;
  /** Squared distance to the horizon in that scaled space; not positive when below the surface. */
  horizon: number;
}

const INVERSE_A = 1 / 6_378_137;
const INVERSE_B = 1 / 6_356_752.314245179;

export function createView(): View {
  return {
    x: 0, y: 0, z: 0, matrix: new Float64Array(16), width: 1, height: 1, pixelsPerMetre: 1,
    scaledX: 0, scaledY: 0, scaledZ: 0, horizon: 0,
  };
}

/**
 * Points the view at the current camera. Returns false when nothing changed, so an idle frame can
 * be skipped. `rotation` is a view matrix (its translation is ignored) and both are column-major.
 */
export function updateView(
  view: View,
  position: { x: number; y: number; z: number },
  rotation: ArrayLike<number>,
  projection: ArrayLike<number>,
  width: number,
  height: number,
): boolean {
  let changed = view.x !== position.x || view.y !== position.y || view.z !== position.z
    || view.width !== width || view.height !== height;
  const { matrix } = view;
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      let sum = column === 3 ? projection[12 + row] : 0;
      if (column < 3) for (let k = 0; k < 3; k++) sum += projection[k * 4 + row] * rotation[column * 4 + k];
      // The near and far planes shift between frames without moving anything on screen.
      if (row !== 2 && matrix[column * 4 + row] !== sum) changed = true;
      matrix[column * 4 + row] = sum;
    }
  }
  view.x = position.x;
  view.y = position.y;
  view.z = position.z;
  view.width = width;
  view.height = height;
  view.pixelsPerMetre = (projection[5] * height) / 2;
  view.scaledX = position.x * INVERSE_A;
  view.scaledY = position.y * INVERSE_A;
  view.scaledZ = position.z * INVERSE_B;
  view.horizon = view.scaledX ** 2 + view.scaledY ** 2 + view.scaledZ ** 2 - 1;
  return changed;
}

/** True when the Earth hides a point, given relative to the camera in metres. */
export function behindHorizon(view: View, dx: number, dy: number, dz: number): boolean {
  if (view.horizon <= 0) return false;
  const x = dx * INVERSE_A;
  const y = dy * INVERSE_A;
  const z = dz * INVERSE_B;
  // Past the plane through the horizon circle, and inside the cone from the camera around it.
  const inward = -(x * view.scaledX + y * view.scaledY + z * view.scaledZ);
  return inward > view.horizon && inward * inward > view.horizon * (x * x + y * y + z * z);
}

/**
 * True past the plane through the horizon circle. The scene hides whatever is drawn there at ground
 * level, so text whose lower edge crosses it would be cut.
 */
export function pastHorizonPlane(view: View, dx: number, dy: number, dz: number): boolean {
  return view.horizon > 0
    && -(dx * INVERSE_A * view.scaledX + dy * INVERSE_A * view.scaledY + dz * INVERSE_B * view.scaledZ) > view.horizon;
}

/** Clip-space depth (metres in front of the camera) of a camera-relative point. */
export function depthOf(view: View, dx: number, dy: number, dz: number): number {
  const m = view.matrix;
  return m[3] * dx + m[7] * dy + m[11] * dz + m[15];
}

/** Horizontal window coordinate in CSS pixels. `depth` comes from `depthOf` and must be positive. */
export function windowX(view: View, dx: number, dy: number, dz: number, depth: number): number {
  const m = view.matrix;
  return (0.5 + (m[0] * dx + m[4] * dy + m[8] * dz + m[12]) / (2 * depth)) * view.width;
}

/** Vertical window coordinate in CSS pixels, down from the top. */
export function windowY(view: View, dx: number, dy: number, dz: number, depth: number): number {
  const m = view.matrix;
  return (0.5 - (m[1] * dx + m[5] * dy + m[9] * dz + m[13]) / (2 * depth)) * view.height;
}
