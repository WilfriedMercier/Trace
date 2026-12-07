import { addProtocol } from 'maplibre-gl'
import { baseLayers } from './layers.js'

export const OFFLINE_MAX_ZOOM = 14
const PREVIOUS_OFFLINE_MAX_ZOOM = 18
const LEGACY_OFFLINE_MAX_ZOOM = 16
export const ESTIMATED_TILE_BYTES = 100 * 1024
const DOWNLOAD_INTERVAL_MS = 250
const STORAGE_RESERVE_BYTES = 50 * 1024 * 1024
const DB_NAME = 'trace-offline-maps'
const PROTOCOL = 'trace-offline'
const MAX_LATITUDE = 85.05112878
const MISSING_TILE = Symbol('missing tile')
const TRANSPARENT_TILE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII='
const tileTemplate = baseLayers.plan.source.tiles[0]
let databasePromise
let readyPromise
const activeDownloads = new Set()

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function openDatabase() {
  databasePromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      const database = request.result
      database.createObjectStore('regions', { keyPath: 'id' })
      const tiles = database.createObjectStore('tiles', {
        keyPath: ['regionId', 'z', 'x', 'y'],
      })
      tiles.createIndex('position', ['z', 'x', 'y'])
      tiles.createIndex('region', 'regionId')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return databasePromise
}

async function transaction(stores, mode, action) {
  const database = await openDatabase()
  const tx = database.transaction(stores, mode)
  const complete = new Promise((resolve, reject) => {
    tx.oncomplete = resolve
    tx.onabort = () => reject(tx.error ?? new Error('Transaction annulée.'))
    tx.onerror = () => reject(tx.error)
  })
  const [result] = await Promise.all([
    Promise.resolve().then(() => action(tx)),
    complete,
  ])
  return result
}

async function deleteRegionData(id) {
  await transaction(['regions', 'tiles'], 'readwrite', (tx) => {
    tx.objectStore('regions').delete(id)
    const request = tx.objectStore('tiles').index('region').openKeyCursor(IDBKeyRange.only(id))
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) return
      tx.objectStore('tiles').delete(cursor.primaryKey)
      cursor.continue()
    }
  })
}

async function initialize() {
  readyPromise ??= openDatabase()
  return readyPromise
}

async function normalizeRegion(region) {
  if (region.status === 'ready' || Number.isInteger(region.completedTiles)) return region
  return transaction(['regions', 'tiles'], 'readwrite', async (tx) => {
    const store = tx.objectStore('regions')
    const current = await requestResult(store.get(region.id))
    if (!current) throw new Error('La carte a été supprimée.')
    if (current.status === 'ready' || Number.isInteger(current.completedTiles)) return current
    const maxZoom = [OFFLINE_MAX_ZOOM, LEGACY_OFFLINE_MAX_ZOOM, PREVIOUS_OFFLINE_MAX_ZOOM]
      .find((zoom) => current.tileCount === getTilePlan(current.bounds, zoom).count) ?? PREVIOUS_OFFLINE_MAX_ZOOM
    return new Promise((resolve, reject) => {
      let completedTiles = 0
      let bytes = 0
      const request = tx.objectStore('tiles').index('region').openCursor(IDBKeyRange.only(current.id))
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const cursor = request.result
        if (cursor) {
          completedTiles += 1
          bytes += cursor.value.blob.size
          cursor.continue()
          return
        }
        const updated = { ...current, status: 'incomplete', maxZoom, completedTiles, bytes }
        store.put(updated)
        resolve(updated)
      }
    })
  })
}

export async function listOfflineMaps() {
  await initialize()
  const regions = await transaction(['regions'], 'readonly', (tx) =>
    requestResult(tx.objectStore('regions').getAll()),
  )
  return Promise.all(regions.map(normalizeRegion))
}

export async function deleteOfflineMap(id) {
  await initialize()
  await deleteRegionData(id)
}

