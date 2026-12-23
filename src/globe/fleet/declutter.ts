/** Axis-aligned label boxes kept so far, four numbers each: left, top, right, bottom. */
export interface PlacedBoxes {
  edges: Float32Array;
  count: number;
}

export function createBoxes(capacity: number): PlacedBoxes {
  return { edges: new Float32Array(capacity * 4), count: 0 };
}

/** Keeps a box when it touches none of those already kept. `force` keeps it regardless. */
export function placeBox(boxes: PlacedBoxes, left: number, top: number, width: number, height: number, force = false): boolean {
  const { edges } = boxes;
  if (boxes.count * 4 >= edges.length) return false;
  const right = left + width;
  const bottom = top + height;
  for (let i = 0; !force && i < boxes.count * 4; i += 4) {
    if (left < edges[i + 2] && right > edges[i] && top < edges[i + 3] && bottom > edges[i + 1]) return false;
  }
  edges.set([left, top, right, bottom], boxes.count * 4);
  boxes.count++;
  return true;
}
