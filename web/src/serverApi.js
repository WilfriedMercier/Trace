import { useCallback, useEffect, useState } from 'react'

// The Android app talks to the user's own Trace server through the native HTTP
// client, which is not subject to CORS, cookies or mixed-content rules.
const SERVER_URL_KEY = 'trace-server-url'
const TOKEN_KEY = 'trace-server-token'
const MIN_REQUEST_INTERVAL_MS = 1000
const REQUEST_TIMEOUT_MS = 8000

export function normalizeServerUrl(value) {
  const trimmed = value.trim()
  if (!trimmed) throw new Error('Saisissez l’adresse du serveur.')
  let url
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
  } catch {
    throw new Error('Adresse du serveur invalide.')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('L’adresse doit commencer par http:// ou https://.')
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

export const getStoredServerUrl = () => localStorage.getItem(SERVER_URL_KEY) ?? ''
export const getStoredToken = () => localStorage.getItem(TOKEN_KEY)
export const storeToken = (token) =>
  token ? localStorage.setItem(TOKEN_KEY, token) : localStorage.removeItem(TOKEN_KEY)

// Requests are spaced out so a misbehaving screen cannot flood the server.
let lastRequestAt = 0
let queue = Promise.resolve()

function throttled(task, interval) {
  const run = queue.then(async () => {
    const wait = lastRequestAt + interval - Date.now()
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    lastRequestAt = Date.now()
    return task()
  })
  queue = run.catch(() => {})
  return run
}

async function nativeRequest(url, { method, headers, body }) {
  const http = window.Capacitor?.Plugins?.CapacitorHttp
  if (!http) throw new Error('Client HTTP natif indisponible.')
  const response = await http.request({
    url,
    method,
    headers: { 'X-Trace-Client': 'native', ...headers },
    data: body,
    connectTimeout: REQUEST_TIMEOUT_MS,
    readTimeout: REQUEST_TIMEOUT_MS,
  })
  return { status: response.status, data: response.data }
}

export function serverRequest(
  baseUrl,
  method,
  path,
  { body, token, interval = MIN_REQUEST_INTERVAL_MS } = {},
) {
  return throttled(async () => {
    const headers = {}
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (token) headers.Authorization = `Bearer ${token}`
    try {
      return await nativeRequest(`${baseUrl}${path}`, { method, headers, body })
    } catch {
      throw new Error('Serveur injoignable.')
    }
  }, interval)
}

export async function checkServer(url) {
  const baseUrl = normalizeServerUrl(url)
  const { status, data } = await serverRequest(baseUrl, 'GET', '/api/health')
  if (status !== 200 || data?.app !== 'trace' || data?.ok !== true) {
    throw new Error('Cette adresse ne répond pas comme un serveur Trace.')
  }
  return baseUrl
}

export function useServerSettings() {
  const [url, setUrl] = useState(getStoredServerUrl)
  const [isReachable, setIsReachable] = useState(false)

  // Re-check the saved server at launch so login only opens when it answers.
  useEffect(() => {
    if (!url) return undefined
    let active = true
    checkServer(url).then(
      () => { if (active) setIsReachable(true) },
      () => {},
    )
    return () => { active = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const update = useCallback((nextUrl, reachable) => {
    if (nextUrl) localStorage.setItem(SERVER_URL_KEY, nextUrl)
    else localStorage.removeItem(SERVER_URL_KEY)
    setUrl(nextUrl)
    setIsReachable(reachable)
  }, [])

  return { url, isReachable, update }
}
