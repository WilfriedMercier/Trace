import { useEffect, useRef, useCallback, useState } from 'react'
import {
  LngLatBounds,
  Map as MapLibreMap,
  NavigationControl,
  Popup,
  setWorkerUrl,
} from 'maplibre-gl'
import MapLibreWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import {
  baseLayers,
  overlayLayers,
  terrainSource,
  TERRAIN_SOURCE_ID,
} from './layers.js'
import { calculateRoute, hasRoadLeg } from './routing.js'
import { isNativeApp } from './apiBase.js'
import GeolocationControl from './GeolocationControl.js'
import { getOfflineMapCoverage, OFFLINE_MAX_ZOOM, OFFLINE_TILE_URL, registerOfflineMapProtocol } from './offlineMaps.js'

const FRANCE_CENTER = [2.453485, 46.603354]
const FRANCE_ZOOM = 6
const TRACKPAD_ROTATION_RATE = 0.15
const TRACK_SOURCE_ID = 'imported-tracks'
const TRACK_CASING_LAYER_ID = 'imported-tracks-casing'
const TRACK_LAYER_ID = 'imported-tracks-line'
const TRACK_DIRECTION_LAYER_ID = 'imported-tracks-direction'
const HOVERED_POINT_SOURCE_ID = 'hovered-track-point'
const HOVERED_POINT_LAYER_ID = 'hovered-track-point-marker'
const TRACK_FLAG_SOURCE_ID = 'selected-track-flags'
const TRACK_FLAG_LAYER_ID = 'selected-track-flag-markers'
const START_FLAG_IMAGE_ID = 'track-start-flag'
const END_FLAG_IMAGE_ID = 'track-end-flag'
const DRAWING_LINE_SOURCE_ID = 'drawing-route'
const DRAWING_POINTS_SOURCE_ID = 'drawing-waypoints'
const DRAWING_START_SOURCE_ID = 'drawing-start'
const DRAWING_LINE_LAYER_ID = 'drawing-route-line'
const DRAWING_DIRECTION_LAYER_ID = 'drawing-route-direction'
const DRAWING_POINTS_LAYER_ID = 'drawing-waypoint-markers'
const DRAWING_START_LAYER_ID = 'drawing-start-flag'
// Pixels around a tap that still select a GR path (fingers are less precise).
const GR_CLICK_TOLERANCE = isNativeApp ? 16 : 0
const DRAWING_LINE_CLICK_DELAY = 400
const DRAWING_LINE_HIT_TOLERANCE = 6
const DRAWING_DOUBLE_CLICK_TOLERANCE = 14
const DRAWING_ROUTE_DEBOUNCE_MS = 600
const DRAWING_ROUTE_TIMEOUT_MS = 20000
const DIRECTION_ARROW_IMAGE_ID = 'track-direction-arrow'
const GR_HIGHLIGHT_LAYER_ID = 'grRoutes-highlight'
const OFFLINE_COVERAGE_SOURCE_ID = 'offline-map-coverage'
const OFFLINE_COVERAGE_LAYER_ID = 'offline-map-coverage-outline'

function getTrackEndpoints(track) {
  const features = track?.geojson.features ?? []
  const firstCoordinates = features[0]?.geometry.coordinates
  const lastCoordinates = features.at(-1)?.geometry.coordinates
  const start = firstCoordinates?.[0]
  const end = lastCoordinates?.at(-1)

  if (!start || !end) return []

  return [
    { endpoint: 'start', position: start },
    { endpoint: 'end', position: end },
  ]
}

function getTrackFlagFeatureCollection(track) {
  return {
    type: 'FeatureCollection',
    features: getTrackEndpoints(track).map(({ endpoint, position }) => ({
      type: 'Feature',
      properties: { endpoint },
      geometry: {
        type: 'Point',
        coordinates: [position[0], position[1]],
      },
    })),
  }
}

function getDrawingFeatureCollections(points, routePoints, isDrawingPath) {
  const activePoints = isDrawingPath ? points : []
  const waypointCoordinates = activePoints.map(([longitude, latitude]) => [
    longitude,
    latitude,
  ])
  const coordinates = isDrawingPath
    ? routePoints.map(([longitude, latitude]) => [longitude, latitude])
    : []
  const line = coordinates.length > 1
    ? [
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates },
        },
      ]
    : []
  const waypoints = waypointCoordinates.map((position, index) => ({
    type: 'Feature',
    properties: { index },
    geometry: { type: 'Point', coordinates: position },
  }))
  const start = waypointCoordinates.length > 0
    ? [
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'Point', coordinates: waypointCoordinates[0] },
        },
      ]
    : []

  return {
    line: { type: 'FeatureCollection', features: line },
    waypoints: { type: 'FeatureCollection', features: waypoints },
    start: { type: 'FeatureCollection', features: start },
  }
}

function getCoordinateDistance(first, second) {
  const radians = Math.PI / 180
  const firstLatitude = first[1] * radians
  const secondLatitude = second[1] * radians
  const latitudeDifference = (second[1] - first[1]) * radians
  const longitudeDifference = (second[0] - first[0]) * radians
  const haversine =
    Math.sin(latitudeDifference / 2) ** 2 +
    Math.cos(firstLatitude) *
      Math.cos(secondLatitude) *
      Math.sin(longitudeDifference / 2) ** 2

  return 12742017.6 * Math.asin(Math.min(1, Math.sqrt(haversine)))
}

