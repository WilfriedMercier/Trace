import { useEffect, useRef, useCallback, useState } from 'react'
import { Map as MapLibreMap, NavigationControl } from 'maplibre-gl'
import { baseLayers, terrainSource } from './layers.js'

const FRANCE_CENTER = [2.453485, 46.603354]
const FRANCE_ZOOM = 6
const TERRAIN_SOURCE_ID = 'terrain'

function buildStyle(includeTerrain = false) {
  const entries = Object.entries(baseLayers)
  const sources = Object.fromEntries(entries.map(([key, layer]) => [key, layer.source]))
  
  if (includeTerrain) {
    sources[TERRAIN_SOURCE_ID] = terrainSource
  }
  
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
    terrain: includeTerrain ? { source: TERRAIN_SOURCE_ID } : undefined,
  }
}

function getExaggerationFromZoom(zoom) {
  if (zoom < 8) return 1.0
  if (zoom < 12) return 1.5
  return 2.0
}

export default function Map({ selected, is3dEnabled }) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const selectedRef = useRef(selected)
  const is3dEnabledRef = useRef(is3dEnabled)
  const [currentExaggeration, setCurrentExaggeration] = useState(1.5)
  
  selectedRef.current = selected
  is3dEnabledRef.current = is3dEnabled

  const handleZoom = useCallback(() => {
    const map = mapRef.current
    if (!map || !is3dEnabledRef.current) return
    
    const zoom = map.getZoom()
    const newExaggeration = getExaggerationFromZoom(zoom)
    
    if (newExaggeration !== currentExaggeration) {
      setCurrentExaggeration(newExaggeration)
      map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration: newExaggeration })
    }
  }, [currentExaggeration])

  useEffect(() => {
    const map = new MapLibreMap({
      container: containerRef.current,
      center: FRANCE_CENTER,
      zoom: FRANCE_ZOOM,
      maxZoom: 19,
      pitch: is3dEnabled ? 45 : 0,
      style: buildStyle(is3dEnabled),
    })
    map.addControl(new NavigationControl(), 'bottom-right')
    mapRef.current = map

    map.on('load', () => {
      const selected = selectedRef.current
      Object.keys(baseLayers).forEach((key) => {
        map.setLayoutProperty(
          key,
          'visibility',
          key === selected ? 'visible' : 'none',
        )
      })
      
      if (is3dEnabled) {
        map.addSource(TERRAIN_SOURCE_ID, terrainSource)
        const zoom = map.getZoom()
        const exaggeration = getExaggerationFromZoom(zoom)
        setCurrentExaggeration(exaggeration)
        map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration })
      }
    })

    map.on('zoom', handleZoom)

    return () => {
      map.off('zoom', handleZoom)
      map.remove()
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const applyLayerVisibility = () =>
      Object.keys(baseLayers).forEach((key) => {
        map.setLayoutProperty(
          key,
          'visibility',
          key === selected ? 'visible' : 'none',
        )
      })

    if (map.isStyleLoaded()) applyLayerVisibility()
    else map.once('load', applyLayerVisibility)
  }, [selected])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    if (is3dEnabled) {
      if (!map.getSource(TERRAIN_SOURCE_ID)) {
        map.addSource(TERRAIN_SOURCE_ID, terrainSource)
      }
      const zoom = map.getZoom()
      const exaggeration = getExaggerationFromZoom(zoom)
      setCurrentExaggeration(exaggeration)
      map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration })
      map.easeTo({ pitch: 45, duration: 1000 })
    } else {
      map.setTerrain(null)
      map.easeTo({ pitch: 0, duration: 1000 })
    }
  }, [is3dEnabled])

  return (
    <div
      ref={containerRef}
      className="map"
      aria-label="Carte interactive de la France"
    />
  )
}
