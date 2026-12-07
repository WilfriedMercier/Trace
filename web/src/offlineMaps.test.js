import test from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import { config, removeProtocol } from 'maplibre-gl'
import {
  deleteOfflineMap,
  downloadOfflineMap,
  estimateRemainingSeconds,
  ESTIMATED_TILE_BYTES,
  getOfflineMapCoverage,
  getRangeTiles,
  getTilePlan,
  listOfflineMaps,
  OFFLINE_MAX_ZOOM,
  registerOfflineMapProtocol,
  renameOfflineMap,
  resumeOfflineMap,
} from './offlineMaps.js'

test('plans every zoom level for the selected region and estimates its size', () => {
  const plan = getTilePlan({
    west: 2.123456,
    east: 2.123457,
    south: 48.123456,
    north: 48.123457,
  })
  assert.equal(plan.ranges.length, OFFLINE_MAX_ZOOM + 1)
  assert.equal(plan.count, 15)
  assert.equal(plan.estimatedBytes, plan.count * ESTIMATED_TILE_BYTES)
  assert.deepEqual(plan.ranges[0], { z: 0, minX: 0, maxX: 0, minY: 0, maxY: 0 })
})

test('a diagonal selection only plans the tiles it intersects', () => {
  const box = { west: 2, east: 2.4, south: 48, north: 48.3 }
  const diagonal = {
    ...box,
    polygon: [[2.2, 48.3], [2.4, 48.15], [2.2, 48], [2, 48.15]],
  }
  const full = getTilePlan(box)
  const plan = getTilePlan(diagonal)
  assert.ok(plan.count < full.count * 0.8)
  const tiles = getRangeTiles(plan, plan.ranges[OFFLINE_MAX_ZOOM])
  const { minX, maxX, minY, maxY } = plan.ranges[OFFLINE_MAX_ZOOM]
  assert.ok(!tiles.some(([x, y]) => x === minX && y === minY))
  assert.ok(!tiles.some(([x, y]) => x === maxX && y === maxY))
  assert.ok(tiles.length > 0)
})

test('larger regions produce more tiles', () => {
  const small = getTilePlan({ west: 2, east: 2.01, south: 48, north: 48.01 })
  const large = getTilePlan({ west: 1, east: 3, south: 47, north: 49 })
  assert.ok(large.count > small.count)
  assert.ok(large.count > 100)
  assert.ok(large.count < getTilePlan({ west: 1, east: 3, south: 47, north: 49 }, 18).count)
})

test('rejects invalid bounds and regions crossing the antimeridian', () => {
  for (const bounds of [
    { west: 179, east: 181, south: 48, north: 49 },
    { west: 3, east: 2, south: 48, north: 49 },
    { west: 2, east: 3, south: -90, north: 49 },
    { west: 2, east: 3, south: NaN, north: 49 },
  ]) {
    assert.throws(() => getTilePlan(bounds), /limites/)
  }
})

test('estimates remaining time from newly processed tiles, including resumed downloads', () => {
  assert.equal(estimateRemainingSeconds(71, 100, 71, 0), null)
  assert.equal(estimateRemainingSeconds(75, 100, 71, 2), 12.5)
  assert.equal(estimateRemainingSeconds(100, 100, 99, 0), 0)
})

