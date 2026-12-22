# AeroGlobe: portfolio-grade redesign

- **Date:** 2026-12-22
- **Status:** In progress. The owner asked for the work directly and left the direction open, so the choices below are proposals already built, not sign-offs.
- **Builds on:** `2026-10-14-aeroglobe-historical-first-design.md`. The static data pipeline and file formats do not change.

## Why

AeroGlobe is to become a featured project on the owner's portfolio. The visitor is a recruiter or engineer with under a minute. They should see something alive within seconds, understand what is real, and find depth if they look.

What stood in the way, at `a011ff7`:

| Finding | Effect |
|---|---|
| The live snapshot has 12,476 aircraft and about 30 seconds of recording | Nothing visibly moves |
| Icon rotation was screen-relative | Aircraft pointed the wrong way unless the camera faced north |
| One Cesium entity, billboard and label per aircraft | Slow, and too many objects to animate |
| Zone hover read `position` on a move event that only has `endPosition` | The hover chip never appeared |
| The published time-zone file is a two-rectangle test fixture | The overlay showed the wrong thing |
| CSS hid all imagery credits | OpenStreetMap's attribution requirement was not met |
| The header said "Live" over a recording | The interface claimed something untrue |
| Panels, search and header overlapped at common sizes | Content was covered |
| `npm run dev` always polled an API | The documented frontend-only setup did not work |

## What the visitor gets

1. The Earth as it was lit at that instant, city lights included, with every aircraft moving.
2. One sentence saying what they are looking at, and a guided tour of five views computed from the data.
3. A flight they can follow from behind, with altitude, Mach and daylight worked out from physics.

## Principles

- **Recorded and projected are never confused.** The snapshot is short, so aircraft are carried forward by dead reckoning. Projected motion is labelled in words, dashed where drawn, and fades as uncertainty grows. It can be turned off. Nothing is called live unless it is.
- **One source of colour.** Altitude is coloured like the sky at dusk: amber at the horizon, through coral and orchid, to pale ice at cruise. Aircraft, trails, the altitude chart and the legend all use this scale. Everything else is ink on indigo. A dark-to-light alternative reads without hue.
- **Structure sits flush.** The rail, drawer, flight card and time dock are attached to the window edges and share hairlines. Nothing floats over anything else.
- **The globe needs no server.** Imagery, coastlines and fonts are bundled. Network imagery only sharpens the view.

## Type and colour

- **B612**, the typeface Airbus commissioned for cockpit displays, for all text.
- **Archivo**, widened, for flight numbers, headings and the opening title.
- Tokens are in `src/index.css`; the altitude scale is in `src/theme/altitude.ts`. Night and day are both complete themes.

## Layout

```
┌──────┬──────────────┬─────────────────────────────┬────────────┐
│ mark │ drawer       │  AeroGlobe   [ search  / ]  │ flight     │
│      │ traffic      │                             │ card       │
│ rail │ filters      │           globe             │ (when one  │
│      │ display      │                             │ is chosen) │
│      │ logbook      │                             │            │
├──────┴──────────────┴─────────────────────────────┴────────────┤
│ ▶  18:58 UTC   ▁▂▃ recorded ───┊┄┄ projected ┄┄   60×   legend  │
└────────────────────────────────────────────────────────────────┘
```

On phones the rail becomes a bottom tab bar, and drawers and the flight card become sheets above it.

## Motion model (`src/sim/`)

- Cubic Hermite curves through recorded points. Speed and heading are the reported values, interpolated, because whole-second timestamps make the curve's own speed unreliable over short gaps.
- Bank from the curve's lateral acceleration: tan(bank) = v·ω / g, capped at 30°, meeting the reported turn at the last observation so that nothing jumps as the projection begins.
- Past the last observation: a great circle, with turn rate decaying over 45 s and climb rate over 240 s, a 13,100 m ceiling, and descents that end at 450 m. The horizon is one hour. Aircraft already on an approach, or silent for more than 90 s, are not projected.
- Simulated hours share a sample at the exact hour, so one file takes over from another without a jump.
- International Standard Atmosphere for Mach, Astronomical Almanac formulae for the Sun, horizon dip for sunset at altitude.

## Modules

`useGlobe` connects stores to scene modules and holds the frame loop. Each module owns its own drawing and has a small interface at the top of its file: `environment`, `quality`, `fleetLayer`, `selectionLayer`, `cameraDirector`, `airportLayer`, `tzLayer`, `logbookArcs`. The interface reaches the globe only through `globeApi`.

## Done when

- Lint, typecheck, tests, the offline build and `build:check` pass.
- The app has been looked at, in both themes, at phone, laptop and desktop sizes, on the real snapshot.
- Keyboard use, reduced motion and missing WebGL have been tried.
- README and CHANGELOG describe what shipped.

## Not in this change

Merging, deploying to `gh-pages`, publishing a historical day, and the live API on the public site. The first two wait for the owner.