function getDrawingRouteWithElevations(
  map,
  routeCoordinates,
  waypoints,
  exaggeration,
) {
  if (routeCoordinates.length === 0) {
    throw new Error('Le service a renvoyé un itinéraire vide.')
  }

  const elevations = routeCoordinates.map((coordinate) => {
    const elevation = map.queryTerrainElevation(coordinate)
    return Number.isFinite(elevation) ? elevation / exaggeration : null
  })
  let minimumIndex = 0
  waypoints.forEach((waypoint) => {
    let nearestIndex = minimumIndex
    let nearestDistance = Number.POSITIVE_INFINITY
    for (let index = minimumIndex; index < routeCoordinates.length; index += 1) {
      const latitudeScale = Math.cos((waypoint[1] * Math.PI) / 180)
      const longitudeDifference =
        (routeCoordinates[index][0] - waypoint[0]) * latitudeScale
      const latitudeDifference = routeCoordinates[index][1] - waypoint[1]
      const distance =
        longitudeDifference ** 2 + latitudeDifference ** 2
      if (distance < nearestDistance) {
        nearestDistance = distance
        nearestIndex = index
      }
    }

    if (
      !Number.isFinite(elevations[nearestIndex]) &&
      Number.isFinite(waypoint[2])
    ) {
      elevations[nearestIndex] = waypoint[2]
    }
    minimumIndex = nearestIndex
  })

  const distances = [0]
  for (let index = 1; index < routeCoordinates.length; index += 1) {
    distances.push(
      distances[index - 1] +
        getCoordinateDistance(routeCoordinates[index - 1], routeCoordinates[index]),
    )
  }

  elevations.forEach((elevation, index) => {
    if (Number.isFinite(elevation)) return

    let previousIndex = index - 1
    while (
      previousIndex >= 0 &&
      !Number.isFinite(elevations[previousIndex])
    ) {
      previousIndex -= 1
    }
    let nextIndex = index + 1
    while (
      nextIndex < elevations.length &&
      !Number.isFinite(elevations[nextIndex])
    ) {
      nextIndex += 1
    }

    if (previousIndex >= 0 && nextIndex < elevations.length) {
      const distanceSpan = distances[nextIndex] - distances[previousIndex]
      const ratio =
        distanceSpan > 0
          ? (distances[index] - distances[previousIndex]) / distanceSpan
          : (index - previousIndex) / (nextIndex - previousIndex)
      elevations[index] =
        elevations[previousIndex] +
        (elevations[nextIndex] - elevations[previousIndex]) * ratio
    } else if (previousIndex >= 0) {
      elevations[index] = elevations[previousIndex]
    } else if (nextIndex < elevations.length) {
      elevations[index] = elevations[nextIndex]
    }
  })

  if (elevations.some((elevation) => !Number.isFinite(elevation))) {
    throw new Error('Les altitudes du parcours ne sont pas disponibles.')
  }

  return routeCoordinates.map(([longitude, latitude], index) => [
    longitude,
    latitude,
    elevations[index],
  ])
}

function getDrawingPointIndex(map, point) {
  const feature = map.queryRenderedFeatures(point, {
    layers: [DRAWING_POINTS_LAYER_ID],
  })[0]
  const index = feature?.properties?.index
  return Number.isInteger(index) ? index : null
}

function getRouteWaypointIndices(waypoints, routePoints) {
  const indices = []
  let searchFrom = 0

  waypoints.forEach((waypoint, waypointIndex) => {
    const lastAvailableIndex =
      routePoints.length - (waypoints.length - waypointIndex)
    const lastIndex = Math.min(
      routePoints.length - 1,
      Math.max(searchFrom, lastAvailableIndex),
    )
    let closestIndex = searchFrom
    let closestDistance = Number.POSITIVE_INFINITY

    for (let index = searchFrom; index <= lastIndex; index += 1) {
      const distance = getCoordinateDistance(waypoint, routePoints[index])
      if (distance < closestDistance) {
        closestIndex = index
        closestDistance = distance
      }
    }

    indices.push(closestIndex)
    searchFrom = Math.min(closestIndex + 1, routePoints.length - 1)
  })

  return indices
}

function getRouteLegMidpoint(routePoints, waypointIndices, legIndex) {
  const startIndex = waypointIndices[legIndex]
  const endIndex = waypointIndices[legIndex + 1]
  if (!Number.isInteger(startIndex) || !Number.isInteger(endIndex)) return null
  if (startIndex >= endIndex) return null

  let totalDistance = 0
  for (let index = startIndex + 1; index <= endIndex; index += 1) {
    totalDistance += getCoordinateDistance(
      routePoints[index - 1],
      routePoints[index],
    )
  }

  const midpointDistance = totalDistance / 2
  let traversedDistance = 0
  for (let index = startIndex + 1; index <= endIndex; index += 1) {
    const start = routePoints[index - 1]
    const end = routePoints[index]
    const segmentDistance = getCoordinateDistance(start, end)
    if (traversedDistance + segmentDistance >= midpointDistance) {
      const ratio =
        segmentDistance > 0
          ? (midpointDistance - traversedDistance) / segmentDistance
          : 0
      return [
        start[0] + (end[0] - start[0]) * ratio,
        start[1] + (end[1] - start[1]) * ratio,
      ]
    }
    traversedDistance += segmentDistance
  }

  return [routePoints[endIndex][0], routePoints[endIndex][1]]
}

function getDrawingSegmentIndex(map, point, waypoints, routePoints) {
  if (waypoints.length < 2 || routePoints.length < 2) return null

  const tolerance = DRAWING_LINE_HIT_TOLERANCE
  const lineFeatures = map.queryRenderedFeatures(
    [
      [point.x - tolerance, point.y - tolerance],
      [point.x + tolerance, point.y + tolerance],
    ],
    { layers: [DRAWING_LINE_LAYER_ID] },
  )
  if (lineFeatures.length === 0) return null

  let closestRouteSegmentIndex = null
  let closestDistanceSquared = Number.POSITIVE_INFINITY

  for (let index = 0; index < routePoints.length - 1; index += 1) {
    const start = map.project([routePoints[index][0], routePoints[index][1]])
    const end = map.project([
      routePoints[index + 1][0],
      routePoints[index + 1][1],
    ])
    const segmentX = end.x - start.x
    const segmentY = end.y - start.y
    const segmentLengthSquared = segmentX ** 2 + segmentY ** 2
    const ratio =
      segmentLengthSquared === 0
        ? 0
        : Math.max(
            0,
            Math.min(
              1,
              ((point.x - start.x) * segmentX +
                (point.y - start.y) * segmentY) /
                segmentLengthSquared,
            ),
          )
    const distanceX = point.x - (start.x + ratio * segmentX)
    const distanceY = point.y - (start.y + ratio * segmentY)
    const distanceSquared = distanceX ** 2 + distanceY ** 2

    if (distanceSquared < closestDistanceSquared) {
      closestDistanceSquared = distanceSquared
      closestRouteSegmentIndex = index
    }
  }

  const waypointIndices = getRouteWaypointIndices(waypoints, routePoints)
  const legIndex = waypointIndices.findIndex(
    (startIndex, index) =>
      closestRouteSegmentIndex >= startIndex &&
      closestRouteSegmentIndex < waypointIndices[index + 1],
  )
  return legIndex >= 0 ? legIndex : null
}

