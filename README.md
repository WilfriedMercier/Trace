# Cartes gouv — minimal React map

A minimal React (Vite) web app showing an interactive WebGL map centered on France,
built with [MapLibre GL JS](https://maplibre.org/) and using layers served by the
official [cartes.gouv.fr](https://cartes.gouv.fr) instance
(IGN Géoplateforme WMTS, open data, no API key required).

Layers available:

- **Plan IGN** — `GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2` (default view)
- **Satellite** — `ORTHOIMAGERY.ORTHOPHOTOS` (aerial imagery)

Attribution is displayed automatically ("cartes.gouv.fr © IGN").

Since rendering is MapLibre GL (WebGL), 3D terrain can be added later by plugging
an IGN elevation raster source (RGE ALTI, same WMTS endpoint) and calling
`map.setTerrain(...)` — no library change needed.

## Run

```bash
npm install
npm run dev
```

Then open http://localhost:5173.
