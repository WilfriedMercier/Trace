import { useEffect, useRef } from 'react'
import L from 'leaflet'

const FRANCE_CENTER = [46.603354, 2.453485]
const FRANCE_ZOOM = 6

export default function Map({ layer, onMap }) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const tileLayerRef = useRef(null)
  const onMapRef = useRef(onMap)
  onMapRef.current = onMap

  useEffect(() => {
    const map = L.map(containerRef.current, {
      center: FRANCE_CENTER,
      zoom: FRANCE_ZOOM,
      zoomControl: false,
    })
    L.control.zoom({ position: 'bottomright' }).addTo(map)
    mapRef.current = map
    onMapRef.current?.(map)

    return () => {
      map.remove()
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !layer) return

    tileLayerRef.current?.remove()
    tileLayerRef.current = L.tileLayer(layer.url, {
      attribution: layer.attribution,
      maxZoom: 19,
    }).addTo(map)
  }, [layer])

  return (
    <div
      ref={containerRef}
      className="map"
      aria-label="Carte interactive de la France"
    />
  )
}
