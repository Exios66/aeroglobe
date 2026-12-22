import { describe, expect, it } from 'vitest';
import { interfaceInsets } from '../../src/globe/cameraDirector';
import { globePage } from '../helpers/globePage';

const PHONE = { width: 390, height: 684 };
const SIDEWAYS = { width: 667, height: 235 };
const DESKTOP = { left: 72, width: 1368, height: 812 };

function withIntro(area: { left?: number; width: number; height: number }, headline: { top: number; left: number; width: number }) {
  const page = globePage(area, 80);
  const intro = page.add('intro', { left: area.left, top: headline.top - 40, width: area.width, height: area.height - headline.top + 40 });
  page.add('', { left: headline.left, top: 40, width: headline.width, height: 52 }, intro, 'h2');
  return page;
}

describe('what the interface covers of the globe', () => {
  it('is the title alone when nothing is open', () => {
    expect(interfaceInsets(globePage(DESKTOP, 64).canvas)).toEqual({ left: 0, top: 64, right: 0, bottom: 0 });
  });

  it('includes a drawer and the flight card at the sides', () => {
    const { shell, canvas, add } = globePage(DESKTOP, 64);
    add('', { left: 72, width: 352, height: 812 }).id = 'drawer-traffic';
    add('flight-card', { left: 1056, width: 384, height: 812 });
    shell.dataset.drawer = 'traffic';
    shell.dataset.card = 'true';
    expect(interfaceInsets(canvas)).toMatchObject({ left: 352, right: 384, bottom: 0 });
  });

  it('includes a sheet and the credits that stand on it', () => {
    const { shell, canvas, add } = globePage(PHONE, 40);
    add('flight-card', { top: 380, width: 390, height: 304 });
    add('dock-credits', { top: 342, width: 390, height: 38 });
    shell.dataset.card = 'true';
    expect(interfaceInsets(canvas)).toEqual({ left: 0, top: 40, right: 0, bottom: 342 });
  });

  it('leaves out a card that has given way to a drawer', () => {
    const { shell, canvas, add } = globePage({ left: 72, width: 952, height: 680 }, 100);
    add('', { left: 72, width: 352, height: 680 }).id = 'drawer-filters';
    add('flight-card', { width: 0, height: 0 });
    shell.dataset.drawer = 'filters';
    expect(interfaceInsets(canvas)).toMatchObject({ left: 352, right: 0 });
  });

  it('puts the globe above the tour’s caption on an upright phone, and beside it on one held sideways', () => {
    const upright = globePage(PHONE, 76);
    upright.add('tour-panel', { top: 423, width: 390, height: 261 });
    upright.add('dock-credits', { top: 383, width: 390, height: 40 });
    expect(interfaceInsets(upright.canvas)).toMatchObject({ left: 0, bottom: 301 });

    const sideways = globePage(SIDEWAYS, 76);
    sideways.add('tour-panel', { top: 20, width: 346, height: 215 });
    sideways.add('dock-credits', { left: 346, top: 195, width: 321, height: 40 });
    expect(interfaceInsets(sideways.canvas)).toMatchObject({ left: 346, bottom: 40 });
  });

  it('puts the globe where the opening title leaves the larger space', () => {
    expect(interfaceInsets(withIntro(PHONE, { left: 16, top: 380, width: 315 }).canvas)).toMatchObject({ left: 0, bottom: 304 });
    expect(interfaceInsets(withIntro({ left: 72, width: 696, height: 936 }, { left: 24, top: 620, width: 315 }).canvas))
      .toMatchObject({ left: 0, bottom: 316 });
    expect(interfaceInsets(withIntro(DESKTOP, { left: 24, top: 433, width: 520 }).canvas)).toMatchObject({ left: 440, bottom: 0 });
  });

  it('keeps clear of the camera buttons and the credits only where the globe would reach them', () => {
    const upright = globePage({ left: 72, width: 696, height: 936 }, 140);
    upright.add('view-controls', { left: 727, top: 775, width: 41, height: 161 });
    upright.add('dock-credits', { left: 72, top: 913, width: 696, height: 23 });
    expect(interfaceInsets(upright.canvas)).toMatchObject({ right: 41, bottom: 0 });

    const low = globePage({ left: 72, width: 772, height: 302 }, 82);
    low.add('view-controls', { left: 803, top: 141, width: 41, height: 161 });
    low.add('dock-credits', { left: 72, top: 279, width: 772, height: 23 });
    expect(interfaceInsets(low.canvas)).toMatchObject({ right: 0, bottom: 23 });
  });
});
