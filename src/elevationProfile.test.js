import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildElevationProfile,
  combineTracksForElevationProfile,
  summarizeTrack,
} from './elevationProfile.js'

test('combines folder hikes into horizontally adjacent profile segments', () => {
  const combined = combineTracksForElevationProfile(
    [
      {
        fileId: 'hike-a',
        color: '#123456',
        geojson: {
          features: [
            {
              geometry: {
                coordinates: [
                  [0, 0, 100],
                  [0.001, 0, 110],
                ],
              },
            },
          ],
        },
      },
      {
        fileId: 'hike-b',
        color: '#654321',
        geojson: {
          features: [
            {
              geometry: {
                coordinates: [
                  [10, 0, 200],
                  [10.001, 0, 195],
                ],
              },
            },
          ],
        },
      },
    ],
    'Montagne',
  )

  const profile = buildElevationProfile(combined)

  assert.equal(combined.displayName, 'Total — Montagne')
  assert.deepEqual(
    profile.map(({ segmentIndex }) => segmentIndex),
    [0, 0, 1, 1],
  )
  assert.deepEqual(
    profile.map(({ fileId }) => fileId),
    ['hike-a', 'hike-a', 'hike-b', 'hike-b'],
  )
  assert.deepEqual(
    profile.map(({ color }) => color),
    ['#123456', '#123456', '#654321', '#654321'],
  )
  assert.equal(profile[2].distance, profile[1].distance)
  assert.equal(profile[2].ascent, 10)
  assert.equal(profile.at(-1).descent, 5)
})

test('summarizeTrack totals disconnected segments and their average grades', () => {
  const track = {
    geojson: {
      features: [
        {
          geometry: {
            type: 'LineString',
            coordinates: [
              [0, 0, 100],
              [0.001, 0, 110],
            ],
          },
        },
        {
          geometry: {
            type: 'LineString',
            coordinates: [
              [10, 0, 100],
              [10.001, 0, 95],
            ],
          },
        },
      ],
    },
  }
  const segmentDistance = 111.1950802335329
  const summary = summarizeTrack(track)

  assert.ok(Math.abs(summary.distance - segmentDistance * 2) < 0.001)
  assert.equal(summary.ascent, 10)
  assert.equal(summary.descent, 5)
  assert.ok(
    Math.abs(summary.averageUphillGrade - (10 / segmentDistance) * 100) < 0.001,
  )
  assert.ok(
    Math.abs(summary.averageDownhillGrade - (-5 / segmentDistance) * 100) <
      0.001,
  )
})

test('summarizeTrack leaves average grades empty when there is no climb or descent', () => {
  const track = {
    geojson: {
      features: [
        {
          geometry: {
            type: 'LineString',
            coordinates: [
              [0, 0, 100],
              [0.001, 0, 100],
            ],
          },
        },
      ],
    },
  }

  const summary = summarizeTrack(track)

  assert.equal(summary.ascent, 0)
  assert.equal(summary.descent, 0)
  assert.equal(summary.averageUphillGrade, null)
  assert.equal(summary.averageDownhillGrade, null)
})
