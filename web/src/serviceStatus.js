import { useEffect, useState } from 'react'
import { baseLayers, overlayLayers } from './layers.js'

const RECHECK_INTERVAL_MS = 60_000
const PROBE_TIMEOUT_MS = 8_000

// A tile near Lyon, inside the coverage and zoom range of every remote layer.
const PROBE_VALUES = {
  '{z}': '11',
  '{x}': '1051',
  '{y}': '730',
  '{bbox-epsg-3857}': '528330,5731400,548330,5751400',
}

const probeUrls = Object.fromEntries(
  Object.entries({ ...baseLayers, ...overlayLayers })
    .filter(([, layer]) => layer.source.tiles)
    .map(([key, layer]) => [
      key,
      Object.entries(PROBE_VALUES).reduce(
        (url, [placeholder, value]) => url.replace(placeholder, value),
        layer.source.tiles[0],
      ),
    ]),
)

async function isServiceAvailable(url) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
  try {
    const response = await fetch(url, { signal: controller.signal })
    // WMS answers errors with an XML body and a 200 status.
    return (
      response.ok &&
      (response.headers.get('content-type') ?? '').startsWith('image/')
    )
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

// Each remote layer is checked independently, so a slow or failing service
// never delays the others. Unavailable layers are re-checked every minute.
// Returns the set of unavailable layer keys.
export function useUnavailableLayers() {
  const [unavailable, setUnavailable] = useState(() => new Set())

  useEffect(() => {
    let active = true
    const timers = new Set()

    const setLayerState = (key, isUnavailable) =>
      setUnavailable((current) => {
        if (current.has(key) === isUnavailable) return current
        const next = new Set(current)
        if (isUnavailable) next.add(key)
        else next.delete(key)
        return next
      })

    const check = async (key) => {
      const isAvailable = await isServiceAvailable(probeUrls[key])
      if (!active) return
      setLayerState(key, !isAvailable)
      if (!isAvailable) {
        const timer = setTimeout(() => {
          timers.delete(timer)
          check(key)
        }, RECHECK_INTERVAL_MS)
        timers.add(timer)
      }
    }

    Object.keys(probeUrls).forEach(check)
    return () => {
      active = false
      timers.forEach(clearTimeout)
    }
  }, [])

  return unavailable
}
