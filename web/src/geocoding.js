const REQUEST_INTERVAL_MS = 1_000
export const SEARCH_TIMEOUT_MS = 15_000
export const SEARCH_PROBE_TIMEOUT_MS = 5_000
export const SEARCH_RECHECK_MS = 3_000
export const GEOCODING_URL = 'https://data.geopf.fr/geocodage/search'

let lastRequestStartedAt = 0
let queue = Promise.resolve()

export function watchSearchConnectivity(onChange, native = false) {
  if (native) {
    let active = true
    let online = false
    let generation = 0
    const report = (nextOnline) => {
      if (!active || nextOnline === online) return
      online = nextOnline
      onChange(online)
    }
    const onStatus = (event) => {
      if (typeof event.online !== 'boolean') {
        console.error('Invalid Android connectivity event')
        return
      }
      generation += 1
      report(event.online)
    }
    const refresh = async () => {
      const currentGeneration = ++generation
      try {
        const status = await window.Capacitor.nativePromise('Connectivity', 'getStatus', {})
        if (typeof status?.online !== 'boolean') throw new Error('Invalid Android connectivity status')
        if (active && generation === currentGeneration) report(status.online)
      } catch (error) {
        if (active && generation === currentGeneration) {
          console.error('Unable to check Android connectivity', error)
          report(false)
        }
      }
    }
    window.addEventListener('trace-network-status', onStatus)
    window.addEventListener('trace-app-resume', refresh)
    const timer = window.setInterval(refresh, 1_000)
    onChange(false)
    refresh()
    return () => {
      active = false
      window.removeEventListener('trace-network-status', onStatus)
      window.removeEventListener('trace-app-resume', refresh)
      window.clearInterval(timer)
    }
  }

  let online = navigator.onLine
  const report = (nextOnline) => {
    online = nextOnline
    onChange(nextOnline)
  }
  const onOnline = () => report(true)
  const onOffline = () => report(false)
  const checkConnection = () => {
    if (navigator.onLine !== online) report(navigator.onLine)
  }
  window.addEventListener('online', onOnline)
  window.addEventListener('offline', onOffline)
  window.addEventListener('trace-app-resume', checkConnection)
  const timer = window.setInterval(checkConnection, 1_000)
  report(online)
  return () => {
    window.removeEventListener('online', onOnline)
    window.removeEventListener('offline', onOffline)
    window.removeEventListener('trace-app-resume', checkConnection)
    window.clearInterval(timer)
  }
}

export function searchPlaces(term, signal) {
  const request = queue.then(async () => {
    const delay = Math.max(0, lastRequestStartedAt + REQUEST_INTERVAL_MS - Date.now())
    if (delay) {
      await new Promise((resolve, reject) => {
        if (signal.aborted) {
          reject(signal.reason)
          return
        }
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', abort)
          resolve()
        }, delay)
        const abort = () => {
          clearTimeout(timer)
          reject(signal.reason)
        }
        signal.addEventListener('abort', abort, { once: true })
      })
    }
    if (signal.aborted) throw signal.reason
    lastRequestStartedAt = Date.now()
    const url = `${GEOCODING_URL}?q=${encodeURIComponent(term)}&limit=5`
    const response = await fetch(url, { signal })
    if (!response.ok) throw new Error(`Geocoding request failed (${response.status})`)
    const data = await response.json()
    if (signal.aborted) throw signal.reason
    if (!Array.isArray(data.features)) {
      throw new Error('Geocoding response did not contain features')
    }
    return data.features
  })
  queue = request.catch(() => {})
  return request
}
