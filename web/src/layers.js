const WMTS_ENDPOINT =
  'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0'

const IGN_ATTRIBUTION = '<a href="https://cartes.gouv.fr">cartes.gouv.fr</a> © IGN'
const OSM_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · ODbL'
const GR_PREVIEW =
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 64 64%22%3E%3Crect width=%2264%22 height=%2264%22 fill=%22%23edf2e8%22/%3E%3Cpath d=%22M-4 51C14 41 12 18 32 25S45 47 68 9%22 fill=%22none%22 stroke=%22%23fff%22 stroke-width=%227%22/%3E%3Cpath d=%22M-4 51C14 41 12 18 32 25S45 47 68 9%22 fill=%22none%22 stroke=%22%23c92a2a%22 stroke-width=%224%22/%3E%3C/svg%3E'

const STATION_PREVIEW =
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 64 64%22%3E%3Crect width=%2264%22 height=%2264%22 fill=%22%23e8eef7%22/%3E%3Crect x=%2218%22 y=%2210%22 width=%2228%22 height=%2236%22 rx=%227%22 fill=%22%231c4f9c%22/%3E%3Crect x=%2223%22 y=%2216%22 width=%2218%22 height=%2212%22 rx=%222%22 fill=%22%23fff%22/%3E%3Ccircle cx=%2225%22 cy=%2237%22 r=%223%22 fill=%22%23fff%22/%3E%3Ccircle cx=%2239%22 cy=%2237%22 r=%223%22 fill=%22%23fff%22/%3E%3Cpath d=%22M24 46l-6 8M40 46l6 8M14 54h36%22 stroke=%22%231c4f9c%22 stroke-width=%223%22 stroke-linecap=%22round%22/%3E%3C/svg%3E'
const WATER_PREVIEW =
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 64 64%22%3E%3Crect width=%2264%22 height=%2264%22 fill=%22%23e6f3fb%22/%3E%3Cpath d=%22M32 9C24 21 17 29 17 38a15 15 0 0 0 30 0C47 29 40 21 32 9z%22 fill=%22%232b8fd1%22/%3E%3Cpath d=%22M25 39a7 7 0 0 0 6 7%22 fill=%22none%22 stroke=%22%23fff%22 stroke-width=%223%22 stroke-linecap=%22round%22/%3E%3C/svg%3E'

function getTileUrl(layer, format, style = 'normal', matrixSet = 'PM') {
  return (
    `${WMTS_ENDPOINT}&STYLE=${style}&TILEMATRIXSET=${matrixSet}` +
    `&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&LAYER=${layer}&FORMAT=${format}`
  )
}

const GARES_WMS =
  'https://data.geopf.fr/wms-v/ows?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=UTILITYANDGOVERNMENTALSERVICES.IGN.POI.GARES&STYLES=&CRS=EPSG:3857&FORMAT=image/png&TRANSPARENT=true'

export const baseLayers = {
  plan: {
    name: 'Plan IGN',
    preview: '/previews/plan.png',
    source: {
      type: 'raster',
      tiles: [
        getTileUrl('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'image/png'),
      ],
      tileSize: 256,
      maxzoom: 19,
      attribution: IGN_ATTRIBUTION,
    },
  },
  satellite: {
    name: 'Satellite',
    preview: '/previews/satellite.jpg',
    source: {
      type: 'raster',
      tiles: [getTileUrl('ORTHOIMAGERY.ORTHOPHOTOS', 'image/jpeg')],
      tileSize: 256,
      maxzoom: 19,
      attribution: IGN_ATTRIBUTION,
    },
  },
  planHd: {
    name: 'Plan IGN HD',
    preview: '/previews/planHd.jpg',
    source: {
      type: 'raster',
      tiles: [
        getTileUrl(
          'IGNF_PLAN-IGN-HD',
          'image/jpeg',
          'PLAN-IGN-HD',
          'PM_6_18',
        ),
      ],
      tileSize: 256,
      minzoom: 6,
      maxzoom: 18,
      attribution: IGN_ATTRIBUTION,
    },
  },
  scanRegional: {
    name: 'Scan Régional',
    preview: '/previews/scanRegional.jpg',
    source: {
      type: 'raster',
      tiles: [
        getTileUrl(
          'IGNF_CARTES_SCAN-REGIONAL',
          'image/jpeg',
          'SCANREG',
          'PM_0_12',
        ),
      ],
      tileSize: 256,
      minzoom: 0,
      maxzoom: 12,
      attribution: IGN_ATTRIBUTION,
    },
  },
  mntBdAlti: {
    name: 'MNT BD ALTI (relief)',
    preview: '/previews/mntBdAlti.jpg',
    source: {
      type: 'raster',
      tiles: [
        getTileUrl('ELEVATION.SLOPES', 'image/jpeg', 'normal', 'PM_6_14'),
      ],
      tileSize: 256,
      minzoom: 6,
      maxzoom: 14,
      attribution: IGN_ATTRIBUTION,
    },
  },
}

export const overlayLayers = {
  grRoutes: {
    name: 'GR (OpenStreetMap)',
    preview: GR_PREVIEW,
    source: {
      type: 'geojson',
      data: '/data/gr-osm-france.geojson',
      attribution: OSM_ATTRIBUTION,
      tolerance: 1,
    },
    layer: {
      type: 'line',
      paint: {
        'line-color': '#c92a2a',
        'line-width': [
          'interpolate',
          ['linear'],
          ['zoom'],
          5,
          1.5,
          10,
          2.5,
          14,
          4,
        ],
        'line-opacity': 0.9,
      },
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      minzoom: 5,
    },
    labelLayer: {
      type: 'symbol',
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 420,
        'text-field': ['coalesce', ['get', 'ref'], ['get', 'name'], 'GR'],
        'text-font': ['Noto Sans Regular'],
        'text-size': 12,
        'text-offset': [0, 1.1],
        'text-allow-overlap': false,
      },
      paint: {
        'text-color': '#7a1010',
        'text-halo-color': '#ffffff',
        'text-halo-width': 2,
      },
      minzoom: 9,
    },
  },
  roads: {
    name: 'Routes',
    preview: '/previews/roads.png',
    source: {
      type: 'raster',
      tiles: [
        getTileUrl(
          'TRANSPORTNETWORKS.ROADS',
          'image/png',
          'normal',
          'PM_6_18',
        ),
      ],
      tileSize: 256,
      minzoom: 6,
      maxzoom: 18,
      attribution: IGN_ATTRIBUTION,
    },
  },
  waterBcae: {
    name: 'Hydrologie',
    preview: WATER_PREVIEW,
    source: {
      type: 'raster',
      tiles: [
        getTileUrl(
          'HYDROGRAPHY.BCAE.LATEST',
          'image/png',
          'normal',
          'PM_6_17',
        ),
      ],
      tileSize: 256,
      minzoom: 6,
      maxzoom: 17,
      attribution: IGN_ATTRIBUTION,
    },
  },
  stations: {
    name: 'Gares',
    preview: STATION_PREVIEW,
    source: {
      type: 'raster',
      tiles: [`${GARES_WMS}&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256`],
      tileSize: 256,
      minzoom: 5,
      maxzoom: 18,
      attribution: IGN_ATTRIBUTION,
    },
  },
}

export const terrainSource = {
  type: 'raster-dem',
  tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
  tileSize: 256,
  maxzoom: 14,
  encoding: 'terrarium',
  attribution: 'AWS Terrain Tiles',
}

export const TERRAIN_SOURCE_ID = 'terrain'
