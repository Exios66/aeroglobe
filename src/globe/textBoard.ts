import type { Billboard, Viewer } from 'cesium';
import { createBoxes, type PlacedBoxes } from './fleet/declutter';

/** Text centred above a fixed place on the globe or on a path. */
export interface PinnedText {
  /** The fleet's names decide whether it shows. */
  billboard: Billboard;
  /** Size of the lettering in CSS pixels, and the gap below it. */
  width: number;
  height: number;
  gap: number;
  /** Not drawn from farther away than this. */
  reachM: number;
}

/**
 * What is written on the globe, so that no text covers another. The selection pins its route codes
 * and time marks here. The fleet then gives room to the selected and hovered names, the pinned
 * text and the names nearby, in that order, and airport codes take what is left.
 */
export interface TextBoard {
  pinned: readonly PinnedText[];
  boxes: PlacedBoxes;
  /** How many of the boxes hold the fleet's choice. Those of airport codes follow. */
  taken: number;
  /** Rises when the fleet's choice changes. */
  version: number;
}

/** Room for every name, ring, pinned text and airport code the layers may place at once. */
const MAX_BOXES = 160;

export function createTextBoard(): TextBoard {
  return { pinned: [], boxes: createBoxes(MAX_BOXES), taken: 0, version: 0 };
}

const boards = new WeakMap<Viewer, TextBoard>();

/** The one board of a globe. */
export function textBoardOf(viewer: Viewer): TextBoard {
  let board = boards.get(viewer);
  if (!board) boards.set(viewer, board = createTextBoard());
  return board;
}