test('downloads, serves, overzooms, deletes and cancels offline tiles', async (t) => {
  const saved = new Map()
  const setGlobal = (name, value) => {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  t.after(() => {
    removeProtocol('trace-offline')
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    }
  })
  const bounds = { west: 2.123456, east: 2.123457, south: 48.123456, north: 48.123457 }
  const png = new Uint8Array([137, 80, 78, 71])
  let fetchCount = 0
  let online = true
  let availableBytes = 10 * 1024 ** 3
  let failAt = 0
  let noDataAt = 0
  let other404At = 0
  const fetchUrls = []
  let crop
  setGlobal('window', {
    Capacitor: { nativePromise: async () => ({ availableBytes }) },
  })
  setGlobal('navigator', {
    onLine: true,
    storage: {
      estimate: async () => ({ quota: 10 * 1024 ** 3, usage: 0 }),
      persist: async () => true,
    },
  })
  setGlobal('fetch', async (url) => {
    fetchCount += 1
    fetchUrls.push(String(url))
    if (!online) throw new Error('offline')
    if (fetchCount === failAt) return new Response('unavailable', { status: 503 })
    if (fetchCount === other404At) return new Response('not found', { status: 404 })
    if (fetchCount === noDataAt) {
      return new Response(
        '<ExceptionReport xmlns="http://www.opengis.net/ows/1.1"><Exception exceptionCode="Not Found" >No data found</Exception></ExceptionReport>',
        { status: 404, headers: { 'Content-Type': 'text/xml; charset=UTF-8' } },
      )
    }
    return new Response(png, { headers: { 'Content-Type': 'image/png' } })
  })
  setGlobal('createImageBitmap', async () => ({ close() {} }))
  setGlobal('document', {
    createElement: () => ({
      getContext: () => ({ drawImage: (...args) => { crop = args } }),
      toBlob: (callback) => callback(new Blob([png], { type: 'image/png' })),
    }),
  })

  await listOfflineMaps()
  await new Promise((resolve, reject) => {
    const request = indexedDB.open('trace-offline-maps')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const database = request.result
      const tx = database.transaction('regions', 'readwrite')
      tx.objectStore('regions').put({
        id: 'existing-zoom-18', bounds, status: 'incomplete', createdAt: Date.now(),
        maxZoom: 18, tileCount: getTilePlan(bounds, 18).count, completedTiles: 0,
        bytes: 0, persistent: false,
      })
      tx.oncomplete = () => { database.close(); resolve() }
      tx.onerror = () => { database.close(); reject(tx.error) }
    }
  })
  const region = await resumeOfflineMap('existing-zoom-18', new AbortController().signal, () => {})
  assert.equal(fetchCount, 19)
  assert.equal((await listOfflineMaps()).length, 1)
  await renameOfflineMap(region.id, '  Ma carte  ')
  const [renamed] = await listOfflineMaps()
  assert.equal(renamed.name, 'Ma carte')
  assert.equal(renamed.tileCount, region.tileCount)
  await assert.rejects(renameOfflineMap(region.id, '  '), /vide/)
  await assert.rejects(renameOfflineMap('missing', 'Carte'), /introuvable/)
  registerOfflineMapProtocol()
  const protocol = config.REGISTERED_PROTOCOLS['trace-offline']
  const plan = getTilePlan(bounds, 18)
  const { minX: x, minY: y } = plan.ranges[16]
  const { minX: x18, minY: y18 } = plan.ranges[18]
  online = false
  const local = await protocol({ url: `trace-offline://16/${x}/${y}` }, new AbortController())
  assert.deepEqual(new Uint8Array(local.data), png)
  assert.equal(fetchCount, 19)
  navigator.onLine = false
  const overzoomed = await protocol({ url: `trace-offline://19/${x18 * 2 + 1}/${y18 * 2}` }, new AbortController())
  assert.deepEqual(new Uint8Array(overzoomed.data), png)
  assert.deepEqual(crop.slice(1, 5), [128, 0, 128, 128])
  const maxZoomTile = await protocol({ url: `trace-offline://18/${x18}/${y18}` }, new AbortController())
  assert.deepEqual(new Uint8Array(maxZoomTile.data), png)
  assert.equal(fetchCount, 19)
  const removeNewTiles = () => new Promise((resolve, reject) => {
    const request = indexedDB.open('trace-offline-maps')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const database = request.result
      const tx = database.transaction('tiles', 'readwrite')
      for (const { z, minX, minY } of plan.ranges.slice(17)) {
        tx.objectStore('tiles').delete([region.id, z, minX, minY])
      }
      tx.oncomplete = () => { database.close(); resolve() }
      tx.onerror = () => { database.close(); reject(tx.error) }
    }
  })
  await removeNewTiles()
  const legacy = await protocol({ url: `trace-offline://18/${x * 4 + 3}/${y * 4 + 2}` }, new AbortController())
  assert.deepEqual(new Uint8Array(legacy.data), png)
  assert.deepEqual(crop.slice(1, 5), [192, 128, 64, 64])
  await protocol({ url: `trace-offline://19/${x * 8 + 5}/${y * 8 + 3}` }, new AbortController())
  assert.deepEqual(crop.slice(1, 5), [160, 96, 32, 32])
  assert.equal(fetchCount, 19)
  navigator.onLine = true
  await protocol({ url: `trace-offline://17/${x * 2}/${y * 2}` }, new AbortController())
  assert.equal(fetchCount, 20)
  await deleteOfflineMap(region.id)
  assert.equal((await listOfflineMaps()).length, 0)
  await assert.rejects(protocol({ url: `trace-offline://16/${x}/${y}` }, new AbortController()), /offline/)

  online = true
  const controller = new AbortController()
  await assert.rejects(
    downloadOfflineMap(bounds, controller.signal, () => controller.abort()),
    { name: 'AbortError' },
  )
  let [partial] = await listOfflineMaps()
  assert.equal(partial.status, 'incomplete')
  assert.equal(partial.completedTiles, 0)
  await deleteOfflineMap(partial.id)
  const countTiles = () => new Promise((resolve, reject) => {
    const request = indexedDB.open('trace-offline-maps')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const database = request.result
      const count = database.transaction('tiles').objectStore('tiles').count()
      count.onerror = () => reject(count.error)
      count.onsuccess = () => { database.close(); resolve(count.result) }
    }
  })
  assert.equal(await countTiles(), 0)
  failAt = fetchCount + 2
  await assert.rejects(downloadOfflineMap(bounds, new AbortController().signal, () => {}), /503/)
  ;[partial] = await listOfflineMaps()
  assert.equal(partial.status, 'incomplete')
  assert.equal(partial.completedTiles, 1)
  assert.equal(partial.bytes, png.length)
  assert.equal(await countTiles(), 1)
  navigator.onLine = false
  const partialTile = await protocol({ url: 'trace-offline://0/0/0' }, new AbortController())
  assert.deepEqual(new Uint8Array(partialTile.data), png)
  navigator.onLine = true
  await renameOfflineMap(partial.id, 'Carte interrompue')
  const restart = await import('./offlineMaps.js?restart')
  assert.equal((await restart.listOfflineMaps())[0].completedTiles, 1)
  availableBytes = 50 * 1024 ** 2 + 14 * ESTIMATED_TILE_BYTES
  const countBeforeResume = fetchCount
  const progress = []
  const resumed = await restart.resumeOfflineMap(partial.id, new AbortController().signal, (update) => progress.push(update))
  assert.equal(fetchCount - countBeforeResume, 14)
  assert.equal(progress[0].completed, 1)
  assert.equal(resumed.status, 'ready')
  assert.equal(resumed.name, 'Carte interrompue')
  assert.equal(resumed.completedTiles, 15)
  assert.equal(resumed.bytes, 15 * png.length)
  assert.equal(await countTiles(), 15)
  const { minX: x14, minY: y14 } = plan.ranges[14]
  navigator.onLine = false
  await protocol({ url: `trace-offline://15/${x14 * 2 + 1}/${y14 * 2}` }, new AbortController())
  assert.deepEqual(crop.slice(1, 5), [128, 0, 128, 128])
  await protocol({ url: `trace-offline://19/${x14 * 32 + 3}/${y14 * 32 + 7}` }, new AbortController())
  assert.deepEqual(crop.slice(1, 5), [24, 56, 8, 8])
  navigator.onLine = true
  await new Promise((resolve, reject) => {
    const request = indexedDB.open('trace-offline-maps')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const database = request.result
      const tx = database.transaction('regions', 'readwrite')
      tx.objectStore('regions').put({ ...resumed, status: 'incomplete' })
      tx.oncomplete = () => { database.close(); resolve() }
      tx.onerror = () => { database.close(); reject(tx.error) }
    }
  })
  availableBytes = 1
  const beforeFinalize = fetchCount
  assert.equal((await resumeOfflineMap(partial.id, new AbortController().signal, () => {})).status, 'ready')
  assert.equal(fetchCount, beforeFinalize)
  await deleteOfflineMap(partial.id)
  await assert.rejects(downloadOfflineMap(bounds, new AbortController().signal, () => {}), /Espace insuffisant/)
  ;[partial] = await listOfflineMaps()
  assert.equal(partial.completedTiles, 0)
  await deleteOfflineMap(partial.id)
  assert.equal((await listOfflineMaps()).length, 0)

  const insertLegacy = () => new Promise((resolve, reject) => {
    const request = indexedDB.open('trace-offline-maps')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const database = request.result
      const tx = database.transaction(['regions', 'tiles'], 'readwrite')
      tx.objectStore('regions').put({
        id: 'legacy-interrupted', bounds, status: 'downloading', createdAt: Date.now(),
        tileCount: getTilePlan(bounds, 16).count, bytes: 0, persistent: false,
      })
      tx.objectStore('tiles').put({
        regionId: 'legacy-interrupted', z: 0, x: 0, y: 0, blob: new Blob([png], { type: 'image/png' }),
      })
      tx.oncomplete = () => { database.close(); resolve() }
      tx.onerror = () => { database.close(); reject(tx.error) }
    }
  })
  await insertLegacy()
  ;[partial] = await listOfflineMaps()
  assert.equal(partial.status, 'incomplete')
  assert.equal(partial.maxZoom, 16)
  assert.equal(partial.completedTiles, 1)
  assert.equal(partial.bytes, png.length)
  availableBytes = 10 * 1024 ** 3
  failAt = fetchCount + 1
  await assert.rejects(resumeOfflineMap(partial.id, new AbortController().signal, () => {}), /503/)
  assert.match(fetchUrls.at(-1), /TILEMATRIX=1&/)
  assert.equal((await listOfflineMaps())[0].completedTiles, 1)
  await deleteOfflineMap(partial.id)

  failAt = 0
  other404At = fetchCount + 2
  await assert.rejects(downloadOfflineMap(bounds, new AbortController().signal, () => {}), /404/)
  ;[partial] = await listOfflineMaps()
  assert.equal(partial.completedTiles, 1)
  noDataAt = fetchCount + 1
  const stopAfterMissing = new AbortController()
  await assert.rejects(
    resumeOfflineMap(partial.id, stopAfterMissing.signal, ({ completed }) => {
      if (completed === 2) stopAfterMissing.abort()
    }),
    { name: 'AbortError' },
  )
  ;[partial] = await restart.listOfflineMaps()
  assert.equal(partial.completedTiles, 2)
  assert.equal(partial.missingTiles, 1)
  assert.equal(partial.bytes, png.length)
  const { minX: x1, minY: y1 } = plan.ranges[1]
  const beforeFallback = fetchCount
  crop = undefined
  const fallback = await protocol({ url: `trace-offline://1/${x1}/${y1}` }, new AbortController())
  assert.deepEqual(new Uint8Array(fallback.data), png)
  assert.deepEqual(crop.slice(1, 5), [(x1 % 2) * 128, (y1 % 2) * 128, 128, 128])
  assert.equal(fetchCount, beforeFallback)

  const stopOverlap = new AbortController()
  await assert.rejects(
    downloadOfflineMap(bounds, stopOverlap.signal, ({ completed }) => {
      if (completed === 2) stopOverlap.abort()
    }),
    { name: 'AbortError' },
  )
  const overlap = (await listOfflineMaps()).find((map) => map.id !== partial.id)
  crop = undefined
  assert.deepEqual(
    new Uint8Array((await protocol({ url: `trace-offline://1/${x1}/${y1}` }, new AbortController())).data),
    png,
  )
  assert.equal(crop, undefined)
  await deleteOfflineMap(overlap.id)
  const completedWithMissing = await resumeOfflineMap(partial.id, new AbortController().signal, () => {})
  assert.equal(completedWithMissing.status, 'ready')
  assert.equal(completedWithMissing.missingTiles, 1)
  await deleteOfflineMap(partial.id)

  noDataAt = fetchCount + 1
  const stopWithoutParent = new AbortController()
  await assert.rejects(
    downloadOfflineMap(bounds, stopWithoutParent.signal, ({ completed }) => {
      if (completed === 1) stopWithoutParent.abort()
    }),
    { name: 'AbortError' },
  )
  ;[partial] = await listOfflineMaps()
  const beforeEmpty = fetchCount
  const empty = await protocol({ url: 'trace-offline://0/0/0' }, new AbortController())
  assert.deepEqual([...new Uint8Array(empty.data).slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  assert.equal(fetchCount, beforeEmpty)
  await deleteOfflineMap(partial.id)
})

