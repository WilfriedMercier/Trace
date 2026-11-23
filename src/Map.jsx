import { useEffect, useRef, useCallback, useState } from 'react'
import { Map as MapLibreMap, NavigationControl, setWorkerUrl } from 'maplibre-gl'
import MapLibreWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { baseLayers, terrainSource, TERRAIN_SOURCE_ID } from './layers.js'

const FRANCE_CENTER = [2.453485, 46.603354]
const FRANCE_ZOOM = 6
const TRACKPAD_ROTATION_RATE = 0.15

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
}) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const selectedRef = useRef(selected)
  const is3dEnabledRef = useRef(is3dEnabled)
  const elevationFactorRef = useRef(elevationFactor)
  const styleLoadedRef = useRef(false)
  const currentExaggerationRef = useRef(1)
  
  selectedRef.current = selected
  is3dEnabledRef.current = is3dEnabled
  elevationFactorRef.current = elevationFactor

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
      applyTerrain(is3dEnabledRef.current)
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
