import { apiUrl } from './apiBase.js'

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

export const fetchLibrary = () => request('GET', '/api/library')

export const createHikeRecord = (hike) =>
  request('POST', '/api/library/hikes', {
    id: hike.fileId,
    fileName: hike.fileName,
    displayName: hike.displayName ?? null,
    color: hike.color,
    geojson: hike.geojson,
  })

export const updateHikeRecord = (id, changes) =>
  request('PATCH', `/api/library/hikes/${id}`, changes)

export const deleteHikeRecord = (id) =>
  request('DELETE', `/api/library/hikes/${id}`)

export const createFolderRecord = (folder) =>
  request('POST', '/api/library/folders', folder)

export const renameFolderRecord = (id, name) =>
  request('PATCH', `/api/library/folders/${id}`, { name })

export const deleteFolderRecord = (id) =>
  request('DELETE', `/api/library/folders/${id}`)

export const saveLayoutRecord = (layout) =>
  request('PUT', '/api/library/layout', layout)

export const createMagicLinkRecord = (link) =>
  request('POST', '/api/library/magic-links', link)

export const deleteMagicLinkRecord = (id) =>
  request('DELETE', `/api/library/magic-links/${id}`)

export const updateMagicLinkOrder = (id, hikeIds) =>
  request('PATCH', `/api/library/magic-links/${id}`, { hikeIds })

export const fetchSharedLink = (token) =>
  request('GET', `/api/shared/${encodeURIComponent(token)}`)
