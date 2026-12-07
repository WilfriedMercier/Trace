import assert from 'node:assert/strict'
import { test } from 'node:test'
import { searchPlaces, watchSearchConnectivity } from './geocoding.js'

test('tracks repeated connectivity changes and recovers when events are missed', (t) => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const oldNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const fakeWindow = new EventTarget()
  let poll
  let interval
  let cleared = false
  fakeWindow.setInterval = (callback, delay) => {
    poll = callback
    interval = delay
    return 1
  }
  fakeWindow.clearInterval = () => { cleared = true }
  const fakeNavigator = { onLine: false }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow })
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: fakeNavigator })
  t.after(() => {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow)
    else delete globalThis.window
    if (oldNavigator) Object.defineProperty(globalThis, 'navigator', oldNavigator)
    else delete globalThis.navigator
  })

  const changes = []
  const stop = watchSearchConnectivity((online) => changes.push(online))
  assert.ok(interval <= 1_000)
  fakeNavigator.onLine = true
  fakeWindow.dispatchEvent(new Event('online'))
  fakeNavigator.onLine = false
  fakeWindow.dispatchEvent(new Event('offline'))
  fakeNavigator.onLine = true
  poll()
  fakeNavigator.onLine = false
  poll()
  fakeNavigator.onLine = true
  fakeWindow.dispatchEvent(new Event('trace-app-resume'))
  assert.deepEqual(changes, [false, true, false, true, false, true])
  stop()
  fakeWindow.dispatchEvent(new Event('online'))
  assert.equal(changes.length, 6)
  assert.equal(cleared, true)
})

test('native connectivity overrides browser state and ignores stale status queries', async (t) => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const oldNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const fakeWindow = new EventTarget()
  const pending = []
  let poll
  fakeWindow.setInterval = (callback) => { poll = callback; return 1 }
  fakeWindow.clearInterval = () => {}
  fakeWindow.Capacitor = {
    nativePromise: () => new Promise((resolve) => pending.push(resolve)),
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow })
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true } })
  t.after(() => {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow)
    else delete globalThis.window
    if (oldNavigator) Object.defineProperty(globalThis, 'navigator', oldNavigator)
    else delete globalThis.navigator
  })

  const changes = []
  const stop = watchSearchConnectivity((online) => changes.push(online), true)
  const statusEvent = (online) => Object.assign(new Event('trace-network-status'), { online })
  fakeWindow.dispatchEvent(statusEvent(true))
  fakeWindow.dispatchEvent(statusEvent(false))
  pending.shift()({ online: true })
  await Promise.resolve()
  fakeWindow.dispatchEvent(new Event('online'))
  assert.deepEqual(changes, [false, true, false])
  poll()
  pending.shift()({ online: true })
  await Promise.resolve()
  assert.deepEqual(changes, [false, true, false, true])
  fakeWindow.dispatchEvent(new Event('trace-app-resume'))
  stop()
  pending.shift()({ online: false })
  await Promise.resolve()
  fakeWindow.dispatchEvent(statusEvent(false))
  assert.deepEqual(changes, [false, true, false, true])
})

test('aborted queued searches do not reach the service and later searches can recover', async () => {
  const originalFetch = globalThis.fetch
  const calls = []
  const startedAt = []
  globalThis.fetch = async (url) => {
    calls.push(url)
    startedAt.push(Date.now())
    return { ok: true, json: async () => ({ features: [] }) }
  }
  try {
    await searchPlaces('Paris', new AbortController().signal)
    const controller = new AbortController()
    const cancelled = searchPlaces('Lyon', controller.signal)
    controller.abort()
    await assert.rejects(cancelled, { name: 'AbortError' })
    assert.deepEqual(await searchPlaces('Lyon', new AbortController().signal), [])
    assert.equal(calls.length, 2)
    assert.ok(startedAt[1] - startedAt[0] >= 990)
    assert.match(calls[1], /q=Lyon/)
  } finally {
    globalThis.fetch = originalFetch
  }
})
