import { HIDDEN, type FleetState } from '../../sim/fleet';

/** Edge of a counting cell in metres: regional, so one busy airport does not shrink a whole coast. */
const CELL_M = 250_000;
/** Reaches past the highest aircraft on every axis, with a spare cell for the interpolation. */
const HALF_EXTENT_M = 6_500_000;
const SIDE = Math.ceil((HALF_EXTENT_M * 2) / CELL_M) + 2;
/** Weight a unit of evenly spread traffic keeps after being spread to and gathered from corners. */
const KERNEL_WEIGHT = 0.7;
const LONELY_M = 1_000_000;

/**
 * Typical distance from each aircraft to its neighbours, in metres. The drawing uses it to shrink
 * crowded traffic until it separates on screen.
 *
 * Aircraft are counted on a coarse three-dimensional grid, spread over the eight nearest corners,
 * which treats every latitude alike and changes smoothly as they move.
 */
export function createDensity() {
  const counts = new Float32Array(SIDE ** 3);
  const corner = new Int32Array(8);
  const weight = new Float64Array(8);

  const spread = (x: number, y: number, z: number) => {
    const gx = (x + HALF_EXTENT_M) / CELL_M;
    const gy = (y + HALF_EXTENT_M) / CELL_M;
    const gz = (z + HALF_EXTENT_M) / CELL_M;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const iz = Math.floor(gz);
    for (let k = 0; k < 8; k++) {
      const ox = k & 1;
      const oy = (k >> 1) & 1;
      const oz = k >> 2;
      corner[k] = ((iz + oz) * SIDE + iy + oy) * SIDE + ix + ox;
      weight[k] = Math.abs(1 - ox - (gx - ix)) * Math.abs(1 - oy - (gy - iy)) * Math.abs(1 - oz - (gz - iz));
    }
  };

  return {
    /** Fills `spacing`, one entry per slot, from the aircraft that are drawn. */
    measure(state: FleetState, mask: Uint8Array | null, spacing: Float32Array): void {
      const { position, source } = state;
      counts.fill(0);
      for (let slot = 0; slot < source.length; slot++) {
        if (source[slot] === HIDDEN || (mask && !mask[slot])) continue;
        spread(position[slot * 3], position[slot * 3 + 1], position[slot * 3 + 2]);
        for (let k = 0; k < 8; k++) counts[corner[k]] += weight[k];
      }
      for (let slot = 0; slot < source.length; slot++) {
        spacing[slot] = LONELY_M;
        if (source[slot] === HIDDEN) continue;
        spread(position[slot * 3], position[slot * 3 + 1], position[slot * 3 + 2]);
        let near = 0;
        for (let k = 0; k < 8; k++) near += counts[corner[k]] * weight[k];
        if (near > 0) spacing[slot] = Math.min(LONELY_M, CELL_M * Math.sqrt(KERNEL_WEIGHT / near));
      }
    },
  };
}