test('outlines the union of local map areas, including partial maps but not empty downloads', async () => {
  assert.deepEqual((await getOfflineMapCoverage()).features, [])
  const scale = 2 ** OFFLINE_MAX_ZOOM
  const lon = (x) => x / scale * 360 - 180
  const lat = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / scale))) * 180 / Math.PI
  const bounds = (x, y, width, height) => ({
    west: lon(x + 0.1),
    east: lon(x + width - 0.1),
    north: lat(y + 0.1),
    south: lat(y + height - 0.1),
  })
  const x = 8200
  const y = 5600
  const regions = [
    { id: 'top', bounds: bounds(x, y, 3, 1) },
    { id: 'top-overlap', bounds: bounds(x, y, 1, 1) },
    { id: 'bottom', bounds: bounds(x, y + 2, 3, 1) },
    { id: 'partial-left', bounds: bounds(x, y + 1, 1, 1), status: 'incomplete' },
    { id: 'right', bounds: bounds(x + 2, y + 1, 1, 1) },
    { id: 'separate', bounds: bounds(x + 5, y, 1, 1) },
    { id: 'empty', bounds: bounds(x + 8, y, 1, 1), status: 'incomplete', completedTiles: 0 },
    { id: 'missing', bounds: bounds(x + 10, y, 1, 1), status: 'incomplete', missingTiles: 1 },
  ]
  await new Promise((resolve, reject) => {
    const request = indexedDB.open('trace-offline-maps')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const database = request.result
      const tx = database.transaction(['regions', 'tiles'], 'readwrite')
      for (const region of regions) {
        const record = {
          createdAt: Date.now(), maxZoom: OFFLINE_MAX_ZOOM, tileCount: 15,
          status: 'ready', completedTiles: 1, bytes: 4, persistent: true,
          ...region,
        }
        tx.objectStore('regions').put(record)
        if (record.completedTiles > 0) {
          tx.objectStore('tiles').put({
            regionId: record.id, z: 0, x: 0, y: 0,
            ...(record.missingTiles ? { missing: true } : { blob: new Blob(['tile']) }),
          })
        }
      }
      tx.oncomplete = () => { database.close(); resolve() }
      tx.onerror = () => { database.close(); reject(tx.error) }
    }
  })
  const coverage = await getOfflineMapCoverage()
  assert.equal(coverage.features.length, 1)
  const { type, coordinates } = coverage.features[0].geometry
  assert.equal(type, 'MultiPolygon')
  assert.equal(coordinates.length, 2)
  assert.deepEqual(coordinates.map((polygon) => polygon.length).sort(), [1, 2])
  const ring = coordinates.find((polygon) => polygon.length === 2)
  assert.equal(ring[0].length, 5)
  assert.equal(ring[1].length, 5)
  assert.ok(ring[0].some(([longitude, latitude]) => longitude === lon(x) && latitude === lat(y + 3)))
  assert.ok(ring[0].some(([longitude, latitude]) => longitude === lon(x + 3) && latitude === lat(y)))
  assert.ok(ring[1].some(([longitude, latitude]) => longitude === lon(x + 1) && latitude === lat(y + 2)))

  await deleteOfflineMap('partial-left')
  const afterDelete = await getOfflineMapCoverage()
  assert.equal(afterDelete.features[0].geometry.coordinates.length, 2)
  assert.ok(afterDelete.features[0].geometry.coordinates.every((polygon) => polygon.length === 1))
  for (const region of regions) await deleteOfflineMap(region.id)
  assert.deepEqual((await getOfflineMapCoverage()).features, [])
})