export async function renameOfflineMap(id, name) {
  const trimmedName = name.trim()
  if (!trimmedName) throw new Error('Le nom de la carte ne peut pas être vide.')
  await initialize()
  await transaction(['regions'], 'readwrite', async (tx) => {
    const store = tx.objectStore('regions')
    const region = await requestResult(store.get(id))
    if (!region) {
      throw new Error('La carte est introuvable.')
    }
    store.put({ ...region, name: trimmedName })
  })
}

function tileRange(bounds, z) {
  const scale = 2 ** z
  const x = (longitude) => (longitude + 180) / 360 * scale
  const y = (latitude) => {
    const radians = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, latitude)) * Math.PI / 180
    return (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2 * scale
  }
  const clamp = (value) => Math.max(0, Math.min(scale - 1, Math.floor(value)))
  return {
    minX: clamp(x(bounds.west)),
    maxX: clamp(x(bounds.east)),
    minY: clamp(y(bounds.north)),
    maxY: clamp(y(bounds.south)),
  }
}

export function getTilePlan(bounds, maxZoom = OFFLINE_MAX_ZOOM) {
  if (
    !bounds ||
    ![bounds.west, bounds.east, bounds.south, bounds.north].every(Number.isFinite) ||
    bounds.west < -180 || bounds.east > 180 ||
    bounds.west >= bounds.east || bounds.south >= bounds.north ||
    bounds.south < -MAX_LATITUDE || bounds.north > MAX_LATITUDE ||
    !Number.isInteger(maxZoom) || maxZoom < 0 || maxZoom > PREVIOUS_OFFLINE_MAX_ZOOM
  ) throw new Error('La zone sélectionnée dépasse les limites de la carte.')

  const ranges = []
  let count = 0
  for (let z = 0; z <= maxZoom; z += 1) {
    const range = tileRange(bounds, z)
    count += (range.maxX - range.minX + 1) * (range.maxY - range.minY + 1)
    ranges.push({ z, ...range })
  }
  return { ranges, count, estimatedBytes: count * ESTIMATED_TILE_BYTES }
}

export function estimateRemainingSeconds(completed, total, firstCompleted, elapsedSeconds) {
  if (completed === total) return 0
  const processed = completed - firstCompleted
  if (processed <= 0 || elapsedSeconds <= 0) return null
  return (total - completed) * elapsedSeconds / processed
}

export async function getOfflineMapCoverage() {
  const maps = await listOfflineMaps()
  const polygons = maps
    .filter((map) => (map.completedTiles ?? (map.status === 'ready' ? map.tileCount : 0)) > (map.missingTiles ?? 0))
    .map(({ bounds }) => {
      const { minX, maxX, minY, maxY } = tileRange(bounds, OFFLINE_MAX_ZOOM)
      const scale = 2 ** OFFLINE_MAX_ZOOM
      const longitude = (x) => x / scale * 360 - 180
      const latitude = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / scale))) * 180 / Math.PI
      const west = longitude(minX)
      const east = longitude(maxX + 1)
      const north = latitude(minY)
      const south = latitude(maxY + 1)
      return [[[west, south], [east, south], [east, north], [west, north], [west, south]]]
    })
  if (polygons.length === 0) return { type: 'FeatureCollection', features: [] }
  const { default: polygonClipping } = await import('polygon-clipping')
  const coordinates = polygonClipping.union(...polygons)
  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates } }],
  }
}

function tileUrl(z, x, y) {
  return tileTemplate.replace('{z}', z).replace('{x}', x).replace('{y}', y)
}

async function isUnavailableTile(response) {
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (response.status !== 404 || !['text/xml', 'application/xml'].includes(contentType)) return false
  const body = await response.text()
  return /<(?:\w+:)?ExceptionReport\b/i.test(body) &&
    /<(?:\w+:)?Exception\b[^>]*\bexceptionCode\s*=\s*['"]Not Found['"][^>]*>\s*No data found\s*<\/(?:\w+:)?Exception\s*>/i.test(body)
}

async function checkStorage(requiredBytes) {
  if (!navigator.storage?.estimate || !window.Capacitor?.nativePromise) {
    throw new Error('Impossible de vérifier l’espace disponible sur cet appareil.')
  }
  const [webStorage, deviceStorage] = await Promise.all([
    navigator.storage.estimate(),
    window.Capacitor.nativePromise('OfflineMaps', 'getAvailableStorage', {}),
  ])
  if (
    !Number.isFinite(webStorage.quota) || !Number.isFinite(webStorage.usage) ||
    !Number.isFinite(deviceStorage.availableBytes)
  ) throw new Error('Impossible de déterminer l’espace disponible.')
  const available = Math.min(webStorage.quota - webStorage.usage, deviceStorage.availableBytes)
  if (available < requiredBytes + STORAGE_RESERVE_BYTES) {
    throw new Error('Espace insuffisant pour télécharger cette carte.')
  }
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason)
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, ms)
    const abort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}

