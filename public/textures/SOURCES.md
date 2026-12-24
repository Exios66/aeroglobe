# Bundled globe assets

| File | What it is | Origin | Licence |
|---|---|---|---|
| `earth-day.webp` | Blue Marble with shaded relief and bathymetry, 4096 × 2048 | NASA's [GIBS](https://nasa-gibs.github.io/gibs-api-docs/) map service, layer `BlueMarble_ShadedRelief_Bathymetry`, the same picture as the detail tiles; re-encoded to WebP | NASA imagery, public domain |
| `earth-night.webp` | Black Marble (city lights), 4096 × 2048 | NASA Earth Observatory, as redistributed by [three-globe](https://github.com/vasturiano/three-globe) 2.45.7; re-encoded to WebP | NASA imagery, public domain |
| `../geo/countries-50m.json` | Country polygons, 1:50m | Natural Earth, as packaged by [world-atlas](https://github.com/topojson/world-atlas) 2.0.2 | Public domain (Natural Earth); ISC (packaging) |
| `../geo/timezones.topo.json` | IANA time zones on land and in territorial waters, with nautical zones on the high seas | © OpenStreetMap contributors, by way of [timezone-boundary-builder](https://github.com/evansiroky/timezone-boundary-builder), as packaged by [geo-tz](https://github.com/evansiroky/node-geo-tz) 8.1.11 (2026-11-02, `timezones.geojson` product); joined, simplified and quantised by `npm run geo:tz` | Boundaries: ODbL 1.0; geo-tz packaging: MIT |

Up close, the satellite style also asks NASA's [GIBS](https://nasa-gibs.github.io/gibs-api-docs/) map service for tiles. None of these are bundled, and without them the bundled pictures stay.

| Layer | Used for |
|---|---|
| `BlueMarble_ShadedRelief_Bathymetry` | The same daylight picture at 500 m per pixel |
| `VIIRS_CityLights_2012` | City lights at 500 m per pixel |
| `Landsat_WELD_CorrectedReflectance_TrueColor_Global_Annual`, year 1999 | Land at 30 m per pixel. It is about 27 years old, so newer airports, harbors and islands are missing |
| `Landsat_WELD_CorrectedReflectance_Bands743_Global_Annual`, year 1999 | The same picture in infrared, to tell water from land. Not shown |
| `MODIS_Water_Mask` | Where there is water. Made at 250 m per pixel, used here at about 600 m. Not shown |

We acknowledge the use of imagery provided by services from NASA's Global Imagery Browse Services (GIBS), part of NASA's Earth Science Data and Information System (ESDIS). Landsat imagery courtesy of NASA Goddard Space Flight Center and the U.S. Geological Survey.

The time-zone map is a derived database under the ODbL: it may be reused under the same licence with the attribution above. Nautical zones are computed, not taken from the source. Xinjiang is shown on China's official time only, and a disputed area keeps the smaller claimant's clock.

Bundling these means the globe renders fully with no map server and no API key.
