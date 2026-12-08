import test from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'

const storage = new Map()
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
}

const serverFolders = [{ id: 'folder-1', name: 'Alpes' }]
const serverHikes = [
  { id: 'hike-1', folderId: 'folder-1', fileName: 'a.gpx', displayName: null, color: '#111111', geojson: {} },
]
const requests = []
globalThis.window = {
  Capacitor: {
    Plugins: {
      CapacitorHttp: {
        async request({ method, url, data }) {
          const path = new URL(url).pathname
          requests.push({ method, path, data })
          if (method === 'GET') {
            return { status: 200, data: { folders: serverFolders, hikes: serverHikes } }
          }
          return { status: 201, data: { ok: true } }
        },
      },
    },
  },
}

const { fetchLibrary, createHikeRecord, saveLayoutRecord } = await import('./localLibrary.js')
const { planSync, runSync } = await import('./sync.js')

test('hikes added offline to a downloaded folder upload into that same folder', async () => {
  const url = 'http://server.test'
  let plan = await planSync(url)
  assert.deepEqual(plan.downloadFolders.map(({ id }) => id), ['folder-1'])
  assert.deepEqual(plan.downloadHikes.map(({ id }) => id), ['hike-1'])
  await runSync(url, plan, () => {})

  // Later, offline: a new hike is added to the downloaded folder.
  await createHikeRecord({ fileId: 'hike-2', fileName: 'b.gpx', color: '#222222', geojson: {} })
  await saveLayoutRecord({
    folders: ['folder-1'],
    hikes: [{ id: 'hike-1', folderId: 'folder-1' }, { id: 'hike-2', folderId: 'folder-1' }],
  })

  requests.length = 0
  plan = await planSync(url)
  assert.deepEqual(plan.downloadFolders, [])
  assert.deepEqual(plan.uploadFolders, [])
  assert.deepEqual(plan.uploadHikes.map(({ id }) => id), ['hike-2'])
  await runSync(url, plan, () => {})

  const uploads = requests.filter(({ method }) => method === 'POST')
  assert.equal(uploads.length, 1)
  assert.equal(uploads[0].data.folderId, 'folder-1')
  assert.equal((await fetchLibrary()).folders.length, 1)
})

test('differing names and colors are separate conflicts resolved per choice', async () => {
  const url = 'http://server.test'
  serverHikes[0].displayName = 'Sur le serveur'
  serverHikes[0].color = '#999999'
  serverFolders[0].name = 'Alpes (serveur)'
  const plan = await planSync(url)
  const keys = plan.conflicts.map(({ key }) => key).sort()
  assert.deepEqual(keys, [
    'folder:folder-1:name',
    'hike:hike-1:color',
    'hike:hike-1:displayName',
  ])

  requests.length = 0
  await runSync(url, plan, () => {}, {
    'folder:folder-1:name': 'local',
    'hike:hike-1:color': 'remote',
    'hike:hike-1:displayName': 'remote',
  })
  const patches = requests.filter(({ method }) => method === 'PATCH')
  assert.deepEqual(patches.map(({ path, data }) => [path, data]), [
    ['/api/library/folders/folder-1', { name: 'Alpes' }],
  ])
  const library = await fetchLibrary()
  const hike = library.hikes.find(({ id }) => id === 'hike-1')
  assert.equal(hike.displayName, 'Sur le serveur')
  assert.equal(hike.color, '#999999')
})

test('moving a hike to another folder is a conflict that can be pushed', async () => {
  const url = 'http://server.test'
  await saveLayoutRecord({
    folders: ['folder-1'],
    hikes: [{ id: 'hike-1', folderId: null }, { id: 'hike-2', folderId: 'folder-1' }],
  })
  const plan = await planSync(url)
  const move = plan.conflicts.find(({ key }) => key === 'hike:hike-1:folderId')
  assert.equal(move.local, null)
  assert.equal(move.remote, 'folder-1')
  requests.length = 0
  await runSync(url, { ...plan, conflicts: [move] }, () => {}, { [move.key]: 'local' })
  assert.deepEqual(
    requests.filter(({ method }) => method === 'PATCH').map(({ data }) => data),
    [{ folderId: null }],
  )
})

test('empty folders alone do not make a sync necessary', async () => {
  const { createFolderRecord } = await import('./localLibrary.js')
  await createFolderRecord({ id: 'folder-empty', name: 'Vide' })
  const plan = await planSync('http://server.test')
  assert.deepEqual(plan.uploadFolders, [])
})

test('a different hike order is a conflict that can be pushed', async () => {
  const url = 'http://server.test'
  serverHikes.push({ id: 'hike-2', folderId: 'folder-1', fileName: 'b.gpx', displayName: null, color: '#222222', geojson: {} })
  serverHikes.reverse()
  const plan = await planSync(url)
  const order = plan.conflicts.find(({ key }) => key === 'order:hikes')
  assert.ok(order)
  requests.length = 0
  await runSync(url, { ...plan, conflicts: [order] }, () => {}, { [order.key]: 'local' })
  const put = requests.find(({ method }) => method === 'PUT')
  assert.equal(put.path, '/api/library/layout')
  assert.deepEqual(put.data.hikes.map(({ id }) => id), ['hike-1', 'hike-2'])
})
