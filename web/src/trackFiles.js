function invalidCoordinates() {
  return new Error(
    'Chaque point doit contenir une longitude, une latitude et une élévation valides.',
  )
}

function validatePosition(position) {
  if (
    !Array.isArray(position) ||
    position.length < 3 ||
    !Number.isFinite(position[0]) ||
    !Number.isFinite(position[1]) ||
    !Number.isFinite(position[2]) ||
    position[0] < -180 ||
    position[0] > 180 ||
    position[1] < -90 ||
    position[1] > 90
  ) {
    throw invalidCoordinates()
  }

  return position.slice(0, 3)
}

function normalizeTrackPositions(positions) {
  if (!Array.isArray(positions) || positions.length === 0) {
    throw new Error('La randonnée doit contenir au moins un point.')
  }

  const coordinates = positions.map(validatePosition)
  return coordinates.length === 1
    ? [coordinates[0], coordinates[0]]
    : coordinates
}

export function createTrackGeoJson(positions) {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: normalizeTrackPositions(positions),
        },
      },
    ],
  }
}

function escapeXml(value) {
  return value.replace(/[&<>"']/g, (character) => {
    const entities = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&apos;',
    }
    return entities[character]
  })
}

export function serializeTrackFile(name, positions, format) {
  const coordinates = normalizeTrackPositions(positions)

  if (format === 'geojson') {
    return `${JSON.stringify(createTrackGeoJson(coordinates), null, 2)}\n`
  }

  if (format === 'gpx') {
    const points = coordinates
      .map(
        ([longitude, latitude, elevation]) =>
          `      <trkpt lat="${latitude}" lon="${longitude}">\n        <ele>${elevation}</ele>\n      </trkpt>`,
      )
      .join('\n')
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<gpx version="1.1" creator="Trace" xmlns="http://www.topografix.com/GPX/1/1">',
      '  <trk>',
      `    <name>${escapeXml(name)}</name>`,
      '    <trkseg>',
      points,
      '    </trkseg>',
      '  </trk>',
      '</gpx>',
      '',
    ].join('\n')
  }

  throw new Error('Choisissez le format GeoJSON ou GPX.')
}

function createLineFeature(coordinates) {
  if (!Array.isArray(coordinates) || coordinates.length < 2) {
    throw new Error('Chaque ligne doit contenir au moins deux points.')
  }

  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'LineString',
      coordinates: coordinates.map(validatePosition),
    },
  }
}

function featuresFromGeoJsonGeometry(geometry) {
  if (!geometry || typeof geometry !== 'object') {
    throw new Error('La géométrie GeoJSON est manquante.')
  }

  if (geometry.type === 'LineString') {
    return [createLineFeature(geometry.coordinates)]
  }

  if (geometry.type === 'MultiPoint') {
    return [createLineFeature(geometry.coordinates)]
  }

  if (geometry.type === 'MultiLineString') {
    if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) {
      throw new Error('Aucune ligne GeoJSON valide n’a été trouvée.')
    }

    return geometry.coordinates.map(createLineFeature)
  }

  throw new Error(
    'Seules les géométries GeoJSON LineString, MultiLineString et MultiPoint sont prises en charge.',
  )
}

function featuresFromElevationProfile(data) {
  const profile = data.data?.elevationData
  if (!profile || typeof profile !== 'object') return null

  const hasCoordinates = Object.hasOwn(profile, 'profileLngLats')
  const hasElevations = Object.hasOwn(profile, 'elevationData')
  if (!hasCoordinates && !hasElevations) return null
  if (!hasCoordinates || !hasElevations) {
    throw new Error('Le profil d’élévation GeoJSON est incomplet.')
  }

  const coordinates = profile.profileLngLats
  const elevations = profile.elevationData
  if (
    !Array.isArray(coordinates) ||
    !Array.isArray(elevations) ||
    coordinates.length < 2 ||
    coordinates.length !== elevations.length
  ) {
    throw new Error('Le profil d’élévation GeoJSON est incomplet.')
  }

  return [
    createLineFeature(
      coordinates.map((position, index) => [
        position?.[0],
        position?.[1],
        elevations[index]?.y,
      ]),
    ),
  ]
}

