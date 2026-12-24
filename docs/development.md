# Development

You need Node.js 22.12 or newer and a browser with WebGL 2.

```bash
npm install
npm run data:simulate    # writes the simulated day to public/data/
npm run dev              # http://localhost:5173
```

No key or account is needed. Optional settings are described in [`.env.example`](../.env.example).

## Checks

```bash
npm run lint
npm test
npm run test:coverage
DATA_SOURCE=sample npm run build
npm run build:check
```

`build:check` confirms that every file the page names exists, that the data has aircraft that move, and that the fonts, imagery and link preview are in place. The same steps are set out in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml).

`npm run evaluate` measures the motion model against a full day of raw traces, which it needs on disk. The method, results and command are in the [evaluation](evaluation.md).

## What a build contains

`npm run build` fills `public/data/` first. `DATA_SOURCE` decides with what:

| `DATA_SOURCE` | Contents |
| --- | --- |
| `recorded` (default) | The recording already in `public/data/` and the simulated day. If there is no recording, a new one from OpenSky |
| `snapshot` | A new OpenSky recording of about a minute, and the simulated day. If OpenSky cannot be reached, the previous recording stays |
| `sample` | The recording already in `public/data/`, if any, and the simulated day. Never asks OpenSky |
| `fixtures` (default in CI) | The simulated day alone, always the same. **It removes any recording from `public/data/`** |

In Windows PowerShell, set the variable first: `$env:DATA_SOURCE='sample'; npm run build`.

## Current traffic

`npm run dev:all` also starts the Express API in `server/` and shows current OpenSky traffic instead of the prepared data. If OpenSky does not answer, the API returns made-up aircraft, and the app labels them as such. The public site does not use this API.

## Deploy

The public site is the `gh-pages` branch, served from its root.

```bash
DATA_SOURCE=sample VITE_BASE=/aeroglobe/ npm run build
VITE_BASE=/aeroglobe/ npm run build:check
# Commit the contents of dist/ to gh-pages.
```

Git does not track the recording in `public/data/`. On a new clone, or after a `fixtures` build, first copy `data/` from the `gh-pages` branch to `public/data/`. Before publishing, check that `build:check` says the page opens on a day marked `(adsblol)`, not `(simulated)`. To record another day, see the [pipeline guide](../pipeline/README.md#a-full-historical-day).