export async function downloadOfflineMap(bounds, signal, onProgress) {
  await initialize()
  const plan = getTilePlan(bounds)
  const region = {
    id: crypto.randomUUID(),
    bounds,
    status: 'incomplete',
    createdAt: Date.now(),
    maxZoom: OFFLINE_MAX_ZOOM,
    tileCount: plan.count,
    completedTiles: 0,
    bytes: 0,
    persistent: false,
  }
  await transaction(['regions'], 'readwrite', (tx) => tx.objectStore('regions').put(region))
  return runDownload(region, signal, onProgress)
}

export async function resumeOfflineMap(id, signal, onProgress) {
  await initialize()
  const region = await transaction(['regions'], 'readonly', (tx) =>
    requestResult(tx.objectStore('regions').get(id)),
  )
  if (!region) throw new Error('La carte est introuvable.')
  if (region.status === 'ready') throw new Error('Cette carte est déjà téléchargée.')
  return runDownload(await normalizeRegion(region), signal, onProgress)
}

async function runDownload(region, signal, onProgress) {
  if (activeDownloads.has(region.id)) throw new Error('Le téléchargement de cette carte est déjà en cours.')
  activeDownloads.add(region.id)
  try {
    const plan = getTilePlan(region.bounds, region.maxZoom)
    if (
      plan.count !== region.tileCount ||
      !Number.isInteger(region.completedTiles) ||
      region.completedTiles < 0 || region.completedTiles > plan.count
    ) {
      throw new Error('Impossible de reprendre cette carte : son plan de téléchargement est invalide.')
    }
    if (signal.aborted) throw signal.reason
    const remaining = plan.count - region.completedTiles
    if (remaining > 0) await checkStorage(remaining * ESTIMATED_TILE_BYTES)
    if (remaining > 0 && !region.persistent && navigator.storage.persist) {
      region.persistent = await navigator.storage.persist()
    }
    if (signal.aborted) throw signal.reason
    onProgress({ completed: region.completedTiles, total: plan.count, bytes: region.bytes })
    let position = 0
    let lastStarted = 0
    for (const range of plan.ranges) {
      for (let x = range.minX; x <= range.maxX; x += 1) {
        for (let y = range.minY; y <= range.maxY; y += 1) {
          position += 1
          if (position <= region.completedTiles) continue
          await wait(Math.max(0, lastStarted + DOWNLOAD_INTERVAL_MS - Date.now()), signal)
          if (region.completedTiles > 0 && region.completedTiles % 50 === 0) {
            await checkStorage((plan.count - region.completedTiles) * ESTIMATED_TILE_BYTES)
          }
          lastStarted = Date.now()
          const response = await fetch(tileUrl(range.z, x, y), { signal })
          const unavailable = !response.ok && await isUnavailableTile(response)
          if (!response.ok && !unavailable) throw new Error(`Le service de cartes a répondu ${response.status}.`)
          const blob = unavailable ? null : await response.blob()
          if (blob && (blob.type !== 'image/png' || blob.size === 0)) {
            throw new Error('Le service de cartes a renvoyé une tuile invalide.')
          }
          await transaction(['regions', 'tiles'], 'readwrite', async (tx) => {
            const store = tx.objectStore('regions')
            const current = await requestResult(store.get(region.id))
            if (!current) throw new Error('La carte a été supprimée.')
            if (current.status === 'ready' || current.completedTiles !== region.completedTiles) {
              throw new Error('Le téléchargement de cette carte a été modifié ailleurs.')
            }
            region = {
              ...current,
              persistent: region.persistent,
              bytes: current.bytes + (blob?.size ?? 0),
              completedTiles: current.completedTiles + 1,
              missingTiles: (current.missingTiles ?? 0) + (unavailable ? 1 : 0),
            }
            tx.objectStore('tiles').put({
              regionId: region.id, z: range.z, x, y,
              ...(unavailable ? { missing: true } : { blob }),
            })
            store.put(region)
          })
          onProgress({ completed: region.completedTiles, total: plan.count, bytes: region.bytes })
        }
      }
    }
    if (signal.aborted) throw signal.reason
    await transaction(['regions'], 'readwrite', async (tx) => {
      const store = tx.objectStore('regions')
      const current = await requestResult(store.get(region.id))
      if (!current) throw new Error('La carte a été supprimée.')
      if (current.completedTiles !== region.completedTiles) {
        throw new Error('Le téléchargement de cette carte a été modifié ailleurs.')
      }
      region = { ...current, status: 'ready', persistent: region.persistent }
      store.put(region)
    })
    return region
  } finally {
    activeDownloads.delete(region.id)
  }
}

