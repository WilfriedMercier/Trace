import { useCallback, useEffect, useRef, useState } from 'react'
import { getStoredServerUrl, getStoredToken, serverRequest } from './serverApi.js'
import {
  fetchLibrary,
  importRecords,
  renameFolderRecord,
  saveLayoutRecord,
  updateHikeRecord,
} from './localLibrary.js'

// Local requests go to the user's own server, so a short gap is enough.
const SYNC_INTERVAL_MS = 200
const STATUS_POLL_MS = 30000
const STATUS_DEBOUNCE_MS = 100

async function call(url, method, path, body) {
  const { status, data } = await serverRequest(url, method, path, {
    body,
    token: getStoredToken(),
    interval: SYNC_INTERVAL_MS,
  })
  if (status === 401) throw new Error('Session expirée. Reconnectez-vous.')
  if (status < 200 || status >= 300) {
    throw new Error(data?.error || `Le serveur a refusé la requête (${status}).`)
  }
  return data
}

// Hikes and folders are matched by id: a folder downloaded once keeps its id
// locally, so hikes added to it offline are uploaded into that same folder.
export const fetchRemoteSummary = (url) => call(url, 'GET', '/api/library/summary')

export async function planSync(url, knownRemote) {
  const [remote, local] = await Promise.all([
    knownRemote ?? fetchRemoteSummary(url),
    fetchLibrary(),
  ])
  const localFolderIds = new Set(local.folders.map(({ id }) => id))
  const localHikeIds = new Set(local.hikes.map(({ id }) => id))
  const remoteFolderIds = new Set(remote.folders.map(({ id }) => id))
  const remoteHikeIds = new Set(remote.hikes.map(({ id }) => id))
  // Empty folders are not worth a sync on their own.
  const localUsedFolderIds = new Set(local.hikes.map(({ folderId }) => folderId))
  const remoteUsedFolderIds = new Set(remote.hikes.map(({ folderId }) => folderId))
  const folderNames = Object.fromEntries(
    [...remote.folders, ...local.folders].map(({ id, name }) => [id, name]),
  )
  const remoteFolders = new Map(remote.folders.map((folder) => [folder.id, folder]))
  const remoteHikes = new Map(remote.hikes.map((hike) => [hike.id, hike]))
  const conflicts = []
  for (const folder of local.folders) {
    const other = remoteFolders.get(folder.id)
    if (other && other.name !== folder.name) {
      conflicts.push({
        key: `folder:${folder.id}:name`,
        kind: 'folder',
        field: 'name',
        id: folder.id,
        subject: other.name,
        local: folder.name,
        remote: other.name,
      })
    }
  }
  for (const hike of local.hikes) {
    const other = remoteHikes.get(hike.id)
    if (!other) continue
    const subject = hike.displayName || hike.fileName.replace(/\.[^.]+$/, '')
    for (const field of ['displayName', 'color', 'folderId']) {
      const localValue = hike[field] ?? null
      const remoteValue = other[field] ?? null
      if (localValue === remoteValue) continue
      conflicts.push({
        key: `hike:${hike.id}:${field}`,
        kind: 'hike',
        field,
        id: hike.id,
        subject,
        local: localValue,
        remote: remoteValue,
        localLabel: folderNames[localValue] ?? null,
        remoteLabel: folderNames[remoteValue] ?? null,
      })
    }
  }
  // Order is compared on the items present on both sides only.
  const orderConflict = (key, subject, localItems, remoteItems, names) => {
    const remoteSet = new Set(remoteItems)
    const common = new Set(localItems.filter((id) => remoteSet.has(id)))
    const localOrder = localItems.filter((id) => common.has(id))
    const remoteOrder = remoteItems.filter((id) => common.has(id))
    if (localOrder.join() === remoteOrder.join()) return
    const label = (ids) => ids.map((id) => names[id]).join(' › ')
    conflicts.push({
      key,
      kind: 'order',
      field: 'order',
      subject,
      local: localOrder,
      remote: remoteOrder,
      localLabel: label(localOrder),
      remoteLabel: label(remoteOrder),
    })
  }
  const hikeNames = Object.fromEntries(
    [...remote.hikes, ...local.hikes].map((hike) => [
      hike.id,
      hike.displayName || hike.fileName.replace(/\.[^.]+$/, ''),
    ]),
  )
  orderConflict('order:folders', 'Ordre des dossiers', local.folders.map(({ id }) => id), remote.folders.map(({ id }) => id), folderNames)
  orderConflict('order:hikes', 'Ordre des randonnées', local.hikes.map(({ id }) => id), remote.hikes.map(({ id }) => id), hikeNames)
  return {
    conflicts,
    folderNames,
    downloadFolders: remote.folders.filter(
      ({ id }) => !localFolderIds.has(id) && remoteUsedFolderIds.has(id),
    ),
    downloadHikes: remote.hikes.filter(({ id }) => !localHikeIds.has(id)),
    uploadFolders: local.folders.filter(
      ({ id }) => !remoteFolderIds.has(id) && localUsedFolderIds.has(id),
    ),
    uploadHikes: local.hikes.filter(({ id }) => !remoteHikeIds.has(id)),
  }
}

