# Cartes gouv — minimal React map

A minimal React (Vite) web app showing an interactive WebGL map centered on France,
built with [MapLibre GL JS](https://maplibre.org/) and using layers served by the
official [cartes.gouv.fr](https://cartes.gouv.fr) instance
(IGN Géoplateforme WMTS, open data, no API key required).

Layers available:

- **Plan IGN** — `GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2` (default view)
- **Satellite** — `ORTHOIMAGERY.ORTHOPHOTOS` (aerial imagery)

Attribution is displayed automatically ("cartes.gouv.fr © IGN").

The map opens with 3D terrain enabled. Elevation comes from AWS Terrain Tiles
(Terrarium-encoded raster DEM), rendered by MapLibre GL; pitch and navigation
controls let you inspect the terrain.

## Run

```bash
npm install
npm run dev
```

Then open http://localhost:5173.
