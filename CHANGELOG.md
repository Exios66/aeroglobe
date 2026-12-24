# Changelog

Notable changes to AeroGlobe. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Unreleased

### Added

- **A full day of real traffic**: 24 hours of 22 December 2026 from adsb.lol replace half a minute from OpenSky. Any hour can be opened, and it plays from one into the next.
- Aircraft that cross an ocean out of range stay on the globe, fainter, on the way between their reports. Their path and altitude are dashed there. One that must have landed out of range leaves the globe in between.
- Neighbouring hour files share the reports on either side of their border, so flights, takeoffs, landings and parked aircraft carry on from one hour into the next.
- `npm run data:build -- --archive <folder>` builds a day from files already downloaded.
- Sharp ground up close: near the ground, the satellite style shows Landsat land at 30 m per pixel instead of 500 m, so rivers, fields and city blocks can be made out. It is from 1999 and is matched to the colors of the wider picture, and its water comes from that picture, which hides the seams between strips. Landsat's infrared picture and a NASA map of water tell the two apart.

### Changed

- **Accuracy is measured up to an hour ahead** on the raw traces of a full day, instead of 31 seconds ahead ([evaluation](docs/evaluation.md)). `npm run evaluate` now needs those traces.
- A projected turn fades over 10 seconds instead of 45, which the evaluation showed to be closer to what aircraft do.
- The data format is version 2: hour files are about a quarter smaller at the same accuracy, and the flight index is half the size. Data made by an earlier version must be built again.
- An hour file may be up to 3 MB compressed.
- `npm run build` keeps the recording in `public/data/` unless `DATA_SOURCE=snapshot` asks for a new one. It stops, instead of replacing it with the sample day, if that recording cannot be kept.
- The tour follows a flight that stays in range, and the header says how many aircraft were heard in the loaded hour.
- The introduction and the tour place aircraft along great circles, as the globe does, and not on straight lines between coordinates.
- City lights are dimmer over a continent, so the aircraft above them stand out.
- The license names Jack J. Burleson.

## 2.0.0 (December 2026)

The interface, the globe and the motion model are rebuilt. The data format is unchanged. The reasons are in [the design note](docs/design/globe-and-motion.md).

### Added

- **Measured accuracy**: `npm run evaluate` hides reports from the motion model, compares it with two baselines and prints the error. Results are in [the evaluation](docs/evaluation.md).
- **About panel**: who made it, what is recorded, projected and simulated, how it works, and the keyboard shortcuts. Open it from the rail, the tour or with `?`.
- Names for FedEx, UPS, Kalitta Air, Endeavor Air, Air Canada Rouge and 73 other airlines missing from the reference data.
- **Motion model**: aircraft move along smooth curves between observations and are projected up to an hour past the end of a recording, always marked as projected.
- **One traffic view**: the globe, filters, list, search and status line all describe the same aircraft at the time on the clock.
- **Keyboard control of the globe**, and focus that stays put when a panel, filter or entry goes away.
- **Layouts for small and low windows**, where one panel shows at a time and the followed aircraft stays in the part of the globe left free.
- **Real light**: day, night, twilight and city lights for the time on the clock, with an atmosphere, stars and glow.
- **Opening view and guided tour** built from the loaded data.
- **Orbit and chase cameras**, flight instruments, an altitude chart, and Mach, temperature and Sun height for the selected flight.
- **Display panel**: night and day themes, satellite, chart and street styles, map layers, units, clock, and drawing quality.
- **Share links** that reopen a view, day, time and flight. A link preview image, icons and a web manifest.
- **Simulated sample day** of more than 2,000 flights between real airports, labeled as simulated.
- World time zones with real boundaries, bundled with the app.

### Changed

- Aircraft close to landing carry on along their approach for up to 90 seconds instead of stopping in the air. The evaluation showed that stopping them caused most of the large errors.
- Aircraft appear sooner on slow connections: positions no longer wait for the flight index, and the star map loads last.
- The tour follows the fastest aircraft in daylight from a known airline.
- The opening view has fewer faint stars and quieter coastlines.
- The fleet is drawn with instanced WebGL commands instead of one Cesium entity per aircraft.
- Aircraft point where they are heading from every camera angle.
- Imagery, coastlines, time zones and fonts are bundled, so the globe needs no map server.
- A paused globe no longer redraws.
- The bundled Earth picture is the same NASA picture as the detail tiles, so snow no longer ends at a tile edge.
- Aircraft that fly several legs in a day show the leg flown at the time on the clock, and one that lands is shown as airborne until it does.
- Node.js 22.12 or newer is required, and the CI workflow includes `build:check`.
- The OpenSky user name and password settings are gone, because OpenSky no longer accepts them.

### Fixed

- Search explains why a route finds nothing, and "Did you mean" only suggests names that find something.
- The optional API no longer mixes sample flights into real search results, or draws routes from made-up coordinates.
- The closed Filters panel no longer recounts the traffic every second.
- The header no longer calls a recording live.
- Imagery and data credits are visible.
- Hovering a time zone shows its local time again.
- `npm run dev` works without an API.

## November 2026

### Added

- **Time-zone overlay**: simplified TopoJSON zones draped from the data catalog, boundary outlines, hover chip with local time, and route boundary-tick marks; the camera frames the route when crossings exist.
- **Personal logbook**: local-first IndexedDB entries, arc visualization, stats (flights/distance/hours/airports/countries/longest), JSON + CSV round-tripping, "Add to logbook" from any flight card.
- **Aircraft history panel**: every indexed flight of an airframe with seek-to-leg replay.
- **Route search**: explicit `AAA-BBB` / `AAA to BBB` / `AAA→BBB` queries against the loaded day's flights index; prefix search over callsign/registration/type/airline; index-only results seek into their departure hour.
- **Airport-local times** in the FlightCard.
- **Accessibility**: inert closed panels, ARIA combobox search, Esc-closable non-modal dialogs, focus management, `prefers-reduced-motion`; hour-chunk failure fallback with unavailable-hour marking and a Retry control on catalog errors; live `bbox` request validation (400).


## 1.0.0 (October 2026)

Initial release: 3D globe flight tracker (React, TypeScript, CesiumJS, Zustand), historical-first static data pipeline (`pipeline/`), Express dev proxy for OpenSky/AviationStack, snapshot/sample ingests, GitHub Pages deployment, CI (lint/typecheck/test/build) and Pages build verification.
