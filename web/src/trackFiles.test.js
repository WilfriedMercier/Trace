import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createTrackGeoJson,
  parseTrackFile,
  serializeTrackFile,
} from './trackFiles.js'

test('exports GeoJSON that the track loader accepts, including a one-point hike', async () => {
  const coordinates = [[2.3, 48.8, 35]]
  const geojson = createTrackGeoJson(coordinates)
  const parsed = await parseTrackFile({
    name: 'one-point.geojson',
    text: async () => JSON.stringify(geojson),
  })

  assert.deepEqual(geojson.features[0].geometry.coordinates, [
    coordinates[0],
    coordinates[0],
  ])
  assert.deepEqual(parsed, geojson)
})

test('exports GPX track points with elevation and escapes the track title', () => {
  const gpx = serializeTrackFile(
    'A & B <ridge>',
    [
      [2.3, 48.8, 35],
      [2.4, 48.9, 42],
    ],
    'gpx',
  )

  assert.match(gpx, /<name>A &amp; B &lt;ridge&gt;<\/name>/)
  assert.match(gpx, /<trkpt lat="48\.8" lon="2\.3">\s*<ele>35<\/ele>/)
  assert.match(gpx, /<trkpt lat="48\.9" lon="2\.4">\s*<ele>42<\/ele>/)
})
