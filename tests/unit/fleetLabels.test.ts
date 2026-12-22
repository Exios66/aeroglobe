import { describe, expect, it, vi } from 'vitest';
import { createFleetLabels } from '../../src/globe/fleet/labels';

describe('createFleetLabels', () => {
  it('asks for no more frames while it has no names to draw', () => {
    // Otherwise a paused globe would be redrawn for ever.
    const labels = createFleetLabels(vi.fn());
    expect(labels.settled).toBe(true);
    labels.clear();
    expect(labels.settled).toBe(true);
    labels.destroy();
  });
});