async function getLocalTile(z, x, y) {
  await initialize()
  return transaction(['regions', 'tiles'], 'readonly', async (tx) => {
    const tiles = await requestResult(tx.objectStore('tiles').index('position').getAll([z, x, y]))
    let missing = false
    for (const tile of tiles) {
      const region = await requestResult(tx.objectStore('regions').get(tile.regionId))
      if (!region) continue
      if (tile.missing) missing = true
      else return tile.blob
    }
    return missing ? MISSING_TILE : null
  })
}

async function overzoomTile(z, x, y) {
  let parent = null
  let factor
  for (let parentZoom = Math.min(z - 1, PREVIOUS_OFFLINE_MAX_ZOOM); parentZoom >= 0; parentZoom -= 1) {
    factor = 2 ** (z - parentZoom)
    parent = await getLocalTile(parentZoom, Math.floor(x / factor), Math.floor(y / factor))
    if (parent && parent !== MISSING_TILE) break
    parent = null
  }
  if (!parent) return null
  const bitmap = await createImageBitmap(parent)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Impossible de lire la carte hors ligne.')
    const size = 256 / factor
    context.drawImage(bitmap, (x % factor) * size, (y % factor) * size, size, size, 0, 0, 256, 256)
    return await new Promise((resolve, reject) =>
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Impossible de lire la tuile.')), 'image/png'),
    )
  } finally {
    bitmap.close()
  }
}

export function registerOfflineMapProtocol() {
  addProtocol(PROTOCOL, async ({ url }, controller) => {
    const match = /^trace-offline:\/\/(\d+)\/(\d+)\/(\d+)$/.exec(url)
    if (!match) throw new Error('Adresse de tuile hors ligne invalide.')
    const [, zoom, column, row] = match
    const z = Number(zoom)
    const x = Number(column)
    const y = Number(row)
    const tile = await getLocalTile(z, x, y)
    if (tile === MISSING_TILE) {
      const parent = await overzoomTile(z, x, y)
      if (parent) return { data: await parent.arrayBuffer() }
      return { data: Uint8Array.from(atob(TRANSPARENT_TILE), (character) => character.charCodeAt(0)).buffer }
    }
    if (tile) return { data: await tile.arrayBuffer() }
    if (!navigator.onLine) {
      const parent = await overzoomTile(z, x, y)
      if (parent) return { data: await parent.arrayBuffer() }
    }
    try {
      const response = await fetch(tileUrl(z, x, y), { signal: controller.signal })
      if (!response.ok) throw new Error(`Le service de cartes a répondu ${response.status}.`)
      return { data: await response.arrayBuffer() }
    } catch (error) {
      if (controller.signal.aborted) throw error
      const parent = await overzoomTile(z, x, y)
      if (parent) return { data: await parent.arrayBuffer() }
      throw error
    }
  })
}

export const OFFLINE_TILE_URL = `${PROTOCOL}://{z}/{x}/{y}`
