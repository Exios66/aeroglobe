# Changelog

All notable changes to this project are documented here. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); the project does not yet guarantee semantic versioning — releases track the `gh-pages` deploy cadence.

## [Unreleased] — portfolio redesign 2026-12-22

The interface, the globe and the motion model are rebuilt. The data format is unchanged. The reasons are in `docs/design/globe-and-motion.md`.

### Added

- **Motion model**: aircraft move along smooth curves between observations and are projected up to an hour past the end of a recording, always marked as projected.
- **One traffic view**: the globe, filters, list, search and status line all describe the same aircraft at the time on the clock.
- **Keyboard control of the globe**, and focus that stays put when a panel, filter or entry goes away.
- **Layouts for small and low windows**, where one panel shows at a time and the followed aircraft stays in the part of the globe left free.
- **Real light**: day, night, twilight and city lights for the time on the clock, with an atmosphere, stars and glow.
- **Opening view and guided tour** built from the loaded data.
- **Orbit and chase cameras**, flight instruments, an altitude chart, and Mach, temperature and Sun height for the selected flight.
- **Display panel**: night and day themes, satellite, chart and street styles, map layers, units, clock, and drawing quality.
- **Share links** that reopen a view, day, time and flight. A link preview image, icons and a web manifest.
- **Simulated sample day** of more than 2,000 flights between real airports, labelled as simulated.
- World time zones with real boundaries, bundled with the app.

### Changed

- The fleet is drawn with instanced WebGL commands instead of one Cesium entity per aircraft.
- Aircraft point where they are heading from every camera angle.
- Imagery, coastlines, time zones and fonts are bundled, so the globe needs no map server.
- A paused globe no longer redraws.
- The bundled Earth picture is the same NASA picture as the detail tiles, so snow no longer ends at a tile edge.
- Aircraft that fly several legs in a day show the leg flown at the time on the clock, and one that lands is shown as airborne until it does.
- Node.js 22.12 or newer is required; CI also runs `build:check`.

### Fixed

- The header no longer calls a recording live.
- Imagery and data credits are visible.
- Hovering a time zone shows its local time again.
- `npm run dev` works without an API.

## Unreleased — feature hillclimb 2026-11-08

Two stacked PRs driven by the in-repo autoresearch loop (see `docs/archive/autoresearch/`).

### Added

- **Time-zone overlay** (#74 follow-up): simplified TopoJSON zones draped from the data catalog, boundary outlines, hover chip with local time, and route boundary-tick marks; the camera frames the route when crossings exist. (spec criterion 6)
- **Personal logbook** (spec §6.7): local-first IndexedDB entries, arc visualization, stats (flights/distance/hours/airports/countries/longest), JSON + CSV round-tripping, "Add to logbook" from any flight card.
- **Aircraft history panel**: every indexed flight of an airframe with seek-to-leg replay. (spec criterion 5)
- **Route search**: explicit `AAA-BBB` / `AAA to BBB` / `AAA→BBB` queries against the loaded day's flights index; prefix search over callsign/registration/type/airline; index-only results seek into their departure hour. (spec criterion 4)
- **Airport-local times** in the FlightCard. (spec criterion 3)
- **Accessibility**: inert closed panels, ARIA combobox search, Esc-closable non-modal dialogs, focus management, `prefers-reduced-motion`; hour-chunk failure fallback with unavailable-hour marking and a Retry control on catalog errors; live `bbox` request validation (400).
- **autoresearch infrastructure**: in-repo skill (Claude Code + OpenCode), cross-session installer (`docs/archive/autoresearch/install-autoresearch.sh`), hillclimb contract `docs/archive/autoresearch/HILLCLIMB.md`, and evidence screenshots in `docs/archive/autoresearch/evidence/`.

### Testing

- Expanded from 402 to 449 tests across 55 suites; the verification floor is `lint → tsc → test → fixtures build → build:check`, exercised by every kept iteration.

## [1.0.0] — 2026-10

Initial release: 3D globe flight tracker (React, TypeScript, CesiumJS, Zustand), historical-first static data pipeline (`pipeline/`), Express dev proxy for OpenSky/AviationStack, snapshot/sample ingests, GitHub Pages deployment, CI (lint/typecheck/test/build) and Pages build verification.

[Unreleased]: https://github.com/Exios66/aeroglobe/compare/main...HEAD
[1.0.0]: https://github.com/Exios66/aeroglobe/releases/tag/v1.0.0
