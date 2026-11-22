# Cartes gouv — minimal React map

A minimal React (Vite) web app showing an interactive Leaflet map centered on France,
using layers served by the official [cartes.gouv.fr](https://cartes.gouv.fr) instance
(IGN Géoplateforme WMTS, open data, no API key required).

Layers available:

- **Plan IGN** — `GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2` (default view)
- **Satellite** — `ORTHOIMAGERY.ORTHOPHOTOS` (aerial imagery)

Attribution is displayed automatically ("cartes.gouv.fr © IGN").

## Run

```bash
npm install
npm run dev
```

Then open http://localhost:5173.
