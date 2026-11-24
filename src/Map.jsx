import { useEffect, useRef, useCallback, useState } from 'react'
import {
  LngLatBounds,
  Map as MapLibreMap,
  NavigationControl,
  setWorkerUrl,
} from 'maplibre-gl'
import MapLibreWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { baseLayers, terrainSource, TERRAIN_SOURCE_ID } from './layers.js'

const FRANCE_CENTER = [2.453485, 46.603354]
const FRANCE_ZOOM = 6
const TRACKPAD_ROTATION_RATE = 0.15
const TRACK_SOURCE_ID = 'imported-tracks'
const TRACK_LAYER_ID = 'imported-tracks-line'
const HOVERED_POINT_SOURCE_ID = 'hovered-track-point'
const HOVERED_POINT_LAYER_ID = 'hovered-track-point-marker'

function getTrackFeatureCollection(tracks) {
  return {
    type: 'FeatureCollection',
    features: tracks.flatMap((track) =>
      track.geojson.features.map((feature) => ({
        ...feature,
        properties: {
          ...feature.properties,
          fileId: track.fileId,
        },
      })),
    ),
  }
}

function buildStyle() {
  const entries = Object.entries(baseLayers)
  const sources = Object.fromEntries(entries.map(([key, layer]) => [key, layer.source]))
  sources[TERRAIN_SOURCE_ID] = terrainSource
  
  return {
    version: 8,
    sources: sources,
    layers: entries.map(([key], index) => ({
      id: key,
      type: 'raster',
      source: key,
      paint: {},
      layout: { visibility: index === 0 ? 'visible' : 'none' },
    })),
  }
}

function getExaggerationFromZoom(zoom) {
  if (zoom < 8) return 1.0
  if (zoom < 12) return 1.5
  return 2.0
}

export default function Map({
  selected,
  is3dEnabled,
  elevationFactor,
  searchTarget,
  tracks,
  centerTarget,
  profileOpen,
  hoveredPoint,
}) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const selectedRef = useRef(selected)
  const is3dEnabledRef = useRef(is3dEnabled)
  const elevationFactorRef = useRef(elevationFactor)
  const styleLoadedRef = useRef(false)
  const currentExaggerationRef = useRef(1)
  const tracksRef = useRef(tracks)
  const [isMapReady, setIsMapReady] = useState(false)
  
  selectedRef.current = selected
  is3dEnabledRef.current = is3dEnabled
  elevationFactorRef.current = elevationFactor
  tracksRef.current = tracks

  const applyTerrain = useCallback((enabled) => {
    const map = mapRef.current
    if (!map || !styleLoadedRef.current) return

    if (enabled) {
      const exaggeration =
        getExaggerationFromZoom(map.getZoom()) * elevationFactorRef.current
      currentExaggerationRef.current = exaggeration
      map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration })
      map.easeTo({ pitch: 45, duration: 500 })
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

  useEffect(() => {
    setWorkerUrl(MapLibreWorker)

    const map = new MapLibreMap({
      container: containerRef.current,
      center: FRANCE_CENTER,
      zoom: FRANCE_ZOOM,
      maxZoom: 19,
      pitch: 0,
      dragRotate: true,
      style: buildStyle(),
    })
    map.addControl(new NavigationControl(), 'bottom-right')
    mapRef.current = map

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
      map.addSource(TRACK_SOURCE_ID, {
        type: 'geojson',
        data: getTrackFeatureCollection(tracksRef.current),
      })
      map.addLayer({
        id: TRACK_LAYER_ID,
        type: 'line',
        source: TRACK_SOURCE_ID,
        paint: {
          'line-color': '#d12f2f',
          'line-width': 4,
          'line-opacity': 0.95,
        },
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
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
          'circle-color': '#d12f2f',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 3,
        },
      })
      applyTerrain(is3dEnabledRef.current)
      setIsMapReady(true)
    })

    map.on('zoom', handleZoom)

    return () => {
      map.off('zoom', handleZoom)
      canvasContainer.removeEventListener('wheel', handleTrackpadRotation, true)
      map.remove()
    }
  }, [applyTerrain])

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
    applyTerrain(is3dEnabled)
  }, [applyTerrain, is3dEnabled])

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
    const source = mapRef.current?.getSource(HOVERED_POINT_SOURCE_ID)
    source?.setData({
      type: 'FeatureCollection',
      features: hoveredPoint
        ? [
            {
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'Point',
                coordinates: hoveredPoint,
              },
            },
          ]
        : [],
    })
  }, [hoveredPoint, isMapReady])

  useEffect(() => {
    if (!isMapReady || !centerTarget) return
    const map = mapRef.current
    if (!map) return

    const bounds = new LngLatBounds()
    tracks
      .filter((track) => track.fileId === centerTarget.fileId)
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
      padding: profileOpen
        ? {
            top: 48,
            right: 48,
            bottom: Math.min(
              300,
              map.getContainer().clientHeight * 0.45,
            ) + 32,
            left: 48,
          }
        : 48,
      maxZoom: 15,
      duration: 1000,
    })
  }, [centerTarget, isMapReady, profileOpen, tracks])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !searchTarget) return

    map.flyTo({
      center: searchTarget.coordinates,
      zoom: 13,
      duration: 1500,
    })
  }, [searchTarget])

  return (
    <div
      ref={containerRef}
      className="map"
      aria-label="Carte interactive de la France"
    />
  )
}
