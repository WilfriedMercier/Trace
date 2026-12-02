import { readFile, writeFile } from 'node:fs/promises'

const SOURCE_URL =
  'https://magosm.magellium.com/geoserver/wfs?service=WFS&request=GetFeature&version=2.0.0&typeNames=magosm:hiking_foot_routes_line&count=500&outputFormat=application/json&srsName=EPSG:4326&propertyName=osm_id,name,short_name,ref,operator,network,distance,website,colour,osm_timestamp,the_geom&cql_filter=network%3D%27nwn%27%20AND%20strToUpperCase(ref)%20LIKE%20%27%25GR%25%27'
const OUTPUT_PATH = 'public/data/gr-osm-france.geojson'
const SIMPLIFICATION_TOLERANCE = 0.00005

function squaredDistance(first, second) {
  const longitude = first[0] - second[0]
  const latitude = first[1] - second[1]
  return longitude * longitude + latitude * latitude
}

function squaredSegmentDistance(point, start, end) {
  const length = squaredDistance(start, end)
  if (length === 0) return squaredDistance(point, start)

  const projection = Math.max(
    0,
    Math.min(
      1,
      ((point[0] - start[0]) * (end[0] - start[0]) +
        (point[1] - start[1]) * (end[1] - start[1])) /
        length,
    ),
  )
  return squaredDistance(point, [
    start[0] + projection * (end[0] - start[0]),
    start[1] + projection * (end[1] - start[1]),
  ])
}

function simplifyLine(coordinates, squaredTolerance) {
  if (coordinates.length <= 2) return coordinates

  let maximumDistance = 0
  let splitIndex = 0
  for (let index = 1; index < coordinates.length - 1; index += 1) {
    const distance = squaredSegmentDistance(
      coordinates[index],
      coordinates[0],
      coordinates.at(-1),
    )
    if (distance > maximumDistance) {
      maximumDistance = distance
      splitIndex = index
    }
  }

  if (maximumDistance <= squaredTolerance) {
    return [coordinates[0], coordinates.at(-1)]
  }

  return [
    ...simplifyLine(coordinates.slice(0, splitIndex + 1), squaredTolerance),
    ...simplifyLine(coordinates.slice(splitIndex), squaredTolerance).slice(1),
  ]
}

function lineDistanceKm(coordinates) {
  const radians = Math.PI / 180
  let distance = 0
  for (let index = 1; index < coordinates.length; index += 1) {
    const first = coordinates[index - 1]
    const second = coordinates[index]
    const latitude1 = first[1] * radians
    const latitude2 = second[1] * radians
    const latitudeDelta = (second[1] - first[1]) * radians
    const longitudeDelta = (second[0] - first[0]) * radians
    const haversine =
      Math.sin(latitudeDelta / 2) ** 2 +
      Math.cos(latitude1) *
        Math.cos(latitude2) *
        Math.sin(longitudeDelta / 2) ** 2
    distance +=
      12742.016 *
      Math.asin(Math.min(1, Math.sqrt(haversine)))
  }
  return distance
}

const inputPath = process.argv[2] === '--input' ? process.argv[3] : null
const source = inputPath
  ? JSON.parse(await readFile(inputPath, 'utf8'))
  : await fetch(SOURCE_URL, {
      headers: {
        'User-Agent':
          'Trace-data-builder/1.0 (+https://github.com/WilfriedMercier/Trace)',
      },
    }).then((response) => {
      if (!response.ok) {
        throw new Error(`magOSM request failed with HTTP ${response.status}.`)
      }
      return response.json()
    })

const squaredTolerance = SIMPLIFICATION_TOLERANCE ** 2
const simplifyCoordinates = (coordinates) =>
  simplifyLine(coordinates, squaredTolerance).map(([longitude, latitude]) => [
    Math.round(longitude * 1e6) / 1e6,
    Math.round(latitude * 1e6) / 1e6,
  ])

const features = source.features
  .flatMap((feature) => {
    const relationLines =
      feature.geometry.type === 'MultiLineString'
        ? feature.geometry.coordinates
        : [feature.geometry.coordinates]
    const calculatedDistance = relationLines.reduce(
      (total, coordinates) => total + lineDistanceKm(coordinates),
      0,
    )
    const properties = {
      id: feature.properties.osm_id,
      ref: feature.properties.ref,
      name: feature.properties.name ?? feature.properties.short_name,
      operator: feature.properties.operator,
      distance: feature.properties.distance,
      calculatedDistance: Math.round(calculatedDistance * 10) / 10,
      updatedAt: feature.properties.osm_timestamp,
    }

    if (feature.geometry.type === 'MultiLineString') {
      return feature.geometry.coordinates.map((coordinates) => ({
        type: 'Feature',
        properties,
        geometry: {
          type: 'LineString',
          coordinates: simplifyCoordinates(coordinates),
        },
      }))
    }

    return [
      {
        type: 'Feature',
        properties,
        geometry: {
          type: 'LineString',
          coordinates: simplifyCoordinates(feature.geometry.coordinates),
        },
      },
    ]
  })
  .filter((feature) => feature.geometry.coordinates.length >= 2)

await writeFile(
  OUTPUT_PATH,
  JSON.stringify({
    type: 'FeatureCollection',
    name: 'GR routes in metropolitan France',
    generatedAt: new Date().toISOString(),
    source: 'magOSM, extracted from OpenStreetMap',
    license: 'ODbL 1.0',
    attribution: '© OpenStreetMap contributors',
    features,
  }),
)

console.log(
  `Wrote ${features.length} GR features with ${features.reduce(
    (total, feature) => total + feature.geometry.coordinates.length,
    0,
  )} points to ${OUTPUT_PATH}.`,
)
