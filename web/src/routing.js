const ROUTE_API_URL = 'https://data.geopf.fr/navigation/itineraire'
const ROUTE_REQUEST_INTERVAL_MS = 400
const MAX_WAYPOINTS_PER_REQUEST = 17

let lastRequestStartedAt = 0
let requestQueue = Promise.resolve()

function getAbortError(signal) {
  return signal.reason ?? new DOMException('The request was aborted.', 'AbortError')
}

function waitForRequestSlot(signal) {
  if (signal.aborted) return Promise.reject(getAbortError(signal))

  const waitTime = Math.max(
    0,
    lastRequestStartedAt + ROUTE_REQUEST_INTERVAL_MS - Date.now(),
  )
  if (waitTime === 0) return Promise.resolve()

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, waitTime)
    const abort = () => {
      clearTimeout(timer)
      reject(getAbortError(signal))
    }

    signal.addEventListener('abort', abort, { once: true })
  })
}

async function requestRouteSegment(waypoints, signal) {
  const request = requestQueue.then(async () => {
    await waitForRequestSlot(signal)
    if (signal.aborted) throw getAbortError(signal)

    const [start, ...remaining] = waypoints
    const end = remaining.pop()
    const params = new URLSearchParams({
      resource: 'bdtopo-osrm',
      start: `${start[0]},${start[1]}`,
      end: `${end[0]},${end[1]}`,
      profile: 'pedestrian',
      optimization: 'shortest',
      geometryFormat: 'geojson',
      getSteps: 'false',
      getBbox: 'false',
      crs: 'EPSG:4326',
    })
    if (remaining.length > 0) {
      params.set(
        'intermediates',
        remaining.map(([longitude, latitude]) => `${longitude},${latitude}`).join('|'),
      )
    }

    lastRequestStartedAt = Date.now()
    const response = await fetch(`${ROUTE_API_URL}?${params}`, {
      headers: { Accept: 'application/json' },
      signal,
    })
    if (!response.ok) {
      throw new Error(`Le service a répondu avec le code ${response.status}.`)
    }

    let result
    try {
      result = await response.json()
    } catch {
      throw new Error('Le service a renvoyé une réponse illisible.')
    }

    const coordinates = result?.geometry?.coordinates
    if (
      result?.geometry?.type !== 'LineString' ||
      !Array.isArray(coordinates) ||
      coordinates.length < 2 ||
      coordinates.some(
        (coordinate) =>
          !Array.isArray(coordinate) ||
          coordinate.length < 2 ||
          !Number.isFinite(coordinate[0]) ||
          !Number.isFinite(coordinate[1]),
      )
    ) {
      throw new Error('Le service n’a pas renvoyé de géométrie d’itinéraire valide.')
    }

    return coordinates.map(([longitude, latitude]) => [longitude, latitude])
  })

  requestQueue = request.catch(() => {})
  return request
}

export async function calculateWalkingRoute(waypoints, signal) {
  if (waypoints.length < 2) {
    return waypoints.map(([longitude, latitude]) => [longitude, latitude])
  }

  const route = []
  for (
    let startIndex = 0;
    startIndex < waypoints.length - 1;
    startIndex += MAX_WAYPOINTS_PER_REQUEST - 1
  ) {
    const segmentWaypoints = waypoints.slice(
      startIndex,
      startIndex + MAX_WAYPOINTS_PER_REQUEST,
    )
    const segment = await requestRouteSegment(segmentWaypoints, signal)
    route.push(...segment.slice(route.length === 0 ? 0 : 1))
  }

  return route
}

export function hasRoadLeg(modes, pointCount) {
  return Array.from({ length: Math.max(0, pointCount - 1) }).some(
    (_, index) => (modes[index + 1] ?? 'road') !== 'straight',
  )
}

// modes[i] is the mode of the leg that ends at waypoint i.
export async function calculateRoute(waypoints, modes, signal) {
  if (waypoints.length < 2) {
    return waypoints.map(([longitude, latitude]) => [longitude, latitude])
  }

  const route = []
  let startIndex = 0
  while (startIndex < waypoints.length - 1) {
    const mode = modes[startIndex + 1] === 'straight' ? 'straight' : 'road'
    let endIndex = startIndex + 1
    while (
      endIndex < waypoints.length - 1 &&
      (modes[endIndex + 1] === 'straight' ? 'straight' : 'road') === mode
    ) {
      endIndex += 1
    }

    const run = waypoints.slice(startIndex, endIndex + 1)
    const segment =
      mode === 'straight'
        ? run.map(([longitude, latitude]) => [longitude, latitude])
        : await calculateWalkingRoute(run, signal)
    route.push(...segment.slice(route.length === 0 ? 0 : 1))
    startIndex = endIndex
  }

  return route
}