function createFlagImage(endpoint) {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Impossible de créer l’icône du drapeau.')

  const isStart = endpoint === 'start'
  const color = isStart ? '#218c55' : '#d12f2f'
  const lightColor = isStart ? '#77d79c' : '#ff9090'
  const darkColor = isStart ? '#145b37' : '#8f1f1f'

  context.fillStyle = 'rgba(16, 24, 40, 0.25)'
  context.beginPath()
  context.ellipse(32, 62, 12, 2, 0, 0, Math.PI * 2)
  context.fill()

  const poleGradient = context.createLinearGradient(29, 0, 35, 0)
  poleGradient.addColorStop(0, '#553a24')
  poleGradient.addColorStop(0.5, '#b99568')
  poleGradient.addColorStop(1, '#553a24')
  context.strokeStyle = poleGradient
  context.lineWidth = 3
  context.lineCap = 'round'
  context.beginPath()
  context.moveTo(32, 63)
  context.lineTo(32, 9)
  context.stroke()

  const flagGradient = context.createLinearGradient(32, 10, 64, 26)
  flagGradient.addColorStop(0, lightColor)
  flagGradient.addColorStop(0.55, color)
  flagGradient.addColorStop(1, darkColor)
  context.fillStyle = flagGradient
  context.beginPath()
  context.moveTo(33, 11)
  context.bezierCurveTo(42, 8, 50, 17, 62, 14)
  context.lineTo(58, 22)
  context.bezierCurveTo(48, 27, 41, 18, 33, 22)
  context.closePath()
  context.fill()
  context.strokeStyle = darkColor
  context.lineWidth = 1
  context.stroke()

  return context.getImageData(0, 0, canvas.width, canvas.height)
}

function createDirectionArrowImage() {
  const canvas = document.createElement('canvas')
  canvas.width = 32
  canvas.height = 32
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Impossible de créer l’icône directionnelle.')

  context.beginPath()
  context.moveTo(4, 7)
  context.lineTo(27, 16)
  context.lineTo(4, 25)
  context.lineTo(10, 16)
  context.closePath()
  context.fillStyle = '#172b4d'
  context.strokeStyle = '#ffffff'
  context.lineWidth = 4
  context.lineJoin = 'round'
  context.stroke()
  context.fill()

  return context.getImageData(0, 0, canvas.width, canvas.height)
}

function getTrackFeatureCollection(tracks) {
  return {
    type: 'FeatureCollection',
    features: tracks.flatMap((track) =>
      track.geojson.features.map((feature) => ({
        ...feature,
        properties: {
          ...feature.properties,
          fileId: track.fileId,
          color: track.color,
        },
      })),
    ),
  }
}

function buildStyle() {
  const baseEntries = Object.entries(baseLayers)
  const overlayEntries = Object.entries(overlayLayers)
  const entries = [...baseEntries, ...overlayEntries]
  const sources = Object.fromEntries(entries.map(([key, layer]) => [key, layer.source]))
  if (isNativeApp) {
    sources.plan = { ...sources.plan, tiles: [OFFLINE_TILE_URL] }
  }
  sources[TERRAIN_SOURCE_ID] = terrainSource
  
  return {
    version: 8,
    glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
    sources: sources,
    layers: [
      ...baseEntries.map(([key], index) => ({
        id: key,
        type: 'raster',
        source: key,
        paint: {},
        layout: { visibility: index === 0 ? 'visible' : 'none' },
      })),
      ...overlayEntries.map(([key]) => ({
        id: key,
        source: key,
        ...(overlayLayers[key].layer ?? {
          type: 'raster',
          paint: {},
        }),
        layout: {
          ...(overlayLayers[key].layer?.layout ?? {}),
          visibility: 'none',
        },
      })),
      {
        id: GR_HIGHLIGHT_LAYER_ID,
        type: 'line',
        source: 'grRoutes',
        filter: ['==', ['get', 'id'], -1],
        paint: {
          'line-color': '#b42318',
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            5,
            4,
            10,
            6,
            14,
            9,
          ],
          'line-opacity': 1,
        },
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
          visibility: 'none',
        },
        minzoom: 5,
      },
      ...overlayEntries
        .filter(([, layer]) => layer.labelLayer)
        .map(([key, layer]) => ({
          id: `${key}-label`,
          source: key,
          ...layer.labelLayer,
          layout: {
            ...layer.labelLayer.layout,
            visibility: 'none',
          },
        })),
    ],
  }
}

function getExaggerationFromZoom(zoom) {
  if (zoom < 8) return 1.5
  if (zoom < 12) return 2.0
  return 2.5
}

