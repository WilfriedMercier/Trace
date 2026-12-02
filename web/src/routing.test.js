import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calculateRoute, calculateWalkingRoute } from './routing.js'

test('calculates a rate-limited walking route through all waypoints', async () => {
  const originalFetch = globalThis.fetch
  const requestTimes = []
  const requests = []
  globalThis.fetch = async (input) => {
    requestTimes.push(Date.now())
    const url = new URL(input)
    requests.push(url)
    const start = url.searchParams.get('start').split(',').map(Number)
    const end = url.searchParams.get('end').split(',').map(Number)
    return {
      ok: true,
      status: 200,
      json: async () => ({
        geometry: { type: 'LineString', coordinates: [start, end] },
      }),
    }
  }

  try {
    const waypoints = Array.from({ length: 18 }, (_, index) => [
      index / 1000,
      48,
    ])
    const route = await calculateWalkingRoute(
      waypoints,
      new AbortController().signal,
    )

    assert.equal(requests.length, 2)
    assert.equal(requests[0].searchParams.get('profile'), 'pedestrian')
    assert.equal(requests[0].searchParams.get('optimization'), 'shortest')
    assert.equal(requests[0].searchParams.getAll('intermediates').length, 1)
    assert.equal(
      requests[0].searchParams.get('intermediates').split('|').length,
      15,
    )
    assert.ok(requestTimes[1] - requestTimes[0] >= 390)
    assert.deepEqual(route, [waypoints[0], waypoints[16], waypoints[17]])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('draws straight legs without calling the routing service', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = () => {
    throw new Error('The routing service must not be called.')
  }

  try {
    const route = await calculateRoute(
      [
        [1, 1],
        [2, 2],
        [3, 3],
      ],
      [undefined, 'straight', 'straight'],
      new AbortController().signal,
    )
    assert.deepEqual(route, [
      [1, 1],
      [2, 2],
      [3, 3],
    ])
  } finally {
    globalThis.fetch = originalFetch
  }
})
