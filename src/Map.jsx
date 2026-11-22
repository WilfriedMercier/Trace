import { useEffect, useRef } from 'react'
import { Map as MapLibreMap, NavigationControl } from 'maplibre-gl'
import { baseLayers } from './layers.js'

const FRANCE_CENTER = [2.453485, 46.603354]
const FRANCE_ZOOM = 6

function buildStyle() {
  const entries = Object.entries(baseLayers)
  return {
    version: 8,
    sources: Object.fromEntries(entries.map(([key, layer]) => [key, layer.source])),
    layers: entries.map(([key], index) => ({
      id: key,
      type: 'raster',
      source: key,
      paint: {},
      layout: { visibility: index === 0 ? 'visible' : 'none' },
    })),
  }
}

export default function Map({ selected }) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const selectedRef = useRef(selected)
  selectedRef.current = selected

  useEffect(() => {
    const map = new MapLibreMap({
      container: containerRef.current,
      center: FRANCE_CENTER,
      zoom: FRANCE_ZOOM,
      maxZoom: 19,
      style: buildStyle(),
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
    })

    return () => {
      map.remove()
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const apply = () =>
      Object.keys(baseLayers).forEach((key) => {
        map.setLayoutProperty(
          key,
          'visibility',
          key === selected ? 'visible' : 'none',
        )
      })

    if (map.isStyleLoaded()) apply()
    else map.once('load', apply)
  }, [selected])

  return (
    <div
      ref={containerRef}
      className="map"
      aria-label="Carte interactive de la France"
    />
  )
}