export default function Map({
  selected,
  activeOverlays,
  is3dEnabled,
  elevationFactor,
  searchTarget,
  tracks,
  selectedTrack,
  centerTarget,
  restoreView,
  onViewChange,
  hoveredPoint,
  isDrawingPath,
  drawingPoints,
  drawingRoute,
  drawingRouteCommand,
  drawingModes = [],
  onDrawingPoint,
  onInsertDrawingPoint,
  onStartMovingDrawingPoint,
  onMoveDrawingPoint,
  onFinishMovingDrawingPoint,
  onDrawingError,
  onDrawingRouteChange,
  onRouteLoadingChange,
  onRouteFinished,
  isAppVisible,
  selectingOfflineMap,
  offlineSelectionControlsHeight,
  onOfflineBoundsChange,
  offlineMapsVersion,
  offlineMapTarget,
}) {
  const containerRef = useRef(null)
  const offlineSelectionRef = useRef(null)
  const mapRef = useRef(null)
  const onViewChangeRef = useRef(onViewChange)
  onViewChangeRef.current = onViewChange
  const selectedRef = useRef(selected)
  const activeOverlaysRef = useRef(activeOverlays)
  const is3dEnabledRef = useRef(is3dEnabled)
  const elevationFactorRef = useRef(elevationFactor)
  const styleLoadedRef = useRef(false)
  const currentExaggerationRef = useRef(1)
  const tracksRef = useRef(tracks)
  const selectedTrackRef = useRef(selectedTrack)
  const isDrawingPathRef = useRef(isDrawingPath)
  const drawingPointsRef = useRef(drawingPoints)
  const drawingRouteRef = useRef(drawingRoute)
  const onDrawingRouteChangeRef = useRef(onDrawingRouteChange)
  const onRouteLoadingChangeRef = useRef(onRouteLoadingChange)
  const onRouteFinishedRef = useRef(onRouteFinished)
  const routeCalculationIdRef = useRef(0)
  const routeAbortRef = useRef(null)
  const drawingModesRef = useRef(drawingModes)
  const onDrawingPointRef = useRef(onDrawingPoint)
  const onInsertDrawingPointRef = useRef(onInsertDrawingPoint)
  const onStartMovingDrawingPointRef = useRef(onStartMovingDrawingPoint)
  const onMoveDrawingPointRef = useRef(onMoveDrawingPoint)
  const onFinishMovingDrawingPointRef = useRef(onFinishMovingDrawingPoint)
  const onDrawingErrorRef = useRef(onDrawingError)
  const draggingPointIndexRef = useRef(null)
  const pointPointerDownRef = useRef(null)
  const suppressPointClickRef = useRef(null)
  const pendingLineClickRef = useRef(null)
  const wasDragPanEnabledRef = useRef(false)
  const [isMapReady, setIsMapReady] = useState(false)
  
  selectedRef.current = selected
  activeOverlaysRef.current = activeOverlays
  is3dEnabledRef.current = is3dEnabled
  elevationFactorRef.current = elevationFactor
  tracksRef.current = tracks
  selectedTrackRef.current = selectedTrack
  isDrawingPathRef.current = isDrawingPath
  drawingModesRef.current = drawingModes
  drawingPointsRef.current = drawingPoints
  drawingRouteRef.current = drawingRoute
  onDrawingRouteChangeRef.current = onDrawingRouteChange
  onRouteLoadingChangeRef.current = onRouteLoadingChange
  onRouteFinishedRef.current = onRouteFinished
  onDrawingPointRef.current = onDrawingPoint
  onInsertDrawingPointRef.current = onInsertDrawingPoint
  onStartMovingDrawingPointRef.current = onStartMovingDrawingPoint
  onMoveDrawingPointRef.current = onMoveDrawingPoint
  onFinishMovingDrawingPointRef.current = onFinishMovingDrawingPoint
  onDrawingErrorRef.current = onDrawingError

  const applyTerrain = useCallback((enabled) => {
    const map = mapRef.current
    if (!map || !styleLoadedRef.current) return

    if (enabled) {
      const exaggeration =
        getExaggerationFromZoom(map.getZoom()) * elevationFactorRef.current
      currentExaggerationRef.current = exaggeration
      map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration })
      map.easeTo({ pitch: 40, duration: 500 })
    } else {
      map.setTerrain(null)
      map.easeTo({ pitch: 0, duration: 500 })
    }
  }, [])

  const handleZoom = useCallback(() => {
    const map = mapRef.current
    if (!map || !styleLoadedRef.current || !is3dEnabledRef.current) return
    
    const zoom = map.getZoom()
    const newExaggeration =
      getExaggerationFromZoom(zoom) * elevationFactorRef.current
    
    if (newExaggeration !== currentExaggerationRef.current) {
      currentExaggerationRef.current = newExaggeration
      map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration: newExaggeration })
    }
  }, [])

  const addPointAtLocation = useCallback((location, insertAfterSegment = null) => {
    const map = mapRef.current
    if (!map) return

    let attempts = 0

    const addPoint = () => {
      if (!isDrawingPathRef.current) return

      const elevation = map.queryTerrainElevation(location)
      if (!Number.isFinite(elevation)) {
        if (attempts < 2) {
          attempts += 1
          map.once('idle', addPoint)
          map.triggerRepaint()
        } else {
          onDrawingErrorRef.current?.(
            'Les données d’altitude ne sont pas disponibles ici. Réessayez après le chargement du relief.',
          )
        }
        return
      }

      const exaggeration = is3dEnabledRef.current
        ? currentExaggerationRef.current
        : 1
      const coordinates = [
        location[0],
        location[1],
        elevation / exaggeration,
      ]
      if (insertAfterSegment === null) {
        onDrawingPointRef.current?.(coordinates)
      } else {
        onInsertDrawingPointRef.current?.(
          insertAfterSegment + 1,
          coordinates,
        )
      }
      onDrawingErrorRef.current?.('')
    }

    addPoint()
  }, [])

  const handleDrawingMapClick = useCallback((event) => {
    const pointClick = suppressPointClickRef.current
    suppressPointClickRef.current = null
    if (
      pointClick &&
      (Math.hypot(event.point.x - pointClick.x, event.point.y - pointClick.y) < 16 ||
        Math.hypot(
          event.point.x - pointClick.finalX,
          event.point.y - pointClick.finalY,
        ) < 16)
    ) {
      return
    }

    if (!isDrawingPathRef.current) return

    const map = mapRef.current
    if (!map || !styleLoadedRef.current) return

    const location = [event.lngLat.lng, event.lngLat.lat]
    const segmentIndex = getDrawingSegmentIndex(
      map,
      event.point,
      drawingPointsRef.current,
      drawingRouteRef.current,
    )
    const pendingClick = pendingLineClickRef.current
    if (pendingClick) {
      const isDoubleClick =
        segmentIndex === pendingClick.segmentIndex &&
        Date.now() - pendingClick.timestamp <= DRAWING_LINE_CLICK_DELAY &&
        Math.hypot(
          event.point.x - pendingClick.x,
          event.point.y - pendingClick.y,
        ) <= DRAWING_DOUBLE_CLICK_TOLERANCE

      window.clearTimeout(pendingClick.timer)
      pendingLineClickRef.current = null
      if (isDoubleClick) {
        const waypointIndices = getRouteWaypointIndices(
          drawingPointsRef.current,
          drawingRouteRef.current,
        )
        const midpoint = getRouteLegMidpoint(
          drawingRouteRef.current,
          waypointIndices,
          segmentIndex,
        )
        if (midpoint) addPointAtLocation(midpoint, segmentIndex)
        return
      }

      addPointAtLocation(pendingClick.location)
    }

    if (segmentIndex !== null) {
      const pendingLineClick = {
        x: event.point.x,
        y: event.point.y,
        timestamp: Date.now(),
        segmentIndex,
        location,
        timer: null,
      }
      pendingLineClick.timer = window.setTimeout(() => {
        if (pendingLineClickRef.current !== pendingLineClick) return
        pendingLineClickRef.current = null
        addPointAtLocation(location)
      }, DRAWING_LINE_CLICK_DELAY)
      pendingLineClickRef.current = pendingLineClick
      return
    }

    addPointAtLocation(location)
  }, [addPointAtLocation])

  const handleDrawingPointMouseDown = useCallback((event) => {
    suppressPointClickRef.current = null
    pointPointerDownRef.current = null

    if (
      event.originalEvent.button !== 0 ||
      !isDrawingPathRef.current ||
      !styleLoadedRef.current
    ) {
      return
    }

    const map = mapRef.current
    if (!map) return

    const pointIndex = getDrawingPointIndex(map, event.point)
    if (pointIndex === null) return

    event.preventDefault()
    pointPointerDownRef.current = {
      x: event.point.x,
      y: event.point.y,
      movementStarted: false,
    }
    draggingPointIndexRef.current = pointIndex
    wasDragPanEnabledRef.current = map.dragPan.isEnabled()
    map.dragPan.disable()
    map.getCanvas().style.cursor = 'grabbing'
  }, [])

  const handleDrawingMapMove = useCallback((event) => {
    const map = mapRef.current
    if (!map || !styleLoadedRef.current) return

    const draggedPointIndex = draggingPointIndexRef.current
    if (draggedPointIndex !== null) {
      if (!isDrawingPathRef.current) return

      const pointerDown = pointPointerDownRef.current
      if (!pointerDown) return
      if (
        !pointerDown.movementStarted &&
        Math.hypot(
          event.point.x - pointerDown.x,
          event.point.y - pointerDown.y,
        ) < 2
      ) {
        return
      }

      const elevation = map.queryTerrainElevation(event.lngLat)
      if (!Number.isFinite(elevation)) {
        onDrawingErrorRef.current?.(
          'Les données d’altitude ne sont pas disponibles ici. Réessayez après le chargement du relief.',
        )
        return
      }

      if (!pointerDown.movementStarted) {
        pointerDown.movementStarted = true
        onStartMovingDrawingPointRef.current?.()
      }

      const exaggeration = is3dEnabledRef.current
        ? currentExaggerationRef.current
        : 1
      onMoveDrawingPointRef.current?.(draggedPointIndex, [
        event.lngLat.lng,
        event.lngLat.lat,
        elevation / exaggeration,
      ])
      map.getCanvas().style.cursor = 'grabbing'
      return
    }

    const pointIndex = isDrawingPathRef.current
      ? getDrawingPointIndex(map, event.point)
      : null
    map.getCanvas().style.cursor = pointIndex !== null
      ? 'grab'
      : isDrawingPathRef.current
        ? 'crosshair'
        : ''
  }, [])

  const handleDrawingPointMouseUp = useCallback((event) => {
    const map = mapRef.current
    if (!map || draggingPointIndexRef.current === null) return

    const wasMoved = pointPointerDownRef.current?.movementStarted ?? false
    draggingPointIndexRef.current = null
    if (pointPointerDownRef.current) {
      suppressPointClickRef.current = {
        x: pointPointerDownRef.current.x,
        y: pointPointerDownRef.current.y,
        finalX: event?.point?.x ?? pointPointerDownRef.current.x,
        finalY: event?.point?.y ?? pointPointerDownRef.current.y,
      }
    }
    pointPointerDownRef.current = null
    if (wasDragPanEnabledRef.current) map.dragPan.enable()
    wasDragPanEnabledRef.current = false
    const pointIndex = isDrawingPathRef.current && event?.point
      ? getDrawingPointIndex(map, event.point)
      : null
    map.getCanvas().style.cursor = pointIndex !== null
      ? 'grab'
      : isDrawingPathRef.current
        ? 'crosshair'
        : ''
    if (wasMoved) onFinishMovingDrawingPointRef.current?.()
  }, [])

  useEffect(() => {
    styleLoadedRef.current = false
    setWorkerUrl(MapLibreWorker)
    if (isNativeApp) registerOfflineMapProtocol()

    const map = new MapLibreMap({
      container: containerRef.current,
      center: FRANCE_CENTER,
      zoom: FRANCE_ZOOM,
      maxZoom: 19,
      pitch: 0,
      dragRotate: true,
      style: buildStyle(),
    })
    map.addControl(new GeolocationControl(), 'bottom-right')
    map.addControl(new NavigationControl(), 'bottom-right')
    mapRef.current = map
    map.on('moveend', () => {
      const { lng, lat } = map.getCenter()
      onViewChangeRef.current?.({ center: [lng, lat], zoom: map.getZoom() })
    })

    const canvasContainer = map.getCanvasContainer()
    const handleTrackpadRotation = (event) => {
      if (!event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return

      const delta =
        Math.abs(event.deltaX) >= Math.abs(event.deltaY)
          ? event.deltaX
          : event.deltaY
      if (delta === 0) return

      event.preventDefault()
      event.stopPropagation()

      const deltaScale =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 40
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? map.getCanvas().clientHeight
            : 1
      map.setBearing(
        map.getBearing() + delta * deltaScale * TRACKPAD_ROTATION_RATE,
      )
    }
    canvasContainer.addEventListener('wheel', handleTrackpadRotation, {
      capture: true,
      passive: false,
    })

    map.on('load', () => {
      styleLoadedRef.current = true
      const selected = selectedRef.current
      Object.keys(baseLayers).forEach((key) => {
        map.setLayoutProperty(
          key,
          'visibility',
          key === selected ? 'visible' : 'none',
        )
      })
      Object.keys(overlayLayers).forEach((key) => {
        map.setLayoutProperty(
          key,
          'visibility',
          activeOverlaysRef.current.includes(key) ? 'visible' : 'none',
        )
        if (overlayLayers[key].labelLayer) {
          map.setLayoutProperty(
            `${key}-label`,
            'visibility',
            activeOverlaysRef.current.includes(key) ? 'visible' : 'none',
          )
        }
      })
      map.setLayoutProperty(
        GR_HIGHLIGHT_LAYER_ID,
        'visibility',
        activeOverlaysRef.current.includes('grRoutes') ? 'visible' : 'none',
      )
      if (!activeOverlaysRef.current.includes('grRoutes')) {
        map.setFilter(GR_HIGHLIGHT_LAYER_ID, ['==', ['get', 'id'], -1])
      }
      if (isNativeApp) {
        map.addSource(OFFLINE_COVERAGE_SOURCE_ID, {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        })
        map.addLayer({
          id: OFFLINE_COVERAGE_LAYER_ID,
          type: 'line',
          source: OFFLINE_COVERAGE_SOURCE_ID,
          paint: { 'line-color': '#0b57d0', 'line-width': 3 },
          layout: { 'line-join': 'round' },
        })
      }
      map.addSource(TRACK_SOURCE_ID, {
        type: 'geojson',
        data: getTrackFeatureCollection(tracksRef.current),
      })
      map.addLayer({
        id: TRACK_CASING_LAYER_ID,
        type: 'line',
        source: TRACK_SOURCE_ID,
        paint: {
          'line-color': '#ffffff',
          'line-width': 7,
          'line-opacity': 0.9,
        },
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
      })
      map.addLayer({
        id: TRACK_LAYER_ID,
        type: 'line',
        source: TRACK_SOURCE_ID,
        paint: {
          'line-color': ['coalesce', ['get', 'color'], '#d12f2f'],
          'line-width': 4,
          'line-opacity': 0.95,
        },
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
      })
      map.addImage(DIRECTION_ARROW_IMAGE_ID, createDirectionArrowImage(), {
        pixelRatio: 2,
      })
      map.addLayer({
        id: TRACK_DIRECTION_LAYER_ID,
        type: 'symbol',
        source: TRACK_SOURCE_ID,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 90,
          'icon-image': DIRECTION_ARROW_IMAGE_ID,
          'icon-size': 0.9,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'icon-pitch-alignment': 'map',
          'icon-rotation-alignment': 'map',
        },
      })
      map.addSource(HOVERED_POINT_SOURCE_ID, {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: [],
        },
      })
      map.addLayer({
        id: HOVERED_POINT_LAYER_ID,
        type: 'circle',
        source: HOVERED_POINT_SOURCE_ID,
        paint: {
          'circle-radius': 8,
          'circle-color': ['coalesce', ['get', 'color'], '#d12f2f'],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 3,
        },
      })
      map.addImage(START_FLAG_IMAGE_ID, createFlagImage('start'), {
        pixelRatio: 2,
      })
      map.addImage(END_FLAG_IMAGE_ID, createFlagImage('end'), {
        pixelRatio: 2,
      })
      map.addSource(TRACK_FLAG_SOURCE_ID, {
        type: 'geojson',
        data: getTrackFlagFeatureCollection(selectedTrackRef.current),
      })
      map.addLayer({
        id: TRACK_FLAG_LAYER_ID,
        type: 'symbol',
        source: TRACK_FLAG_SOURCE_ID,
        layout: {
          'icon-image': [
            'match',
            ['get', 'endpoint'],
            'start',
            START_FLAG_IMAGE_ID,
            END_FLAG_IMAGE_ID,
          ],
          'icon-anchor': 'bottom',
          'icon-size': 1.2,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'icon-pitch-alignment': 'viewport',
          'icon-rotation-alignment': 'viewport',
        },
      })
      map.addSource(DRAWING_LINE_SOURCE_ID, {
        type: 'geojson',
        data: getDrawingFeatureCollections([], [], false).line,
      })
      map.addLayer({
        id: DRAWING_LINE_LAYER_ID,
        type: 'line',
        source: DRAWING_LINE_SOURCE_ID,
        paint: {
          'line-color': '#218c55',
          'line-width': 4,
          'line-opacity': 0.95,
        },
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
      })
      map.addLayer({
        id: DRAWING_DIRECTION_LAYER_ID,
        type: 'symbol',
        source: DRAWING_LINE_SOURCE_ID,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 90,
          'icon-image': DIRECTION_ARROW_IMAGE_ID,
          'icon-size': 0.9,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'icon-pitch-alignment': 'map',
          'icon-rotation-alignment': 'map',
        },
      })
      map.addSource(DRAWING_POINTS_SOURCE_ID, {
        type: 'geojson',
        data: getDrawingFeatureCollections([], [], false).waypoints,
      })
      map.addLayer({
        id: DRAWING_POINTS_LAYER_ID,
        type: 'circle',
        source: DRAWING_POINTS_SOURCE_ID,
        paint: {
          'circle-radius': 9,
          'circle-color': '#218c55',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
        },
      })
      map.addSource(DRAWING_START_SOURCE_ID, {
        type: 'geojson',
        data: getDrawingFeatureCollections([], [], false).start,
      })
      map.addLayer({
        id: DRAWING_START_LAYER_ID,
        type: 'symbol',
        source: DRAWING_START_SOURCE_ID,
        layout: {
          'icon-image': START_FLAG_IMAGE_ID,
          'icon-anchor': 'bottom',
          'icon-size': 1.2,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'icon-pitch-alignment': 'viewport',
          'icon-rotation-alignment': 'viewport',
        },
      })
      applyTerrain(is3dEnabledRef.current)
      setIsMapReady(true)
    })

    map.on('zoom', handleZoom)
    map.on('click', handleDrawingMapClick)
    map.on('mousedown', handleDrawingPointMouseDown)
    map.on('mousemove', handleDrawingMapMove)
    map.on('mouseup', handleDrawingPointMouseUp)
    const grPopup = new Popup({
      closeButton: true,
      closeOnClick: true,
      maxWidth: '300px',
    })
    grPopup.on('close', () => {
      map.setFilter(GR_HIGHLIGHT_LAYER_ID, ['==', ['get', 'id'], -1])
    })
    const handleGrClick = (event) => {
      if (!activeOverlaysRef.current.includes('grRoutes')) return
      const { x, y } = event.point
      const features = map.queryRenderedFeatures(
        GR_CLICK_TOLERANCE
          ? [
              [x - GR_CLICK_TOLERANCE, y - GR_CLICK_TOLERANCE],
              [x + GR_CLICK_TOLERANCE, y + GR_CLICK_TOLERANCE],
            ]
          : event.point,
        { layers: ['grRoutes'] },
      )
      const properties = features[0]?.properties
      if (!properties) return
      map.setFilter(GR_HIGHLIGHT_LAYER_ID, [
        '==',
        ['get', 'id'],
        Number(properties.id),
      ])
      map.setLayoutProperty(GR_HIGHLIGHT_LAYER_ID, 'visibility', 'visible')

      const distance =
        Number.parseFloat(properties.distance) ||
        Number.parseFloat(properties.calculatedDistance)
      const title = [properties.ref, properties.name]
        .filter(Boolean)
        .filter((value, index, values) => values.indexOf(value) === index)
        .join(' — ')
      const content = document.createElement('div')
      content.className = 'gr-route-popup'

      const heading = document.createElement('h3')
      heading.textContent = title || 'Sentier de grande randonnée'
      content.append(heading)

      const rows = [
        ['Distance', Number.isFinite(distance) ? `${distance.toFixed(1)} km` : null],
        ['Gestionnaire', properties.operator],
        [
          'Mise à jour OSM',
          properties.updatedAt
            ? new Date(properties.updatedAt).toLocaleDateString('fr-FR')
            : null,
        ],
      ].filter(([, value]) => value)
      rows.forEach(([label, value]) => {
        const row = document.createElement('div')
        const labelElement = document.createElement('span')
        const valueElement = document.createElement('strong')
        labelElement.textContent = label
        valueElement.textContent = value
        row.append(labelElement, valueElement)
        content.append(row)
      })

      const source = document.createElement('small')
      source.textContent = 'OpenStreetMap · données ODbL'
      content.append(source)
      grPopup.setLngLat(event.lngLat).setDOMContent(content).addTo(map)
    }
    const handleGrMouseMove = (event) => {
      if (
        isDrawingPathRef.current ||
        !activeOverlaysRef.current.includes('grRoutes')
      ) return
      const hasRoute = map
        .queryRenderedFeatures(event.point, { layers: ['grRoutes'] })
        .length > 0
      map.getCanvas().style.cursor = hasRoute ? 'pointer' : ''
    }
    map.on('click', handleGrClick)
    map.on('mousemove', handleGrMouseMove)
    const handleWindowMouseUp = () => {
      if (draggingPointIndexRef.current !== null) {
        handleDrawingPointMouseUp()
      }
    }
    window.addEventListener('mouseup', handleWindowMouseUp)

    return () => {
      styleLoadedRef.current = false
      if (pendingLineClickRef.current) {
        window.clearTimeout(pendingLineClickRef.current.timer)
        pendingLineClickRef.current = null
      }
      map.off('zoom', handleZoom)
      map.off('click', handleDrawingMapClick)
      map.off('mousedown', handleDrawingPointMouseDown)
      map.off('mousemove', handleDrawingMapMove)
      map.off('mouseup', handleDrawingPointMouseUp)
      map.off('click', handleGrClick)
      map.off('mousemove', handleGrMouseMove)
      grPopup.remove()
      window.removeEventListener('mouseup', handleWindowMouseUp)
      canvasContainer.removeEventListener('wheel', handleTrackpadRotation, true)
      map.remove()
    }
  }, [
    applyTerrain,
    handleDrawingMapClick,
    handleDrawingMapMove,
    handleDrawingPointMouseDown,
    handleDrawingPointMouseUp,
    handleZoom,
  ])

  useEffect(() => {
    const map = mapRef.current
    const frame = offlineSelectionRef.current
    if (!map || !frame || !selectingOfflineMap) return
    const updateBounds = () => {
      const mapRect = map.getContainer().getBoundingClientRect()
      const rect = frame.getBoundingClientRect()
      const corners = [
        [rect.left - mapRect.left, rect.top - mapRect.top],
        [rect.right - mapRect.left, rect.top - mapRect.top],
        [rect.right - mapRect.left, rect.bottom - mapRect.top],
        [rect.left - mapRect.left, rect.bottom - mapRect.top],
      ].map((point) => map.unproject(point))
      onOfflineBoundsChange({
        west: Math.min(...corners.map((corner) => corner.lng)),
        east: Math.max(...corners.map((corner) => corner.lng)),
        south: Math.min(...corners.map((corner) => corner.lat)),
        north: Math.max(...corners.map((corner) => corner.lat)),
        polygon: corners.map((corner) => [corner.lng, corner.lat]),
      })
    }
    map.on('move', updateBounds)
    map.on('resize', updateBounds)
    const observer = new ResizeObserver(updateBounds)
    observer.observe(frame)
    updateBounds()
    return () => {
      observer.disconnect()
      map.off('move', updateBounds)
      map.off('resize', updateBounds)
    }
  }, [selectingOfflineMap, onOfflineBoundsChange, isMapReady])

  useEffect(() => {
    if (!isNativeApp || !isMapReady || !offlineMapsVersion) return
    mapRef.current?.getSource('plan')?.setTiles([OFFLINE_TILE_URL])
  }, [offlineMapsVersion, isMapReady])

  useEffect(() => {
    if (!isNativeApp || !isMapReady) return
    let active = true
    getOfflineMapCoverage().then(
      (coverage) => {
        if (active) mapRef.current?.getSource(OFFLINE_COVERAGE_SOURCE_ID)?.setData(coverage)
      },
      (error) => console.error('Impossible de charger les contours des cartes hors ligne.', error),
    )
    return () => { active = false }
  }, [offlineMapsVersion, isMapReady])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleLoadedRef.current) return

    const selected = selectedRef.current
    Object.keys(baseLayers).forEach((key) => {
      map.setLayoutProperty(
        key,
        'visibility',
        key === selected ? 'visible' : 'none',
      )
    })
  }, [selected])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleLoadedRef.current) return

    Object.keys(overlayLayers).forEach((key) => {
      map.setLayoutProperty(
        key,
        'visibility',
        activeOverlays.includes(key) ? 'visible' : 'none',
      )
      if (overlayLayers[key].labelLayer) {
        map.setLayoutProperty(
          `${key}-label`,
          'visibility',
          activeOverlays.includes(key) ? 'visible' : 'none',
        )
      }
    })
  }, [activeOverlays])

  useEffect(() => {
    const map = mapRef.current
    if (!isMapReady || !map || !styleLoadedRef.current) return

    if (!is3dEnabled && isDrawingPath) {
      map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration: 1 })
      map.easeTo({ pitch: 0, duration: 500 })
      return
    }

    applyTerrain(is3dEnabled)
  }, [applyTerrain, is3dEnabled, isDrawingPath, isMapReady])

  useEffect(() => {
    const map = mapRef.current
    if (!is3dEnabled || !map || !styleLoadedRef.current) return

    const exaggeration =
      getExaggerationFromZoom(map.getZoom()) * elevationFactor
    currentExaggerationRef.current = exaggeration
    map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration })
  }, [elevationFactor, is3dEnabled])

  useEffect(() => {
    if (!isMapReady) return
    const source = mapRef.current?.getSource(TRACK_SOURCE_ID)
    source?.setData(getTrackFeatureCollection(tracks))
  }, [isMapReady, tracks])

  useEffect(() => {
    if (!isMapReady) return
    const map = mapRef.current
    if (!map) return

    const featureCollections = getDrawingFeatureCollections(
      drawingPoints,
      drawingRoute,
      isDrawingPath,
    )
    map.getSource(DRAWING_LINE_SOURCE_ID)?.setData(featureCollections.line)
    map.getSource(DRAWING_POINTS_SOURCE_ID)?.setData(
      featureCollections.waypoints,
    )
    map.getSource(DRAWING_START_SOURCE_ID)?.setData(featureCollections.start)
  }, [drawingPoints, drawingRoute, isDrawingPath, isMapReady])

  useEffect(() => {
    const cancelRoute = () => {
      if (!routeAbortRef.current) return
      routeCalculationIdRef.current += 1
      routeAbortRef.current.abort()
    }
    window.addEventListener('trace-route-cancel', cancelRoute)
    return () => window.removeEventListener('trace-route-cancel', cancelRoute)
  }, [])

  useEffect(() => {
    const calculationId = ++routeCalculationIdRef.current
    if (!isMapReady) return

    if (!isDrawingPath || !drawingRouteCommand.shouldRoute || !isAppVisible) {
      onRouteLoadingChangeRef.current?.(false)
      return
    }

    const currentPoints = drawingPointsRef.current
    if (currentPoints.length < 2) {
      onDrawingRouteChangeRef.current?.(currentPoints)
      onDrawingErrorRef.current?.('')
      onRouteLoadingChangeRef.current?.(false)
      onRouteFinishedRef.current?.()
      return
    }

    if (!hasRoadLeg(drawingModesRef.current, currentPoints.length)) {
      onDrawingErrorRef.current?.('')
      onRouteLoadingChangeRef.current?.(false)
      try {
        const map = mapRef.current
        if (!map) throw new Error('La carte n’est pas disponible.')
        const exaggeration = is3dEnabledRef.current
          ? currentExaggerationRef.current
          : 1
        onDrawingRouteChangeRef.current?.(
          getDrawingRouteWithElevations(
            map,
            currentPoints.map(([longitude, latitude, elevation]) => [
              longitude,
              latitude,
              elevation,
            ]),
            currentPoints,
            exaggeration,
          ),
        )
      } catch (error) {
        onDrawingRouteChangeRef.current?.([])
        onDrawingErrorRef.current?.(
          `Impossible de tracer la ligne droite. ${
            error instanceof Error
              ? error.message
              : 'Une erreur inconnue est survenue.'
          }`,
        )
      }
      onRouteFinishedRef.current?.()
      return
    }

    const controller = new AbortController()
    routeAbortRef.current = controller
    onRouteLoadingChangeRef.current?.(true)
    const debounceTimer = window.setTimeout(async () => {
      if (calculationId !== routeCalculationIdRef.current) return
      onDrawingRouteChangeRef.current?.([])
      onDrawingErrorRef.current?.('')
      const timeout = !isNativeApp && window.setTimeout(
        () =>
          controller.abort(
            new DOMException('The route calculation timed out.', 'TimeoutError'),
          ),
        DRAWING_ROUTE_TIMEOUT_MS,
      )

      try {
        const routeCoordinates = await calculateRoute(
          currentPoints,
          drawingModesRef.current,
          controller.signal,
        )
        if (
          controller.signal.aborted ||
          calculationId !== routeCalculationIdRef.current
        ) {
          return
        }

        const map = mapRef.current
        if (!map) throw new Error('La carte n’est pas disponible.')
        const exaggeration = is3dEnabledRef.current
          ? currentExaggerationRef.current
          : 1
        const elevatedRoute = getDrawingRouteWithElevations(
          map,
          routeCoordinates,
          currentPoints,
          exaggeration,
        )
        onDrawingRouteChangeRef.current?.(elevatedRoute)
      } catch (error) {
        if (calculationId !== routeCalculationIdRef.current) return
        if (
          controller.signal.aborted &&
          controller.signal.reason?.name !== 'TimeoutError'
        ) {
          return
        }

        onDrawingRouteChangeRef.current?.([])
        onDrawingErrorRef.current?.(
          controller.signal.reason?.name === 'TimeoutError'
            ? 'Le calcul de l’itinéraire a expiré. Modifiez le parcours pour réessayer.'
            : `Impossible de calculer l’itinéraire pédestre. ${
                error instanceof Error
                  ? error.message
                  : 'Une erreur inconnue est survenue.'
              }`,
        )
      } finally {
        window.clearTimeout(timeout)
        if (calculationId === routeCalculationIdRef.current) {
          onRouteLoadingChangeRef.current?.(false)
          if (!controller.signal.aborted || controller.signal.reason?.name === 'TimeoutError') {
            onRouteFinishedRef.current?.()
          }
        }
      }
    }, DRAWING_ROUTE_DEBOUNCE_MS)

    return () => {
      window.clearTimeout(debounceTimer)
      controller.abort()
      if (routeAbortRef.current === controller) routeAbortRef.current = null
    }
  }, [
    drawingRouteCommand.id,
    drawingRouteCommand.shouldRoute,
    isDrawingPath,
    isAppVisible,
    isMapReady,
  ])

  useEffect(() => {
    const map = mapRef.current
    if (!isMapReady || !map) return

    if (isDrawingPath) {
      map.doubleClickZoom.disable()
      return
    }

    map.doubleClickZoom.enable()
    if (pendingLineClickRef.current) {
      window.clearTimeout(pendingLineClickRef.current.timer)
      pendingLineClickRef.current = null
    }

    if (draggingPointIndexRef.current !== null) {
      draggingPointIndexRef.current = null
      pointPointerDownRef.current = null
      if (wasDragPanEnabledRef.current) map.dragPan.enable()
      wasDragPanEnabledRef.current = false
    }
    map.getCanvas().style.cursor = ''
  }, [isDrawingPath, isMapReady])

  useEffect(() => {
    if (!isMapReady) return
    const source = mapRef.current?.getSource(HOVERED_POINT_SOURCE_ID)
    source?.setData({
      type: 'FeatureCollection',
      features: hoveredPoint
        ? [
            {
              type: 'Feature',
              properties: {
                color: selectedTrack?.color ?? '#d12f2f',
              },
              geometry: {
                type: 'Point',
                coordinates: hoveredPoint,
              },
            },
          ]
        : [],
    })
  }, [hoveredPoint, isMapReady, selectedTrack?.color])

  useEffect(() => {
    if (!isMapReady) return

    const map = mapRef.current
    map?.getSource(TRACK_FLAG_SOURCE_ID)?.setData(
      getTrackFlagFeatureCollection(selectedTrack),
    )
  }, [isMapReady, selectedTrack])

  useEffect(() => {
    if (!restoreView) return
    mapRef.current?.jumpTo({ center: restoreView.center, zoom: restoreView.zoom })
  }, [restoreView])

  useEffect(() => {
    if (!isMapReady || !centerTarget) return
    const map = mapRef.current
    if (!map) return

    const bounds = new LngLatBounds()
    const fileIds = new Set(centerTarget.fileIds)
    tracks
      .filter((track) => fileIds.has(track.fileId))
      .flatMap((track) => track.geojson.features)
      .forEach((feature) => {
        feature.geometry.coordinates.forEach((position) => {
          bounds.extend([position[0], position[1]])
        })
      })

    if (bounds.isEmpty()) return

    const southWest = bounds.getSouthWest()
    const northEast = bounds.getNorthEast()
    if (southWest.lng === northEast.lng) {
      bounds.extend([southWest.lng + 0.0001, southWest.lat])
    }
    if (southWest.lat === northEast.lat) {
      bounds.extend([southWest.lng, southWest.lat + 0.0001])
    }

    map.fitBounds(bounds, {
      padding: centerTarget.reserveProfileSpace
        ? {
            top: 48,
            right: 48,
            bottom: Math.min(300, map.getContainer().clientHeight * 0.45),
            left: 48,
          }
        : 48,
      maxZoom: 15,
      duration: 1000,
    })
  }, [centerTarget, isMapReady, tracks])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !searchTarget) return

    map.flyTo({
      center: searchTarget.coordinates,
      zoom: 13,
      duration: 1500,
    })
  }, [searchTarget])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !offlineMapTarget) return
    const { west, east, south, north } = offlineMapTarget
    map.fitBounds([[west, south], [east, north]], { padding: 48, maxZoom: OFFLINE_MAX_ZOOM })
  }, [offlineMapTarget])

  return (
    <>
      <div
        ref={containerRef}
        className="map"
        aria-label="Carte interactive de la France"
      />
      {selectingOfflineMap && (
        <div
          ref={offlineSelectionRef}
          className="offline-map-selection-frame"
          style={{ '--offline-selection-bottom': `${offlineSelectionControlsHeight + 24}px` }}
          aria-hidden="true"
        />
      )}
    </>
  )
}
