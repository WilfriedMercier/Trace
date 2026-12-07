import test from 'node:test'
import assert from 'node:assert/strict'
import { Marker } from 'maplibre-gl'
import GeolocationControl from './GeolocationControl.js'

function setup(t) {
  const createElement = () => {
    const classes = new Set()
    const attributes = {}
    return {
      classList: {
        add(name) { classes.add(name) },
        remove(name) { classes.delete(name) },
        toggle(name, enabled) { enabled ? classes.add(name) : classes.delete(name) },
        contains(name) { return classes.has(name) },
      },
      style: {},
      setAttribute(name, value) { attributes[name] = value },
      getAttribute(name) { return attributes[name] },
      addEventListener() {},
      append() {},
      remove() {},
    }
  }
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement } })
  t.after(() => {
    if (documentDescriptor) Object.defineProperty(globalThis, 'document', documentDescriptor)
    else delete globalThis.document
  })
  const calls = { cleared: [], callbacks: [], quickCallbacks: [], nextId: 0 }
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      geolocation: {
        watchPosition(success, error, options) {
          const callbacks = options.enableHighAccuracy ? calls.callbacks : calls.quickCallbacks
          callbacks.push({ success, error, options })
          return ++calls.nextId
        },
        clearWatch(id) { calls.cleared.push(id) },
      },
    },
  })
  t.after(() => {
    if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor)
    else delete globalThis.navigator
  })
  const originalMethods = {}
  for (const [name, method] of Object.entries({
    setLngLat(coordinates) { this.testCoordinates = coordinates; return this },
    getLngLat() { return { distanceTo: () => 200 } },
    addTo() { return this },
    remove() { return this },
  })) {
    originalMethods[name] = Marker.prototype[name]
    Marker.prototype[name] = method
  }
  t.after(() => Object.assign(Marker.prototype, originalMethods))
  const map = {
    on() {},
    off() {},
    project: () => ({ x: 0, y: 0 }),
    unproject: () => ({}),
    getZoom: () => 10,
    fitBounds(bounds, options) { calls.camera = { bounds, options } },
  }
  const control = new GeolocationControl()
  control.onAdd(map)
  return { control, calls }
}

test('location tracking updates accuracy and stops even after a late callback', (t) => {
  const { control, calls } = setup(t)
  assert.equal(calls.callbacks.length, 0)
  control.toggle()
  assert.equal(control.active, true)
  assert.equal(control.button.getAttribute('aria-busy'), 'true')
  assert.equal(control.button.classList.contains('maplibregl-ctrl-geolocate-waiting'), true)
  assert.equal(calls.callbacks[0].options.enableHighAccuracy, true)
  calls.callbacks[0].success({ coords: { longitude: 2, latitude: 48, accuracy: 100 } })
  assert.equal(control.button.getAttribute('aria-busy'), 'false')
  assert.equal(control.button.classList.contains('maplibregl-ctrl-geolocate-waiting'), false)
  assert.equal(control.circleElement.style.width, '100px')
  assert.deepEqual(calls.camera.bounds.getCenter().toArray(), [2, 48])
  calls.quickCallbacks[0].success({ coords: { longitude: 4, latitude: 50, accuracy: 1000 } })
  assert.equal(control.position.coords.accuracy, 100)
  calls.callbacks[0].success({ coords: { longitude: 3, latitude: 49, accuracy: 50 } })
  assert.equal(control.circleElement.style.width, '50px')
  assert.deepEqual(calls.camera.bounds.getCenter().toArray(), [2, 48])
  control.toggle()
  assert.deepEqual(calls.cleared, [2, 1])
  calls.callbacks[0].success({ coords: { longitude: 4, latitude: 50, accuracy: 10 } })
  assert.equal(control.position, null)
  control.onRemove()
})

test('location errors stop tracking, show a message, and allow retry', (t) => {
  const { control, calls } = setup(t)
  control.toggle()
  calls.callbacks[0].error({ code: 1 })
  assert.equal(control.active, false)
  assert.equal(control.button.getAttribute('aria-busy'), 'false')
  assert.equal(control.button.classList.contains('maplibregl-ctrl-geolocate-waiting'), false)
  assert.deepEqual(calls.cleared, [1, 2])
  assert.match(control.message.textContent, /refusé/)
  assert.equal(control.message.hidden, false)
  control.toggle()
  assert.equal(control.message.hidden, true)
  assert.equal(control.button.getAttribute('aria-busy'), 'true')
  calls.callbacks[0].success({ coords: { longitude: 2, latitude: 48, accuracy: 100 } })
  assert.equal(control.position, null)
  control.onRemove()
  assert.equal(control.button.getAttribute('aria-busy'), 'false')
  assert.deepEqual(calls.cleared, [1, 2, 3, 4])
})

test('turning off a pending location request clears the searching state', (t) => {
  const { control, calls } = setup(t)
  control.toggle()
  control.toggle()
  assert.deepEqual(calls.cleared, [1, 2])
  assert.equal(control.button.getAttribute('aria-busy'), 'false')
  assert.equal(control.button.classList.contains('maplibregl-ctrl-geolocate-waiting'), false)
  calls.callbacks[0].success({ coords: { longitude: 2, latitude: 48, accuracy: 100 } })
  calls.quickCallbacks[0].success({ coords: { longitude: 2, latitude: 48, accuracy: 500 } })
  assert.equal(control.position, null)
  control.onRemove()
})

test('a quick approximate fix is replaced by tracking but never overwrites it', (t) => {
  const { control, calls } = setup(t)
  control.toggle()
  assert.equal(calls.quickCallbacks[0].options.enableHighAccuracy, false)
  assert.equal(calls.quickCallbacks[0].options.maximumAge, 60000)
  calls.quickCallbacks[0].success({ coords: { longitude: 2, latitude: 48, accuracy: 1000 } })
  assert.deepEqual(calls.cleared, [2])
  assert.equal(control.button.getAttribute('aria-busy'), 'false')
  assert.equal(control.position.coords.accuracy, 1000)
  assert.equal(control.circleElement.style.width, '1000px')
  assert.ok(calls.camera.bounds.getNorth() > 48)
  calls.callbacks[0].success({ coords: { longitude: 3, latitude: 49, accuracy: 10 } })
  calls.quickCallbacks[0].success({ coords: { longitude: 2, latitude: 48, accuracy: 1000 } })
  assert.equal(control.position.coords.accuracy, 10)
  assert.equal(control.position.coords.longitude, 3)
  control.onRemove()
})

test('a failed approximate request leaves high-accuracy tracking active', (t) => {
  const { control, calls } = setup(t)
  control.toggle()
  const warn = console.warn
  const warnings = []
  console.warn = (...args) => warnings.push(args)
  try {
    calls.quickCallbacks[0].error({ code: 3 })
  } finally {
    console.warn = warn
  }
  assert.equal(warnings.length, 1)
  assert.equal(control.active, true)
  assert.equal(control.button.getAttribute('aria-busy'), 'true')
  assert.deepEqual(calls.cleared, [2])
  calls.callbacks[0].success({ coords: { longitude: 3, latitude: 49, accuracy: 10 } })
  assert.equal(control.position.coords.accuracy, 10)
  control.onRemove()
})

test('unavailable geolocation displays an error without starting tracking', (t) => {
  const { control, calls } = setup(t)
  delete navigator.geolocation
  control.toggle()
  assert.equal(control.active, false)
  assert.match(control.message.textContent, /indisponible/)
  assert.equal(calls.callbacks.length, 0)
  control.onRemove()
})