export const getPlanSize = (plan) =>
  plan.downloadFolders.length + plan.downloadHikes.length +
  plan.uploadFolders.length + plan.uploadHikes.length + plan.conflicts.length

export const getPlanDirections = (plan) => ({
  canDownload:
    plan.downloadFolders.length + plan.downloadHikes.length + plan.conflicts.length > 0,
  canUpload:
    plan.uploadFolders.length + plan.uploadHikes.length + plan.conflicts.length > 0,
})

// choices maps each conflict key to 'local' (keep the device) or 'remote' (keep the server).
export async function runSync(url, plan, onProgress, choices = {}) {
  const total = getPlanSize(plan)
  let completed = 0
  const step = (label) => onProgress({ completed, total, label })
  const downloadCount = plan.downloadFolders.length + plan.downloadHikes.length
  if (downloadCount > 0) {
    step('Téléchargement…')
    const remote = await call(url, 'GET', '/api/library')
    const folderIds = new Set(plan.downloadFolders.map(({ id }) => id))
    const hikeIds = new Set(plan.downloadHikes.map(({ id }) => id))
    await importRecords({
      folders: remote.folders.filter(({ id }) => folderIds.has(id)),
      hikes: remote.hikes.filter(({ id }) => hikeIds.has(id)),
    })
    completed += downloadCount
  }

  for (const folder of plan.uploadFolders) {
    step(`Envoi du dossier « ${folder.name} »`)
    await call(url, 'POST', '/api/library/folders', { id: folder.id, name: folder.name })
    completed += 1
  }
  for (const hike of plan.uploadHikes) {
    step(`Envoi de « ${hike.displayName || hike.fileName} »`)
    await call(url, 'POST', '/api/library/hikes', {
      id: hike.id,
      folderId: hike.folderId ?? null,
      fileName: hike.fileName,
      displayName: hike.displayName ?? null,
      color: hike.color,
      geojson: hike.geojson,
    })
    completed += 1
  }
  for (const conflict of plan.conflicts) {
    step(`Mise à jour : ${conflict.subject}`)
    if (conflict.kind === 'order') {
      await applyOrder(url, conflict, choices[conflict.key] === 'remote')
      completed += 1
      continue
    }
    const change = { [conflict.field]: choices[conflict.key] === 'remote' ? conflict.remote : conflict.local }
    if (choices[conflict.key] === 'remote') {
      if (conflict.kind === 'folder') await renameFolderRecord(conflict.id, change.name)
      else await updateHikeRecord(conflict.id, change)
    } else if (conflict.kind === 'folder') {
      await call(url, 'PATCH', `/api/library/folders/${conflict.id}`, change)
    } else {
      await call(url, 'PATCH', `/api/library/hikes/${conflict.id}`, change)
    }
    completed += 1
  }
  step('Terminé')
}

