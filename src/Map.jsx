import { useEffect, useRef, useCallback, useState } from 'react'
import { Map as MapLibreMap, NavigationControl, setWorkerUrl } from 'maplibre-gl'
import MapLibreWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { baseLayers, terrainSource, TERRAIN_SOURCE_ID } from './layers.js'

const FRANCE_CENTER = [2.453485, 46.603354]
const FRANCE_ZOOM = 6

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
    terrain: { source: TERRAIN_SOURCE_ID, exaggeration: 1 },
  }
}

function getExaggerationFromZoom(zoom) {
  if (zoom < 8) return 1.0
  if (zoom < 12) return 1.5
  return 2.0
}

export default function Map({ selected }) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const selectedRef = useRef(selected)
  const styleLoadedRef = useRef(false)
  const currentExaggerationRef = useRef(1)
  
  selectedRef.current = selected

  const handleZoom = useCallback(() => {
    const map = mapRef.current
    if (!map || !styleLoadedRef.current) return
    
    const zoom = map.getZoom()
    const newExaggeration = getExaggerationFromZoom(zoom)
    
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
      pitch: 45,
      style: buildStyle(),
    })
    map.addControl(new NavigationControl(), 'bottom-right')
    mapRef.current = map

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
    })

    map.on('zoom', handleZoom)

    return () => {
      map.off('zoom', handleZoom)
      map.remove()
    }
  }, [])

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

  return (
    <div
      ref={containerRef}
      className="map"
      aria-label="Carte interactive de la France"
    />
  )
}
