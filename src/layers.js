const WMTS_ENDPOINT =
  'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0'

const IGN_ATTRIBUTION = '<a href="https://cartes.gouv.fr">cartes.gouv.fr</a> © IGN'
const OSM_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · ODbL'
const GR_PREVIEW =
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 64 64%22%3E%3Crect width=%2264%22 height=%2264%22 fill=%22%23edf2e8%22/%3E%3Cpath d=%22M-4 51C14 41 12 18 32 25S45 47 68 9%22 fill=%22none%22 stroke=%22%23fff%22 stroke-width=%227%22/%3E%3Cpath d=%22M-4 51C14 41 12 18 32 25S45 47 68 9%22 fill=%22none%22 stroke=%22%23c92a2a%22 stroke-width=%224%22/%3E%3C/svg%3E'

function getTileUrl(layer, format, style = 'normal', matrixSet = 'PM') {
  return (
    `${WMTS_ENDPOINT}&STYLE=${style}&TILEMATRIXSET=${matrixSet}` +
    `&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&LAYER=${layer}&FORMAT=${format}`
  )
}

const GARES_WMS =
  'https://data.geopf.fr/wms-v/ows?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=UTILITYANDGOVERNMENTALSERVICES.IGN.POI.GARES&STYLES=&CRS=EPSG:3857&FORMAT=image/png&TRANSPARENT=true'

function getPreviewUrl(layer, format, style = 'normal', matrixSet = 'PM') {
  return (
    `${WMTS_ENDPOINT}&STYLE=${style}&TILEMATRIXSET=${matrixSet}` +
    `&TILEMATRIX=8&TILEROW=90&TILECOL=129&LAYER=${layer}&FORMAT=${format}`
  )
}

export const baseLayers = {
  plan: {
    name: 'Plan IGN',
    preview: getPreviewUrl(
      'GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2',
      'image/png',
    ),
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
    preview: getPreviewUrl(
      'ORTHOIMAGERY.ORTHOPHOTOS',
      'image/jpeg',
    ),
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
    preview: getPreviewUrl(
      'IGNF_PLAN-IGN-HD',
      'image/jpeg',
      'PLAN-IGN-HD',
      'PM_6_18',
    ),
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
    preview: getPreviewUrl(
      'IGNF_CARTES_SCAN-REGIONAL',
      'image/jpeg',
      'SCANREG',
      'PM_0_12',
    ),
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
    preview: getPreviewUrl(
      'ELEVATION.SLOPES',
      'image/jpeg',
      'normal',
      'PM_6_14',
    ),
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
    preview: getPreviewUrl(
      'TRANSPORTNETWORKS.ROADS',
      'image/png',
      'normal',
      'PM_6_18',
    ),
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
    preview: getPreviewUrl(
      'HYDROGRAPHY.BCAE.LATEST',
      'image/png',
      'normal',
      'PM_6_17',
    ),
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
    preview: `${GARES_WMS}&BBOX=250000,6240000,270000,6260000&WIDTH=256&HEIGHT=256`,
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
