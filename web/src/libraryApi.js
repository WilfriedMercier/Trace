import { apiUrl, isNativeApp } from './apiBase.js'
import * as localLibrary from './localLibrary.js'
import { deleteRemote } from './sync.js'
import { getStoredServerUrl, getStoredToken, serverRequest } from './serverApi.js'

async function request(method, path, body) {
  const response = await fetch(apiUrl(path), {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`Requête ${method} ${path} refusée.`)
  return response.json()
}

export const fetchLibrary = isNativeApp
  ? localLibrary.fetchLibrary
  : () => request('GET', '/api/library')

export const createHikeRecord = isNativeApp
  ? localLibrary.createHikeRecord
  : (hike) =>
  request('POST', '/api/library/hikes', {
    id: hike.fileId,
    fileName: hike.fileName,
    displayName: hike.displayName ?? null,
    color: hike.color,
    geojson: hike.geojson,
  })

export const updateHikeRecord = isNativeApp
  ? localLibrary.updateHikeRecord
  : (id, changes) =>
  request('PATCH', `/api/library/hikes/${id}`, changes)

export const deleteHikeRecord = isNativeApp
  ? async (id) => {
      await localLibrary.deleteHikeRecord(id)
      await deleteRemote(`/api/library/hikes/${id}`)
    }
  : (id) =>
  request('DELETE', `/api/library/hikes/${id}`)

export const createFolderRecord = isNativeApp
  ? localLibrary.createFolderRecord
  : (folder) =>
  request('POST', '/api/library/folders', folder)

export const renameFolderRecord = isNativeApp
  ? localLibrary.renameFolderRecord
  : (id, name) =>
  request('PATCH', `/api/library/folders/${id}`, { name })

export const deleteFolderRecord = isNativeApp
  ? async (id) => {
      await localLibrary.deleteFolderRecord(id)
      await deleteRemote(`/api/library/folders/${id}`)
    }
  : (id) =>
  request('DELETE', `/api/library/folders/${id}`)

export const saveViewRecord = isNativeApp
  ? localLibrary.saveViewRecord
  : (view) => request('PUT', '/api/library/view', view)

export const saveLayoutRecord = isNativeApp
  ? localLibrary.saveLayoutRecord
  : (layout) =>
  request('PUT', '/api/library/layout', layout)

// On Android, magic links live on the user's server and need the account token.
async function nativeRemote(method, path, body) {
  const token = getStoredToken()
  const url = getStoredServerUrl()
  if (!token || !url) throw new Error('Connectez-vous pour gérer les liens magiques.')
  const { status, data } = await serverRequest(url, method, path, { body, token })
  if (status < 200 || status >= 300) {
    throw new Error(
      status === 400
        ? 'Synchronisez vos randonnées avec le serveur avant de créer un lien.'
        : `Requête ${method} ${path} refusée.`,
    )
  }
  return data
}

const remote = isNativeApp ? nativeRemote : request

export const fetchMagicLinks = async () =>
  (await remote('GET', '/api/library/magic-links')).magicLinks

export const createMagicLinkRecord = (link) =>
  remote('POST', '/api/library/magic-links', link)

export const deleteMagicLinkRecord = (id) =>
  remote('DELETE', `/api/library/magic-links/${id}`)

export const updateMagicLinkOrder = (id, hikeIds) =>
  remote('PATCH', `/api/library/magic-links/${id}`, { hikeIds })

// `origin` is the server that hosts the link; the Android app has no own origin.
export async function fetchSharedLink(token, origin) {
  const path = `/api/shared/${encodeURIComponent(token)}`
  if (!isNativeApp) return request('GET', path)
  const { status, data } = await serverRequest(origin, 'GET', path)
  if (status !== 200) throw new Error('Lien introuvable.')
  return data
}
