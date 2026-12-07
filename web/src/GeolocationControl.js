import { LngLat, LngLatBounds, Marker } from 'maplibre-gl'

const QUICK_POSITION_MAX_AGE_MS = 60000

export default class GeolocationControl {
  onAdd(map) {
    this.map = map
    this.generation = 0
    this.watchId = null
    this.quickWatchId = null
    this.container = document.createElement('div')
    this.container.className = 'maplibregl-ctrl maplibregl-ctrl-group geolocation-control'
    this.button = document.createElement('button')
    this.button.type = 'button'
    this.button.className = 'maplibregl-ctrl-geolocate'
    const icon = document.createElement('span')
    icon.className = 'maplibregl-ctrl-icon'
    icon.setAttribute('aria-hidden', 'true')
    this.button.append(icon)
    this.button.addEventListener('click', this.toggle)
    this.container.append(this.button)

    this.message = document.createElement('div')
    this.message.className = 'geolocation-message'
    this.message.setAttribute('role', 'alert')
    this.message.hidden = true
    this.container.append(this.message)

    const dot = document.createElement('div')
    dot.className = 'maplibregl-user-location-dot'
    this.dot = new Marker({ element: dot })
    this.circleElement = document.createElement('div')
    this.circleElement.className = 'maplibregl-user-location-accuracy-circle'
    this.circle = new Marker({ element: this.circleElement, pitchAlignment: 'map' })
    this.setActive(false)
    map.on('move', this.updateRadius)
    return this.container
  }

  onRemove() {
    this.stop()
    this.map.off('move', this.updateRadius)
    this.container.remove()
    this.map = null
  }

  setActive(active) {
    this.active = active
    this.button.setAttribute('aria-pressed', String(active))
    this.button.classList.toggle('maplibregl-ctrl-geolocate-active', active)
    this.setSearching(false)
  }

  setSearching(searching) {
    const label = searching
      ? 'Recherche de la position. Désactiver la géolocalisation'
      : this.active ? 'Désactiver la géolocalisation' : 'Activer la géolocalisation'
    this.button.title = label
    this.button.setAttribute('aria-label', label)
    this.button.setAttribute('aria-busy', String(searching))
    this.button.classList.toggle('maplibregl-ctrl-geolocate-waiting', searching)
  }

  stop() {
    this.generation += 1
    if (this.watchId !== null) {
      navigator.geolocation.clearWatch(this.watchId)
      this.watchId = null
    }
    this.stopQuickWatch()
    this.dot.remove()
    this.circle.remove()
    this.position = null
    this.setActive(false)
  }

  stopQuickWatch() {
    if (this.quickWatchId !== null) {
      navigator.geolocation.clearWatch(this.quickWatchId)
      this.quickWatchId = null
    }
  }

  toggle = () => {
    if (this.active) {
      this.stop()
      this.message.hidden = true
      return
    }
    this.message.hidden = true
    if (!navigator.geolocation) {
      this.showError('La géolocalisation est indisponible. Utilisez une connexion sécurisée et vérifiez les paramètres de votre appareil.')
      return
    }

    this.setActive(true)
    this.setSearching(true)
    const generation = ++this.generation
    const showPosition = (position) => {
      if (!this.active || generation !== this.generation) return
      this.setSearching(false)
      const firstPosition = !this.position
      this.position = position
      const { longitude, latitude, accuracy } = position.coords
      this.circle.setLngLat([longitude, latitude]).addTo(this.map)
      this.dot.setLngLat([longitude, latitude]).addTo(this.map)
      this.updateRadius()
      if (firstPosition) {
        const bounds = LngLatBounds.fromLngLat(new LngLat(longitude, latitude), accuracy)
        this.map.fitBounds(bounds, { padding: 48, maxZoom: Math.max(this.map.getZoom(), 15) })
      }
    }

    this.watchId = navigator.geolocation.watchPosition(
      (position) => {
        if (!this.active || generation !== this.generation) return
        this.stopQuickWatch()
        showPosition(position)
      },
      (error) => {
        if (!this.active || generation !== this.generation) return
        this.stop()
        this.showError(error.code === 1
          ? 'Accès à la position refusé. Vérifiez les autorisations de localisation.'
          : 'Impossible d’obtenir la position. Vérifiez les paramètres de localisation et réessayez.')
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    )
    this.quickWatchId = navigator.geolocation.watchPosition(
      (position) => {
        if (!this.active || generation !== this.generation) return
        this.stopQuickWatch()
        if (!this.position) showPosition(position)
      },
      (error) => {
        if (this.active && generation === this.generation) {
          this.stopQuickWatch()
          console.warn('La position approximative est indisponible.', error.code)
        }
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: QUICK_POSITION_MAX_AGE_MS },
    )
  }

  showError(message) {
    this.message.textContent = message
    this.message.hidden = false
  }

  updateRadius = () => {
    if (!this.position) return
    const location = this.dot.getLngLat()
    const point = this.map.project(location)
    const nearby = this.map.unproject([point.x + 100, point.y])
    const metersPerPixel = location.distanceTo(nearby) / 100
    if (metersPerPixel > 0) {
      const diameter = 2 * this.position.coords.accuracy / metersPerPixel
      this.circleElement.style.width = `${diameter}px`
      this.circleElement.style.height = `${diameter}px`
    }
  }
}
