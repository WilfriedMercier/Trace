# Cartes gouv — minimal React map

A minimal React (Vite) web app showing an interactive WebGL map centered on France,
built with [MapLibre GL JS](https://maplibre.org/) and using layers served by the
official [cartes.gouv.fr](https://cartes.gouv.fr) instance
(IGN Géoplateforme WMTS, open data, no API key required).

Layers available:

- **Plan IGN** — `GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2` (default view)
- **Plan IGN HD** — `IGNF_PLAN-IGN-HD` (public WMTS layer; no API key required)
- **Scan Régional** — `IGNF_CARTES_SCAN-REGIONAL` (topographic WMTS layer)
- **MNT BD ALTI (relief)** — `ELEVATION.SLOPES` (terrain relief from BD ALTI®)
- **Satellite** — `ORTHOIMAGERY.ORTHOPHOTOS` (aerial imagery)

Attribution is displayed automatically ("cartes.gouv.fr © IGN").
The layer button opens a scrollable picker with a live tile preview for each
map. SCAN 25 is not currently published in the public Géoplateforme WMTS
catalog; use Plan IGN HD as the detailed IGN alternative.

The map opens in 2D. Use the 2D/3D switch to enable terrain from AWS Terrain
Tiles (Terrarium-encoded raster DEM); the map tilts when 3D is enabled. In 3D
mode, the elevation control adjusts the terrain multiplier from 0.5× to 10×,
defaulting to 1×.

The place search uses the Géoplateforme geocoding API
(`https://data.geopf.fr/geocodage/search`), which is accessible without an API
key.

The right-side import panel accepts multiple GeoJSON and GPX files by file
picker or drag-and-drop. GeoJSON `LineString`/`MultiLineString` features,
`MultiPoint` geometries, ordered collections of `Point` features, and GPX
tracks/routes are supported when every point has valid longitude, latitude,
and elevation values. Feature collections with separate waypoint `Point`s and
route `LineString`s are supported; when elevations are stored in the
`data.elevationData` profile, those samples are paired with `profileLngLats` to
build the path. Invalid files display an error and are not added. Loaded paths
are drawn on the map, and each file has a control to fit the map to its entire
path. Duplicate filenames are ignored; the panel lists files without their
extensions. The list can be reordered by dragging, sorted alphabetically
(A → Z, Z → A, or unsorted), and filtered with an accent-insensitive fuzzy
search.

Centering a loaded track opens an elevation profile panel. Hovering the plot
shows distance, remaining distance, elevation, cumulative ascent/descent, and
the corresponding point on the map. The desktop tooltip stays opposite the
cursor, while touch or narrow-screen input shows a compact summary above the
graph. On touch, tapping outside the graph hides the summary.
Only the active track displays shaded start and finish flags; they remain
visible when the map is tilted into 3D.

The interface adapts to phone and tablet screens. MapLibre's touch gestures
support panning, pinch zooming, and rotation.

Rotate the map by holding **Shift** while scrolling on a trackpad. With a mouse,
hold **Ctrl** and drag with the left button (or use the right button and drag).
Regular scrolling continues to zoom the map.

## Run

```bash
npm install
npm run dev
```

Then open http://localhost:5173.
