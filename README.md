<div align="center">

# AeroGlobe

**Recorded air traffic on a 3D Earth, lit by the Sun as it was at that minute.**

Pick an aircraft and fly behind it, or let a motion model carry the whole sky forward an hour.

[![Live demo](https://img.shields.io/badge/Live_demo-open-0A66C2?style=flat-square)](https://exios66.github.io/aeroglobe/)
[![Case study](https://img.shields.io/badge/Case_study-read-0A66C2?style=flat-square)](https://exios66.github.io/resume/projects/aeroglobe.html)
[![License: MIT](https://img.shields.io/badge/License-MIT-555555?style=flat-square)](LICENSE)

[![Thousands of aircraft over North America in daylight, colored by altitude, with night over the Pacific](docs/screenshots/globe.jpg)](https://exios66.github.io/aeroglobe/)

</div>

## At a glance

| | |
| --- | --- |
| **Data** | A full day of real traffic: 54,860 aircraft recorded in flight by adsb.lol on 22 December 2026 |
| **Accuracy** | When the recording is cut off, half of the aircraft are within 143 m of their real position a minute after their last report and within 1.5 km after 5 minutes. After an hour it is 105 km. That matches flying straight on ([how it was measured](docs/evaluation.md)) |
| **Hosting** | Static files only: no server, database or API key |
| **Tests** | 1,132 automated tests in 91 files, all passing on 24 December 2026 |
| **Built with** | TypeScript, React, CesiumJS, WebGL, Node.js, Vitest |

This is a recording, not a live feed. Projected and simulated traffic is always labeled as such.

## What it does

- **Shows the whole sky at once.** Each aircraft is a point of light from afar and a lit airframe up close, colored by altitude.
- **Lights the Earth correctly.** Day, night, twilight and city lights follow the Sun's position at the time on the clock.
- **Follows any flight** from orbit or from behind, with its instruments and altitude profile.
- **Finds things.** Search by airline, callsign, airport or route, filter the traffic, or take the guided tour.
- **Adapts.** Phone and desktop layouts, day and night themes, keyboard control, and links that reopen the same view.

| | |
| --- | --- |
| ![A flight from London to New York seen from behind off New England, with its instruments beside it](docs/screenshots/chase.jpg) | ![Northern Europe at night, with city lights and aircraft](docs/screenshots/europe.jpg) |

## How it works

```mermaid
flowchart LR
  A["Position reports<br/>(adsb.lol, OpenSky, simulated)"] --> B["Data pipeline<br/>clean, simplify, segment"]
  B --> C[("Static JSON")]
  C --> D["Motion model<br/>every aircraft, any instant"]
  D --> E["Instanced WebGL<br/>inside CesiumJS"]
```

Three places to start reading:

- [`src/sim/fleet.ts`](src/sim/fleet.ts) is the motion model. It works out where every aircraft is at any instant, following smooth curves between reports and dead reckoning after the last one.
- [`scripts/evaluation.ts`](scripts/evaluation.ts) measures that model. It cuts a real day short, compares the projection with what happened next, and scores two simple baselines beside it.
- [`pipeline/build.ts`](pipeline/build.ts) turns a day of raw reports into hourly files, and replaces the old ones only when every file is written.

## Find your way around

| Folder | Contents |
| --- | --- |
| [`src/`](src) | The app: motion model (`sim`), 3D scene (`globe`), interface (`components`), search and state |
| [`pipeline/`](pipeline) | Raw position reports to static files ([guide](pipeline/README.md)) |
| [`scripts/`](scripts) | Build preparation, checks and the accuracy evaluation |
| [`tests/`](tests) | Tests, grouped by the part they cover |
| [`shared/`](shared), [`server/`](server) | Data formats used by both halves, and an optional development API |
| [`docs/`](docs) | [Architecture and decisions](docs/architecture.md), [evaluation](docs/evaluation.md), [development and deployment](docs/development.md) |

## Run it

You need Node.js 22.12 or newer. No key or account is needed.

```bash
npm install
npm run data:simulate    # a simulated day of traffic, made on your machine
npm run dev              # http://localhost:5173
```

## Limits

- Projection is good for a few minutes. Up to an hour ahead it shows roughly where traffic is heading, not where an aircraft is.
- Coverage depends on volunteers' receivers. It is best over North America and Europe. Over oceans, aircraft are drawn between the last report before the crossing and the first one after it, and are fainter there.
- It has been checked in Chromium, not yet in Safari, Firefox or on a real phone.

## Data and license

The code is under the [MIT License](LICENSE). The data keeps its own terms: flight data is © [adsb.lol](https://adsb.lol) contributors under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/), and so are the files made from it. Airport and airline names come from [OurAirports](https://ourairports.com) (public domain) and [OpenFlights](https://openflights.org) (ODbL) ([details](pipeline/inputs/SOURCES.md)), imagery from NASA Earth Observatory and Natural Earth ([details](public/textures/SOURCES.md)), and time zones and street tiles from © OpenStreetMap contributors (ODbL). Typefaces are B612 and Archivo (OFL). Not for navigation.

Built by [Jack J. Burleson](https://exios66.github.io/resume/). See the [case study](https://exios66.github.io/resume/projects/aeroglobe.html) for the story behind it, or the [changelog](CHANGELOG.md) for its history.