// Items missing from the chosen order keep their relative place after it.
async function applyOrder(url, conflict, useRemote) {
  const local = await fetchLibrary()
  const isFolders = conflict.key === 'order:folders'
  const items = isFolders ? local.folders : local.hikes
  const known = new Set(conflict.local)
  const chosen = useRemote ? conflict.remote : conflict.local
  const ids = [...chosen, ...items.map(({ id }) => id).filter((id) => !known.has(id))]
  if (useRemote) {
    await saveLayoutRecord(
      isFolders
        ? { folders: ids, hikes: [] }
        : {
            folders: [],
            hikes: ids.map((id) => ({ id, folderId: items.find((hike) => hike.id === id).folderId ?? null })),
          },
    )
    return
  }
  const ordered = ids.map((id) => items.find((item) => item.id === id))
  await call(
    url,
    'PUT',
    '/api/library/layout',
    isFolders
      ? { folders: ids, hikes: [] }
      : { folders: [], hikes: ordered.map(({ id, folderId }) => ({ id, folderId: folderId ?? null })) },
  )
}

// While signed in, deletions made in the app are mirrored on the server.
// Signed out, there is no token and the server is left untouched.
export async function deleteRemote(path) {
  const url = getStoredServerUrl()
  const token = getStoredToken()
  if (!url || !token) return
  try {
    await serverRequest(url, 'DELETE', path, { token, interval: SYNC_INTERVAL_MS })
  } catch {
    // The next sync will bring the item back rather than lose data.
  }
}

// Tells whether the device and the server differ, re-checked after local changes.
// New hikes and folders are transferred automatically; only differences on
// items that exist on both sides need the user's confirmation.
export function useSyncStatus({ enabled, paused, url, flush, changeKey, onAutoSynced }) {
  const busyRef = useRef(false)
  const rerunRef = useRef(false)
  const remoteRef = useRef(null)
  const onAutoSyncedRef = useRef(onAutoSynced)
  onAutoSyncedRef.current = onAutoSynced
  const [status, setStatus] = useState('unknown')
  const [directions, setDirections] = useState({ canDownload: false, canUpload: false })
  const [version, setVersion] = useState(0)
  const refresh = useCallback(() => setVersion((current) => current + 1), [])

  useEffect(() => {
    if (!enabled || paused) {
      if (!enabled) setStatus('unknown')
      return undefined
    }
    let active = true
    const timer = setTimeout(async () => {
        if (busyRef.current) {
        rerunRef.current = true
        return
      }
      busyRef.current = true
      try {
        await flush?.()
        // Instant answer from the last known server state, confirmed below.
        if (remoteRef.current && active) {
          const quick = await planSync(url, remoteRef.current)
                if (!active) return
          setStatus(getPlanSize(quick) === 0 ? 'synced' : 'pending')
          setDirections(getPlanDirections(quick))
        }
        remoteRef.current = await fetchRemoteSummary(url)
        let plan = await planSync(url, remoteRef.current)
        const newItems = { ...plan, conflicts: [] }
        if (getPlanSize(newItems) > 0) {
          await runSync(url, newItems, () => {})
          onAutoSyncedRef.current?.(
            plan.downloadFolders.length + plan.downloadHikes.length > 0,
          )
          remoteRef.current = null
          plan = { ...plan, downloadFolders: [], downloadHikes: [], uploadFolders: [], uploadHikes: [] }
        }
            if (!active) return
        setStatus(getPlanSize(plan) === 0 ? 'synced' : 'pending')
        setDirections(getPlanDirections(plan))
      } catch {
        if (active) setStatus('unknown')
      } finally {
        busyRef.current = false
        if (rerunRef.current) {
          rerunRef.current = false
          refresh()
        }
      }
    }, STATUS_DEBOUNCE_MS)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [enabled, paused, url, flush, changeKey, version])

  // The server may change from elsewhere (e.g. the web version).
  useEffect(() => {
    if (!enabled) return undefined
    const timer = setInterval(refresh, STATUS_POLL_MS)
    return () => clearInterval(timer)
  }, [enabled, refresh])

  return { status, ...directions, refresh }
}