function featuresFromGeoJson(text) {
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('Le contenu GeoJSON n’est pas un JSON valide.')
  }

  if (!data || typeof data !== 'object') {
    throw new Error('Le contenu GeoJSON est invalide.')
  }

  const profileFeatures = featuresFromElevationProfile(data)
  if (profileFeatures) return profileFeatures

  let features
  if (data.type === 'FeatureCollection' && Array.isArray(data.features)) {
    if (data.features.length === 0) {
      throw new Error('Aucune ligne GeoJSON valide n’a été trouvée.')
    }
    const geometries = data.features.map((feature) => {
      if (!feature || feature.type !== 'Feature') {
        throw new Error('Une entité GeoJSON du fichier est invalide.')
      }
      return feature.geometry
    })
    const hasPoints = geometries.some((geometry) => geometry?.type === 'Point')
    const hasPaths = geometries.some((geometry) =>
      ['LineString', 'MultiLineString', 'MultiPoint'].includes(geometry?.type),
    )
    const hasUnsupportedGeometries = geometries.some(
      (geometry) =>
        !['Point', 'LineString', 'MultiLineString', 'MultiPoint'].includes(
          geometry?.type,
        ),
    )
    if (hasUnsupportedGeometries) {
      features = data.features.flatMap((feature) =>
        featuresFromGeoJsonGeometry(feature.geometry),
      )
    } else if (hasPoints && hasPaths) {
      features = data.features.flatMap((feature) =>
        feature.geometry.type === 'Point'
          ? []
          : featuresFromGeoJsonGeometry(feature.geometry),
      )
    } else if (geometries.every((geometry) => geometry?.type === 'Point')) {
      features = [
        createLineFeature(geometries.map((geometry) => geometry.coordinates)),
      ]
    } else {
      features = data.features.flatMap((feature) =>
        featuresFromGeoJsonGeometry(feature.geometry),
      )
    }
  } else if (data.type === 'Feature') {
    features = featuresFromGeoJsonGeometry(data.geometry)
  } else {
    features = featuresFromGeoJsonGeometry(data)
  }

  if (features.length === 0) {
    throw new Error('Aucune ligne GeoJSON valide n’a été trouvée.')
  }
  return features
}

function localName(element) {
  return element.localName ?? element.nodeName.split(':').at(-1)
}

function directChildren(element, name) {
  return Array.from(element.children).filter(
    (child) => localName(child) === name,
  )
}

function parseGpxPosition(point) {
  const longitude = point.getAttribute('lon')
  const latitude = point.getAttribute('lat')
  const elevation = directChildren(point, 'ele')[0]?.textContent?.trim()

  if (
    longitude === null ||
    latitude === null ||
    longitude.trim() === '' ||
    latitude.trim() === '' ||
    !elevation
  ) {
    throw invalidCoordinates()
  }

  return validatePosition([Number(longitude), Number(latitude), Number(elevation)])
}

function featuresFromGpx(text) {
  const document = new DOMParser().parseFromString(text, 'application/xml')
  const root = document.documentElement
  if (
    localName(root) !== 'gpx' ||
    document.getElementsByTagName('parsererror').length > 0
  ) {
    throw new Error('Le contenu GPX est invalide.')
  }

  const elements = Array.from(document.getElementsByTagName('*'))
  const segments = elements.filter((element) => localName(element) === 'trkseg')
  const routes = elements.filter((element) => localName(element) === 'rte')
  const features = []

  for (const segment of segments) {
    const points = directChildren(segment, 'trkpt')
    features.push(createLineFeature(points.map(parseGpxPosition)))
  }

  for (const route of routes) {
    const points = directChildren(route, 'rtept')
    features.push(createLineFeature(points.map(parseGpxPosition)))
  }

  if (features.length === 0) {
    throw new Error('Aucune trace ou route ordonnée n’a été trouvée dans le GPX.')
  }
  return features
}

export async function parseTrackFile(file) {
  const text = await file.text()
  const features = /\.gpx$/i.test(file.name)
    ? featuresFromGpx(text)
    : featuresFromGeoJson(text)

  return {
    type: 'FeatureCollection',
    features,
  }
}
