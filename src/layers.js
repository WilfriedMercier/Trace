const WMTS =
  'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0' +
  '&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}'

const IGN_ATTRIBUTION = '<a href="https://cartes.gouv.fr">cartes.gouv.fr</a> © IGN'

export const baseLayers = {
  plan: {
    name: 'Plan IGN',
    source: {
      type: 'raster',
      tiles: [WMTS + '&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&FORMAT=image/png'],
      tileSize: 256,
      maxzoom: 19,
      attribution: IGN_ATTRIBUTION,
    },
  },
  satellite: {
    name: 'Satellite',
    source: {
      type: 'raster',
      tiles: [WMTS + '&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&FORMAT=image/jpeg'],
      tileSize: 256,
      maxzoom: 19,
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
