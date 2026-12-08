// On-device hike library (IndexedDB), mirroring the server library API so the
// Android app keeps hikes and folders across launches without a server.
const DB_NAME = 'trace-library'
const STORES = ['folders', 'hikes']

let databasePromise

function openDatabase() {
  databasePromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      for (const store of STORES) {
        request.result.createObjectStore(store, { keyPath: 'id' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return databasePromise
}

const promisify = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

async function run(mode, callback) {
  const database = await openDatabase()
  const transaction = database.transaction(STORES, mode)
  const done = new Promise((resolve, reject) => {
    transaction.oncomplete = resolve
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error)
  })
  const result = await callback(
    transaction.objectStore('folders'),
    transaction.objectStore('hikes'),
  )
  await done
  return result
}

const VIEW_KEY = 'trace:last-view'

function loadLastView() {
  try {
    const view = JSON.parse(localStorage.getItem(VIEW_KEY))
    const [lng, lat] = view?.center ?? []
    if (
      Number.isFinite(lng) &&
      Number.isFinite(lat) &&
      Number.isFinite(view.zoom)
    ) {
      return { center: [lng, lat], zoom: view.zoom }
    }
  } catch {
    // Missing or corrupted value: fall back to the default view.
  }
  return null
}

export const saveViewRecord = async (view) => {
  localStorage.setItem(VIEW_KEY, JSON.stringify(view))
}

const byPosition = (a, b) => a.position - b.position
const nextPosition = (records) =>
  records.reduce((max, record) => Math.max(max, record.position), -1) + 1

export const fetchLibrary = () =>
  run('readonly', async (folders, hikes) => {
    const [folderRecords, hikeRecords] = await Promise.all([
      promisify(folders.getAll()),
      promisify(hikes.getAll()),
    ])
    return {
      folders: folderRecords
        .sort(byPosition)
        .map(({ id, name }) => ({ id, name })),
      hikes: hikeRecords.sort(byPosition).map(({ position, ...hike }) => hike),
      magicLinks: [],
      lastView: loadLastView(),
    }
  })

export const createHikeRecord = (hike) =>
  run('readwrite', async (_folders, hikes) => {
    const existing = await promisify(hikes.getAll())
    if (existing.some(({ id }) => id === hike.fileId)) return
    hikes.put({
      id: hike.fileId,
      folderId: null,
      fileName: hike.fileName,
      displayName: hike.displayName ?? null,
      color: hike.color,
      geojson: hike.geojson,
      position: nextPosition(existing),
    })
  })

export const updateHikeRecord = (id, changes) =>
  run('readwrite', async (_folders, hikes) => {
    const hike = await promisify(hikes.get(id))
    if (!hike) return
    if ('displayName' in changes) hike.displayName = changes.displayName
    if ('color' in changes) hike.color = changes.color
    if ('folderId' in changes) hike.folderId = changes.folderId
    hikes.put(hike)
  })

export const deleteHikeRecord = (id) =>
  run('readwrite', async (_folders, hikes) => {
    hikes.delete(id)
  })

export const createFolderRecord = (folder) =>
  run('readwrite', async (folders) => {
    const existing = await promisify(folders.getAll())
    if (existing.some(({ id }) => id === folder.id)) return
    folders.put({
      id: folder.id,
      name: folder.name,
      position: nextPosition(existing),
    })
  })

export const renameFolderRecord = (id, name) =>
  run('readwrite', async (folders) => {
    const folder = await promisify(folders.get(id))
    if (folder) folders.put({ ...folder, name })
  })

// Deleting a folder deletes its hikes, as on the server.
export const deleteFolderRecord = (id) =>
  run('readwrite', async (folders, hikes) => {
    folders.delete(id)
    const hikeRecords = await promisify(hikes.getAll())
    for (const hike of hikeRecords) {
      if (hike.folderId === id) hikes.delete(hike.id)
    }
  })

export const saveLayoutRecord = (layout) =>
  run('readwrite', async (folders, hikes) => {
    const [folderRecords, hikeRecords] = await Promise.all([
      promisify(folders.getAll()),
      promisify(hikes.getAll()),
    ])
    const folderIds = new Set(folderRecords.map(({ id }) => id))
    const folderById = new Map(folderRecords.map((record) => [record.id, record]))
    const hikeById = new Map(hikeRecords.map((record) => [record.id, record]))
    layout.folders.forEach((id, position) => {
      const folder = folderById.get(id)
      if (folder) folders.put({ ...folder, position })
    })
    layout.hikes.forEach(({ id, folderId }, position) => {
      const hike = hikeById.get(id)
      if (!hike) return
      hikes.put({
        ...hike,
        position,
        folderId: folderId === null || folderIds.has(folderId) ? folderId : hike.folderId,
      })
    })
  })

// Adds records downloaded from the server, keeping their ids so that hikes
// created locally later still land in the right (already synced) folder.
export const importRecords = ({ folders: newFolders, hikes: newHikes }) =>
  run('readwrite', async (folders, hikes) => {
    const [folderRecords, hikeRecords] = await Promise.all([
      promisify(folders.getAll()),
      promisify(hikes.getAll()),
    ])
    const folderIds = new Set(folderRecords.map(({ id }) => id))
    const hikeIds = new Set(hikeRecords.map(({ id }) => id))
    let folderPosition = nextPosition(folderRecords)
    let hikePosition = nextPosition(hikeRecords)
    for (const folder of newFolders) {
      if (folderIds.has(folder.id)) continue
      folders.put({ id: folder.id, name: folder.name, position: folderPosition++ })
      folderIds.add(folder.id)
    }
    for (const hike of newHikes) {
      if (hikeIds.has(hike.id)) continue
      hikes.put({
        id: hike.id,
        folderId: folderIds.has(hike.folderId) ? hike.folderId : null,
        fileName: hike.fileName,
        displayName: hike.displayName ?? null,
        color: hike.color,
        geojson: hike.geojson,
        position: hikePosition++,
      })
    }
  })
