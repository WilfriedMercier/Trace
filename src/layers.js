const WMTS =
  'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0' +
  '&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}'

const IGN_ATTRIBUTION = '<a href="https://cartes.gouv.fr">cartes.gouv.fr</a> © IGN'

export const baseLayers = {
  plan: {
    name: 'Plan IGN',
    url:
      WMTS +
      '&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&FORMAT=image/png',
    attribution: IGN_ATTRIBUTION,
  },
  satellite: {
    name: 'Satellite',
    url: WMTS + '&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&FORMAT=image/jpeg',
    attribution: IGN_ATTRIBUTION,
  },
}
