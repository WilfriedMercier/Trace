import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import Map from './Map.jsx'
import AccountMenu from './AccountMenu.jsx'
import FileImportPanel from './FileImportPanel.jsx'
import ElevationProfilePanel from './ElevationProfilePanel.jsx'
import MagicLinkPanel from './MagicLinkPanel.jsx'
import { parseShareUrl } from './shareUrl.js'
import OfflineMapsPanel from './OfflineMapsPanel.jsx'
import SettingsPanel from './SettingsPanel.jsx'
import SyncDialog from './SyncDialog.jsx'
import { useServerSettings } from './serverApi.js'
import { useSyncStatus } from './sync.js'
import { listOfflineMaps } from './offlineMaps.js'
import { createTrackGeoJson, serializeTrackFile } from './trackFiles.js'
import { combineTracksForElevationProfile } from './elevationProfile.js'
import { baseLayers, overlayLayers } from './layers.js'
import { isNativeApp } from './apiBase.js'
import { useUnavailableLayers } from './serviceStatus.js'
import { clearDrawingDraft, loadDrawingDraft, saveDrawingDraft } from './drawingDraft.js'
import { SEARCH_PROBE_TIMEOUT_MS, SEARCH_RECHECK_MS, SEARCH_TIMEOUT_MS, searchPlaces, watchSearchConnectivity } from './geocoding.js'
import {
  createFolderRecord,
  createHikeRecord,
  createMagicLinkRecord,
  deleteFolderRecord,
  deleteHikeRecord,
  deleteMagicLinkRecord,
  fetchLibrary,
  fetchMagicLinks,
  fetchSharedLink,
  renameFolderRecord,
  saveLayoutRecord,
  saveViewRecord,
  updateHikeRecord,
  updateMagicLinkOrder,
} from './libraryApi.js'

const TRACK_COLORS = [
  '#4e79a7',
  '#f28e2b',
  '#e15759',
  '#76b7b2',
  '#59a14f',
  '#edc949',
  '#af7aa1',
  '#ff9da7',
  '#9c755f',
  '#bab0ab',
]

function getSafeFileStem(value) {
  return (
    value
      .trim()
      .replace(/\.(geojson|json|gpx)$/i, '')
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
      .replace(/[. ]+$/g, '') || 'Nouveau parcours'
  )
}

function getTrackColor(index) {
  if (index < TRACK_COLORS.length) return TRACK_COLORS[index]

  const hue = ((index - TRACK_COLORS.length) * 137.508 + 23) % 360
  const saturation = 0.72
  const lightness = 0.45
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation
  const hueSegment = hue / 60
  const secondComponent = chroma * (1 - Math.abs((hueSegment % 2) - 1))
  const rgb =
    hueSegment < 1
      ? [chroma, secondComponent, 0]
      : hueSegment < 2
        ? [secondComponent, chroma, 0]
        : hueSegment < 3
          ? [0, chroma, secondComponent]
          : hueSegment < 4
            ? [0, secondComponent, chroma]
            : hueSegment < 5
              ? [secondComponent, 0, chroma]
              : [chroma, 0, secondComponent]
  const offset = lightness - chroma / 2
  return `#${rgb
    .map((component) =>
      Math.round((component + offset) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}

function createDrawingTrack(routePoints) {
  return {
    fileId: 'drawing-preview',
    fileName: 'Nouveau parcours.geojson',
    displayName: 'Nouveau parcours',
    color: '#218c55',
    geojson: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: routePoints,
          },
        },
      ],
    },
  }
}

function LayerSwitcher({
  isOpen,
  onOpenChange,
  current,
  onSelect,
  activeOverlays,
  onToggleOverlay,
  unavailable,
}) {
  const [infoKey, setInfoKey] = useState(null)
  const triggerRef = useRef(null)
  const containerRef = useRef(null)
  const [activeTab, setActiveTab] = useState('base')

  const closeMenu = () => {
    onOpenChange(false)
  }

  useEffect(() => {
    if (!isOpen) return undefined

    const closeOnOutsidePointer = (event) => {
      if (!containerRef.current?.contains(event.target)) closeMenu()
    }
    const closeOnEscape = (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      closeMenu()
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer, true)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer, true)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [isOpen])

  const renderUnavailableInfo = (key, layer) =>
    unavailable.has(key) && (
      <>
        <button
          type="button"
          className="layer-switcher-info"
          aria-label={`${layer.name} : service indisponible`}
          aria-expanded={infoKey === key}
          onClick={() => setInfoKey((open) => (open === key ? null : key))}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v6" />
            <circle cx="12" cy="7.5" r="1" fill="currentColor" stroke="none" />
          </svg>
        </button>
        {infoKey === key && (
          <div className="layer-switcher-info-popup" role="alert">
            Le service « {layer.name} » est actuellement indisponible. Une
            nouvelle vérification a lieu toutes les minutes.
          </div>
        )}
      </>
    )

  return (
    <div
      ref={containerRef}
      className={`layer-switcher${isOpen ? ' is-open' : ''}`}
    >
      <button
        ref={triggerRef}
        type="button"
        className="layer-switcher-trigger"
        aria-label={`Couches de carte (fond actuel : ${baseLayers[current].name})`}
        aria-expanded={isOpen}
        aria-controls="layer-switcher-menu"
        onClick={() => onOpenChange(!isOpen)}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="22"
          height="22"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m12 3 9 5-9 5-9-5 9-5Z" />
          <path d="m3 12 9 5 9-5M3 16l9 5 9-5" />
        </svg>
      </button>
      <div
        id="layer-switcher-menu"
        className="layer-switcher-menu"
        aria-hidden={!isOpen}
      >
        <div className="layer-switcher-tabs" role="tablist" aria-label="Types de couche">
          {[
            { id: 'base', label: 'Fonds de carte' },
            { id: 'overlays', label: 'Surcouches' },
          ].map((tab) => (
            <button
              key={tab.id}
              id={`layer-switcher-tab-${tab.id}`}
              type="button"
              role="tab"
              className={`layer-switcher-tab${activeTab === tab.id ? ' active' : ''}`}
              aria-selected={activeTab === tab.id}
              aria-controls="layer-switcher-panel"
              tabIndex={activeTab === tab.id ? 0 : -1}
              data-layer-tab={tab.id}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
                event.preventDefault()
                const nextTab = activeTab === 'base' ? 'overlays' : 'base'
                setActiveTab(nextTab)
                event.currentTarget.parentElement
                  ?.querySelector(`[data-layer-tab="${nextTab}"]`)
                  ?.focus()
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div
          id="layer-switcher-panel"
          className="layer-switcher-panel"
          role="tabpanel"
          aria-labelledby={`layer-switcher-tab-${activeTab}`}
        >
          {activeTab === 'base'
            ? Object.entries(baseLayers).map(([key, layer]) => (
                <div className="layer-switcher-item" key={key}>
                  <button
                    type="button"
                    className={`layer-switcher-option${key === current ? ' active' : ''}`}
                    aria-pressed={key === current}
                    disabled={unavailable.has(key)}
                    onClick={() => {
                      onSelect(key)
                      closeMenu()
                      triggerRef.current?.focus()
                    }}
                  >
                    <img className="layer-switcher-preview" src={layer.preview} alt="" />
                    <span>{layer.name}</span>
                  </button>
                  {renderUnavailableInfo(key, layer)}
                </div>
              ))
            : Object.entries(overlayLayers).map(([key, layer]) => {
                const isActive = activeOverlays.includes(key)
                return (
                  <div className="layer-switcher-item" key={key}>
                    <button
                      type="button"
                      className={`layer-switcher-option is-overlay${isActive ? ' active' : ''}`}
                      aria-pressed={isActive}
                      disabled={unavailable.has(key)}
                      onClick={() => onToggleOverlay(key)}
                    >
                      <img
                        className="layer-switcher-preview"
                        src={layer.preview}
                        alt=""
                      />
                      <span>{layer.name}</span>
                      {!unavailable.has(key) && (
                        <span
                          className="layer-switcher-overlay-indicator"
                          aria-hidden="true"
                        >
                          {isActive ? (
                            <svg viewBox="0 0 20 20" fill="none">
                              <path d="m4 10 4 4 8-8" />
                            </svg>
                          ) : null}
                        </span>
                      )}
                    </button>
                    {renderUnavailableInfo(key, layer)}
                  </div>
                )
              })}
        </div>
      </div>
    </div>
  )
}

function TerrainToggle({ is3dEnabled, onToggle }) {
  const [isPreviewing, setIsPreviewing] = useState(false)
  const [isAnimating, setIsAnimating] = useState(false)

  return (
    <button
      type="button"
      className={`terrain-toggle${is3dEnabled ? ' is-3d' : ''}${isPreviewing ? ' is-previewing' : ''}${isAnimating ? ' is-animating' : ''}`}
      aria-label={is3dEnabled ? 'Désactiver la vue 3D' : 'Activer la vue 3D'}
      aria-pressed={is3dEnabled}
      onMouseEnter={() => setIsPreviewing(true)}
      onMouseLeave={() => setIsPreviewing(false)}
      onClick={(event) => {
        setIsPreviewing(false)
        setIsAnimating(true)
        onToggle(!is3dEnabled)
        if (event.detail > 0) event.currentTarget.blur()
      }}
    >
      <span className="terrain-toggle-mode" aria-hidden="true">
        <span
          key={is3dEnabled ? '3d' : '2d'}
          className="terrain-toggle-label terrain-toggle-current"
          onAnimationEnd={() => setIsAnimating(false)}
        >
          {is3dEnabled ? '3D' : '2D'}
        </span>
        <span className="terrain-toggle-label terrain-toggle-preview">
          {is3dEnabled ? '2D' : '3D'}
        </span>
      </span>
    </button>
  )
}

function DrawingPathControl({ isActive, onToggle, disabled }) {
  return (
    <button
      type="button"
      className={`drawing-path-trigger${isActive ? ' is-active' : ''}`}
      aria-label={isActive ? 'Quitter le traçage' : 'Tracer une randonnée'}
      aria-pressed={isActive}
      title={isActive ? 'Quitter le traçage' : 'Tracer une randonnée'}
      onClick={onToggle}
      disabled={disabled}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        width="22"
        height="22"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="m14 5 5 5M4 20l4.4-.9L19.7 7.8a2.1 2.1 0 0 0-3-3L5.3 16.1 4 20Z" />
        <path d="M5 15.5 8.5 19" />
      </svg>
    </button>
  )
}

function ElevationControl({
  value,
  onChange,
  activeControl,
  onActivate,
  onDeactivate,
}) {
  const inputId = useId()
  const inputRef = useRef(null)

  useEffect(() => {
    if (activeControl === 'elevation') inputRef.current?.focus()
  }, [activeControl])

  const handleFocusLeave = (event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      onDeactivate('elevation')
    }
  }

  const handleMouseLeave = (event) => {
    event.currentTarget.querySelector(':focus')?.blur()
    onDeactivate('elevation')
  }

  return (
    <div
      className={`elevation-control${activeControl === 'search' ? ' is-collapsed' : ''}`}
      onFocusCapture={() => onActivate('elevation')}
      onBlur={handleFocusLeave}
      onMouseLeave={handleMouseLeave}
    >
      <label
        className="elevation-icon"
        htmlFor={inputId}
        title="Exagération du relief"
        onClick={() => onActivate('elevation')}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="22"
          height="22"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m3 19 6-12 4 8 3-5 5 9H3Z" />
          <path d="M7 15h2m4 0h2" />
        </svg>
      </label>
      <div className="elevation-panel">
        <div className="elevation-label">
          <label htmlFor={inputId}>Relief</label>
          <span className="elevation-value">
            <output>{value.toFixed(1)}×</output>
            {value !== 1 && (
              <button
                type="button"
                className="elevation-reset"
                aria-label="Réinitialiser le relief à 1×"
                title="Réinitialiser le relief à 1×"
                onClick={() => onChange(1)}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="16"
                  height="16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                >
                  <path d="m6 6 12 12M18 6 6 18" />
                </svg>
              </button>
            )}
          </span>
        </div>
        <input
          ref={inputRef}
          id={inputId}
          type="range"
          min="0.5"
          max="10"
          step="0.1"
          value={value}
          aria-label="Facteur d'exagération du relief"
          onChange={(event) => onChange(Number(event.target.value))}
          onPointerUp={(event) => event.currentTarget.blur()}
        />
      </div>
    </div>
  )
}

function PlaceSearch({
  onSelect,
  is3dEnabled,
  activeControl,
  onActivate,
  onDeactivate,
  closeSignal,
}) {
  const inputId = useId()
  const inputRef = useRef(null)
  const containerRef = useRef(null)
  const requestRef = useRef(null)
  const connectedRef = useRef(!isNativeApp && navigator.onLine)
  const ignoreKeyboardHideRef = useRef(false)
  const connectionGenerationRef = useRef(0)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')
  const [isCollapsed, setIsCollapsed] = useState(false)
  const [isPinnedOpen, setIsPinnedOpen] = useState(false)
  const [availability, setAvailability] = useState(
    () => isNativeApp ? 'checking' : !navigator.onLine ? 'unavailable' : 'available',
  )
  const [connectionVersion, setConnectionVersion] = useState(0)

  useEffect(() => {
    if (availability === 'available') setError('')
  }, [availability])

  useEffect(() => {
    let initial = true
    return watchSearchConnectivity((online) => {
      connectedRef.current = online
      if (!initial) connectionGenerationRef.current += 1
      if (online) {
        if (isNativeApp && !initial) setConnectionVersion((version) => version + 1)
        initial = false
        setAvailability(isNativeApp ? 'checking' : 'available')
        return
      }
      initial = false
      requestRef.current?.abort()
      requestRef.current = null
      setResults([])
      setIsLoading(false)
      setIsPinnedOpen(false)
      setAvailability('unavailable')
    }, isNativeApp)
  }, [])

  useEffect(() => {
    if (!isNativeApp || availability === 'available') return
    if (availability === 'unavailable') {
      const timer = setTimeout(() => {
        if (connectedRef.current) setAvailability('checking')
      }, SEARCH_RECHECK_MS)
      return () => clearTimeout(timer)
    }
    if (!connectedRef.current) {
      setAvailability('unavailable')
      return
    }
    const controller = new AbortController()
    const generation = connectionGenerationRef.current
    const timer = setTimeout(() => controller.abort(
      new DOMException('Search timed out.', 'TimeoutError'),
    ), SEARCH_PROBE_TIMEOUT_MS)
    searchPlaces('Paris', controller.signal).then(
      () => {
        if (!controller.signal.aborted && connectedRef.current &&
            generation === connectionGenerationRef.current) {
          setAvailability('available')
        }
      },
      () => {
        if (generation !== connectionGenerationRef.current) return
        if (!controller.signal.aborted || controller.signal.reason?.name === 'TimeoutError') {
          setAvailability('unavailable')
        }
      },
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [availability, connectionVersion])

  useEffect(
    () => () => {
      requestRef.current?.abort()
      requestRef.current = null
    },
    [],
  )

  const handleQueryChange = (event) => {
    requestRef.current?.abort()
    requestRef.current = null
    setQuery(event.target.value)
    setResults([])
    setIsLoading(false)
    setError('')
    setIsPinnedOpen(event.target.value.length > 0)
  }

  const resetSearch = useCallback(() => {
    ignoreKeyboardHideRef.current = false
    requestRef.current?.abort()
    requestRef.current = null
    setQuery('')
    setResults([])
    setIsLoading(false)
    setError('')
    setIsPinnedOpen(false)
  }, [])

  useEffect(() => {
    if (activeControl === 'elevation') resetSearch()
  }, [activeControl, resetSearch])

  useEffect(() => {
    if (!closeSignal) return
    resetSearch()
    setIsCollapsed(true)
    inputRef.current?.blur()
  }, [closeSignal, resetSearch])

  useEffect(() => {
    if (!isNativeApp || (activeControl !== 'search' && !isPinnedOpen)) return
    const handleKeyboardHidden = () => {
      if (ignoreKeyboardHideRef.current) return
      resetSearch()
      setIsCollapsed(true)
      inputRef.current?.blur()
      onDeactivate('search')
    }
    window.addEventListener('trace-keyboard-hidden', handleKeyboardHidden)
    return () => window.removeEventListener('trace-keyboard-hidden', handleKeyboardHidden)
  }, [activeControl, isPinnedOpen, onDeactivate, resetSearch])

  useEffect(() => {
    if (activeControl !== 'search' && !isPinnedOpen) return
    const closeOnOutsidePointer = (event) => {
      if (containerRef.current?.contains(event.target)) return
      resetSearch()
      setIsCollapsed(true)
      inputRef.current?.blur()
      onDeactivate('search')
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer, true)
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer, true)
  }, [activeControl, isPinnedOpen, onDeactivate, resetSearch])

  const clearSearch = () => {
    resetSearch()
    inputRef.current?.focus()
  }

  const handleFocusLeave = (event) => {
    if (!event.relatedTarget) return
    if (event.currentTarget.contains(event.relatedTarget)) return
    resetSearch()
    onDeactivate('search')
  }

  const handleEscape = (event) => {
    if (event.key !== 'Escape') return

    event.preventDefault()
    resetSearch()
    setIsCollapsed(true)
    inputRef.current?.blur()
  }

  const handleSearch = async (event) => {
    event.preventDefault()
    const searchTerm = query.trim()
    if (!searchTerm || availability !== 'available') return

    ignoreKeyboardHideRef.current = true
    inputRef.current?.blur()
    requestRef.current?.abort()
    const controller = new AbortController()
    requestRef.current = controller
    setIsPinnedOpen(true)
    setIsLoading(true)
    setResults([])
    setError('')

    const timeout = isNativeApp
      ? setTimeout(() => controller.abort(
          new DOMException('Search timed out.', 'TimeoutError'),
        ), SEARCH_TIMEOUT_MS)
      : null
    try {
      const features = await searchPlaces(searchTerm, controller.signal)
      if (requestRef.current !== controller || controller.signal.aborted) return
      const places = features.filter((feature) => {
        if (!feature || typeof feature !== 'object') return false
        const coordinates = feature.geometry?.coordinates
        return (
          feature.geometry?.type === 'Point' &&
          Array.isArray(coordinates) &&
          coordinates.length >= 2 &&
          Number.isFinite(coordinates[0]) &&
          Number.isFinite(coordinates[1]) &&
          typeof feature.properties?.label === 'string' &&
          feature.properties.label.trim().length > 0
        )
      })

      setResults(places)
      if (places.length === 0) setError('Aucun lieu trouvé.')
    } catch (requestError) {
      if (requestRef.current !== controller) return
      if (controller.signal.aborted && controller.signal.reason?.name !== 'TimeoutError') return
      if (isNativeApp) setAvailability('unavailable')
      setError('La recherche est indisponible. Réessayez.')
    } finally {
      clearTimeout(timeout)
      if (requestRef.current === controller) {
        requestRef.current = null
        setIsLoading(false)
      }
    }
  }

  const handleSelect = (feature) => {
    onSelect({
      label: feature.properties.label,
      coordinates: feature.geometry.coordinates,
    })
    setQuery(feature.properties.label)
    setResults([])
    setIsPinnedOpen(false)
    onDeactivate('search')
    inputRef.current?.blur()
  }

  return (
    <div
      ref={containerRef}
      className={`place-search${is3dEnabled ? ' is-3d' : ''}${availability !== 'available' ? ' is-unavailable' : ''}${isPinnedOpen ? ' is-open' : ''}${isCollapsed || activeControl === 'elevation' ? ' is-collapsed' : ''}`}
      onMouseEnter={() => { if (!isNativeApp) setIsCollapsed(false) }}
      onMouseLeave={() => { if (!isNativeApp) setIsCollapsed(false) }}
      onFocusCapture={() => {
        setIsCollapsed(false)
        onActivate('search')
      }}
      onBlur={handleFocusLeave}
    >
      <form className="place-search-form" role="search" aria-busy={isLoading} onSubmit={handleSearch}>
        <button
          type="button"
          className="place-search-icon"
          aria-label={availability === 'available' ? 'Rechercher un lieu' : 'Recherche indisponible'}
          title={availability === 'available' ? 'Rechercher un lieu' : 'Recherche indisponible'}
          disabled={availability !== 'available'}
          onClick={() => {
            setIsCollapsed(false)
            requestAnimationFrame(() => inputRef.current?.focus())
          }}
        >
          {isLoading ? (
            <span className="place-search-spinner" aria-hidden="true" />
          ) : (
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              width="22"
              height="22"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            >
              <circle cx="10.8" cy="10.8" r="6.8" />
              <path d="m16 16 4.5 4.5" />
            </svg>
          )}
        </button>
        <label className="sr-only" htmlFor={inputId}>
          Rechercher un lieu en France
        </label>
        <input
          ref={inputRef}
          id={inputId}
          className="place-search-input"
          type="text"
          inputMode="search"
          value={query}
          onChange={handleQueryChange}
          onFocus={() => { ignoreKeyboardHideRef.current = false }}
          onKeyDown={handleEscape}
          placeholder="Rechercher un lieu"
          autoComplete="off"
          disabled={availability !== 'available'}
        />
        {query && (
          <button
            type="button"
            className="place-search-clear"
            aria-label="Effacer la recherche"
            onClick={clearSearch}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              width="16"
              height="16"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        )}
        <button
          type="submit"
          className="place-search-submit"
          onPointerDown={() => { ignoreKeyboardHideRef.current = true }}
          disabled={availability !== 'available' || isLoading || query.trim().length === 0}
        >
          Rechercher
        </button>
      </form>

      {(availability !== 'available' || isLoading || error || results.length > 0) && (
        <div className="place-search-results" aria-live="polite">
          {availability !== 'available' && (
            <div className="place-search-message">
              {availability === 'checking'
                ? 'Vérification de la recherche…'
                : 'La recherche est indisponible. Nouvelle vérification automatique.'}
            </div>
          )}
          {isLoading && <div className="place-search-message">Recherche…</div>}
          {availability === 'available' && error && <div className="place-search-message">{error}</div>}
          {results.map((feature, index) => (
            <button
              type="button"
              className="place-search-result"
              key={`${feature.properties.id ?? feature.properties.label}-${index}`}
              onClick={() => handleSelect(feature)}
            >
              <span>{feature.properties.label}</span>
              {feature.properties.context && (
                <small>{feature.properties.context}</small>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// Light is the fallback when the device theme is unavailable.
function getDeviceTheme() {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light'
}

export default function App() {
  const [selected, setSelected] = useState('plan')
  const [activeOverlays, setActiveOverlays] = useState([])
  const serviceUnavailableLayers = useUnavailableLayers()
  const [hasOfflineMaps, setHasOfflineMaps] = useState(isNativeApp ? null : false)
  const unavailableLayers = useMemo(() => {
    if (!isNativeApp || !hasOfflineMaps) return serviceUnavailableLayers
    const available = new Set(serviceUnavailableLayers)
    available.delete('plan')
    return available
  }, [serviceUnavailableLayers, hasOfflineMaps])
  const [theme, setTheme] = useState(getDeviceTheme)
  const hasChosenThemeRef = useRef(false)
  const [is3dEnabled, setIs3dEnabled] = useState(false)
  const [elevationFactor, setElevationFactor] = useState(1)
  const [searchTarget, setSearchTarget] = useState(null)
  const [restoreView, setRestoreView] = useState(null)
  const viewTimerRef = useRef(null)
  const [activeControl, setActiveControl] = useState(null)
  const [searchCloseSignal, setSearchCloseSignal] = useState(0)
  const [isLayerSwitcherOpen, setIsLayerSwitcherOpen] = useState(false)
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false)
  const [isHikePanelOpen, setIsHikePanelOpen] = useState(false)
  const [tracks, setTracks] = useState([])
  const [hikeResetSignal, setHikeResetSignal] = useState(0)
  const [libraryFolders, setLibraryFolders] = useState({ version: 0, folders: [], folderByFileId: {} })
  const [magicLinks, setMagicLinks] = useState([])
  const [isMagicPanelOpen, setIsMagicPanelOpen] = useState(false)
  const [isOfflineMapsOpen, setIsOfflineMapsOpen] = useState(false)
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const server = useServerSettings()
  const [account, setAccount] = useState(null)
  const [isSyncOpen, setIsSyncOpen] = useState(false)
  const [persistTick, setPersistTick] = useState(0)
  const [syncNotice, setSyncNotice] = useState(null)
  const [selectingOfflineMap, setSelectingOfflineMap] = useState(false)
  const [offlineSelectionControlsHeight, setOfflineSelectionControlsHeight] = useState(0)
  const [offlineBounds, setOfflineBounds] = useState(null)
  const [offlineMapTarget, setOfflineMapTarget] = useState(null)
  const [offlineMapsVersion, setOfflineMapsVersion] = useState(0)
  useEffect(() => {
    if (!isNativeApp) return
    let active = true
    listOfflineMaps().then(
      (maps) => { if (active) setHasOfflineMaps(maps.some((map) => (map.completedTiles ?? (map.status === 'ready' ? map.tileCount : 0)) > (map.missingTiles ?? 0))) },
      (error) => {
        console.error('Impossible de charger les cartes hors ligne.', error)
        if (active) setHasOfflineMaps(false)
      },
    )
    return () => { active = false }
  }, [offlineMapsVersion])
  useEffect(() => {
    if (!isNativeApp || !hasOfflineMaps) return
    const showOfflineLayer = () => {
      if (!navigator.onLine) setSelected('plan')
    }
    window.addEventListener('offline', showOfflineLayer)
    showOfflineLayer()
    return () => window.removeEventListener('offline', showOfflineLayer)
  }, [hasOfflineMaps])
  const [hikePanelCloseSignal, setHikePanelCloseSignal] = useState(0)
  const [magicModal, setMagicModal] = useState(null)
  const [magicName, setMagicName] = useState('')
  const [magicError, setMagicError] = useState('')
  const [isMagicSaving, setIsMagicSaving] = useState(false)
  const magicDialogRef = useRef(null)
  const magicDeleteDialogRef = useRef(null)
  const [magicDeletion, setMagicDeletion] = useState(null)
  const [sharedTarget, setSharedTarget] = useState(() =>
    parseShareUrl(window.location.href),
  )
  const shareToken = sharedTarget?.token ?? null
  const [sharedInfo, setSharedInfo] = useState({ name: '', error: '' })
  const [isLoggedIn, setIsLoggedIn] = useState(false)
  const isLoggedInRef = useRef(false)
  const persistQueueRef = useRef(Promise.resolve())
  const sessionGenerationRef = useRef(0)
  const lastLayoutKeyRef = useRef('')
  const layoutTimerRef = useRef(null)
  const [centerTarget, setCenterTarget] = useState(null)
  const [activeProfileFileId, setActiveProfileFileId] = useState(null)
  const [folderProfile, setFolderProfile] = useState(null)
  const [profilePanelHeight, setProfilePanelHeight] = useState(null)
  const [hoveredPoint, setHoveredPoint] = useState(null)
  const [isDrawingPath, setIsDrawingPath] = useState(false)
  const [drawingPoints, setDrawingPoints] = useState([])
  const [drawingRoute, setDrawingRoute] = useState([])
  const [drawingRouteCommand, setDrawingRouteCommand] = useState({
    id: 0,
    shouldRoute: false,
  })
  const [isRouteLoading, setIsRouteLoading] = useState(false)
  const [drawingMode, setDrawingMode] = useState('road')
  const [drawingModes, setDrawingModes] = useState([])
  const drawingModesRef = useRef(drawingModes)
  const drawingPointsRef = useRef(drawingPoints)
  const drawingRouteRef = useRef(drawingRoute)
  const discardDrawingDialogRef = useRef(null)
  const drawingModalRef = useRef(null)
  const [isDiscardDrawingDialogOpen, setIsDiscardDrawingDialogOpen] =
    useState(false)
  const [drawingModal, setDrawingModal] = useState(null)
  const [drawingModalError, setDrawingModalError] = useState('')
  const [isDrawingSaving, setIsDrawingSaving] = useState(false)
  const [drawingTitle, setDrawingTitle] = useState('')
  const [exportFileName, setExportFileName] = useState('')
  const [exportFormat, setExportFormat] = useState('geojson')
  const [undoDrawingSnapshots, setUndoDrawingSnapshots] = useState([])
  const [redoDrawingSnapshots, setRedoDrawingSnapshots] = useState([])
  const [drawingError, setDrawingError] = useState('')
  const [draftReady, setDraftReady] = useState(!isNativeApp)
  const [draftStorageError, setDraftStorageError] = useState('')
  const [isAppVisible, setIsAppVisible] = useState(
    () => !isNativeApp || document.visibilityState !== 'hidden',
  )
  drawingPointsRef.current = drawingPoints
  drawingRouteRef.current = drawingRoute

  const updateDrawingRoute = (route) => {
    drawingRouteRef.current = route
    setDrawingRoute(route)
  }

  const restoreDrawingSnapshot = (snapshot) => {
    drawingPointsRef.current = snapshot.points
    drawingModesRef.current = snapshot.modes
    setDrawingPoints(snapshot.points)
    setDrawingModes(snapshot.modes)
    updateDrawingRoute(snapshot.route)
  }

  useEffect(() => {
    const dialog = discardDrawingDialogRef.current
    if (!dialog) return
    if (isDiscardDrawingDialogOpen && !dialog.open) dialog.showModal()
    if (!isDiscardDrawingDialogOpen && dialog.open) dialog.close()
  }, [isDiscardDrawingDialogOpen])

  useEffect(() => {
    const dialog = magicDialogRef.current
    if (!dialog) return
    if (magicModal && !dialog.open) dialog.showModal()
    if (!magicModal && dialog.open) dialog.close()
  }, [magicModal])

  useEffect(() => {
    const dialog = magicDeleteDialogRef.current
    if (!dialog) return
    if (magicDeletion && !dialog.open) dialog.showModal()
    if (!magicDeletion && dialog.open) dialog.close()
  }, [magicDeletion])

  useEffect(() => {
    if (!shareToken) return undefined
    let isCurrent = true
    fetchSharedLink(shareToken, sharedTarget.origin)
      .then(({ name, hikes }) => {
        if (!isCurrent) return
        setSharedInfo({ name, error: '' })
        setTracks(
          hikes.map((hike) => ({
            fileId: hike.id,
            fileName: hike.fileName,
            displayName: hike.displayName ?? undefined,
            color: hike.color,
            geojson: hike.geojson,
          })),
        )
        if (hikes.length > 0) {
          const fileIds = hikes.map((hike) => hike.id)
          if (hikes.length > 1) {
            setFolderProfile({
              name,
              fileIds,
              folderId: 'shared-link',
            })
            setActiveProfileFileId(null)
          } else {
            setFolderProfile(null)
            setActiveProfileFileId(hikes[0].id)
          }
          setCenterTarget({
            fileIds,
            reserveProfileSpace: true,
          })
        }
      })
      .catch(() => {
        if (isCurrent) {
          setSharedInfo({ name: '', error: 'Ce lien magique est invalide ou a été supprimé.' })
        }
      })
    return () => {
      isCurrent = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shareToken, sharedTarget?.origin])

  const handleHikePanelOpenChange = useCallback((isOpen) => {
    setIsHikePanelOpen(isOpen)
    if (isOpen) setIsMagicPanelOpen(false)
  }, [])

  const openMagicPanel = () => {
    setIsMagicPanelOpen(true)
    setHikePanelCloseSignal((signal) => signal + 1)
  }

  const [magicFocus, setMagicFocus] = useState(null)
  const [liveLayout, setLiveLayout] = useState(null)
  const [folderNames, setFolderNames] = useState({})

  const openMagicModal = ({ hikeIds, defaultName, folderId }) => {
    const existing = displayedMagicLinks.find((link) =>
      folderId
        ? link.folderId === folderId
        : !link.folderId && link.hikeIds.length === 1 && hikeIds.length === 1 && link.hikeIds[0] === hikeIds[0],
    )
    if (existing) {
      setMagicFocus({ id: existing.id })
      openMagicPanel()
      return
    }

    setMagicName(defaultName ?? '')
    setMagicError('')
    setMagicModal({ hikeIds, folderId })
  }

  const createMagicLink = async (event) => {
    event.preventDefault()
    const name = magicName.trim()
    if (!name || !magicModal || isMagicSaving) return
    const generation = sessionGenerationRef.current
    setIsMagicSaving(true)
    setMagicError('')
    try {
      await persistQueueRef.current
      const link = {
        id: crypto.randomUUID(),
        name,
        hikeIds: magicModal.hikeIds,
        ...(magicModal.folderId ? { folderId: magicModal.folderId } : {}),
      }
      const { token } = await createMagicLinkRecord(link)
      if (generation !== sessionGenerationRef.current) return
      setMagicLinks((current) => [...current, { ...link, token }])
      setMagicModal(null)
      openMagicPanel()
    } catch (linkError) {
      setMagicError(linkError.message || 'Impossible de créer le lien magique.')
    } finally {
      setIsMagicSaving(false)
    }
  }

  const deleteMagicLink = (id) => {
    setMagicLinks((current) => current.filter((link) => link.id !== id))
    persist(() => deleteMagicLinkRecord(id))
  }

  // Folder links always mirror the current name and content of their folder.
  const displayedMagicLinks = magicLinks.map((link) => {
    if (!link.folderId) return link
    const folderName =
      folderNames[link.folderId] ??
      libraryFolders.folders.find((item) => item.id === link.folderId)?.name
    if (folderName === undefined) return link
    const placements =
      liveLayout ??
      tracks.map((track) => ({
        id: track.fileId,
        folderId: libraryFolders.folderByFileId[track.fileId] ?? null,
      }))
    return {
      ...link,
      name: folderName,
      hikeIds: placements
        .filter((hike) => hike.folderId === link.folderId)
        .map((hike) => hike.id),
    }
  })

  const reorderMagicLinkHikes = (id, hikeIds) => {
    setMagicLinks((current) =>
      current.map((link) =>
        link.id === id ? { ...link, hikeIds } : link,
      ),
    )
    persist(() => updateMagicLinkOrder(id, hikeIds))
  }

  useEffect(() => {
    const dialog = drawingModalRef.current
    if (!dialog) return
    if (drawingModal && !dialog.open) dialog.showModal()
    if (!drawingModal && dialog.open) dialog.close()
  }, [drawingModal])

  const activeProfileTrack = tracks.find(
    (track) => track.fileId === activeProfileFileId,
  )
  const folderProfileTracks = useMemo(() => {
    if (!folderProfile) return []
    return folderProfile.fileIds
      .map((fileId) => tracks.find((track) => track.fileId === fileId))
      .filter(Boolean)
  }, [folderProfile, tracks])
  const totalFolderTrack = useMemo(
    () =>
      folderProfile && folderProfileTracks.length > 0
        ? combineTracksForElevationProfile(
            folderProfileTracks,
            folderProfile.name,
          )
        : null,
    [folderProfile, folderProfileTracks],
  )
  const drawingTrack = useMemo(
    () => createDrawingTrack(drawingRoute),
    [drawingRoute],
  )
  const profileTrack = isDrawingPath
    ? drawingTrack
    : folderProfile
      ? activeProfileTrack ?? totalFolderTrack
      : activeProfileTrack

  const handleTerrainToggle = (enabled) => {
    if (enabled) setElevationFactor(1)
    setActiveControl(null)
    setIs3dEnabled(enabled)
  }

  const deactivateControl = (control) => {
    setActiveControl((active) => (active === control ? null : active))
  }

  const centerOnTracks = (fileIds, reserveProfileSpace = false) => {
    if (fileIds.length === 0) return
    setCenterTarget({ fileIds, reserveProfileSpace })
  }

  const centerOnTrack = (fileId) => {
    centerOnTracks([fileId], true)
  }

  const selectFolderProfile = (selectionId) => {
    setActiveProfileFileId(selectionId)
    setHoveredPoint(null)
    if (!folderProfile) return
    if (selectionId === null) {
      centerOnTracks(folderProfile.fileIds, true)
    } else {
      centerOnTrack(selectionId)
    }
  }

  const navigateFolderProfile = (direction) => {
    if (!folderProfile || folderProfileTracks.length < 2) return
    const selectionIds = [
      null,
      ...folderProfileTracks.map(({ fileId }) => fileId),
    ]
    const currentIndex = Math.max(
      0,
      selectionIds.indexOf(activeProfileFileId),
    )
    const nextIndex =
      (currentIndex + direction + selectionIds.length) % selectionIds.length
    selectFolderProfile(selectionIds[nextIndex])
  }

  // Database writes run one after the other so they reach the server in the
  // order the user made them.
  const persist = (operation) => {
    if (!isLoggedInRef.current) return
    const generation = sessionGenerationRef.current
    persistQueueRef.current = persistQueueRef.current.then(async () => {
      if (generation !== sessionGenerationRef.current) return
      try {
        await operation()
      } catch (persistError) {
        console.error(persistError)
      }
      setPersistTick((tick) => tick + 1)
    })
  }

  const persistView = (view) => {
    if (!isLoggedInRef.current) return
    clearTimeout(viewTimerRef.current)
    viewTimerRef.current = setTimeout(
      () => persist(() => saveViewRecord(view)),
      1000,
    )
  }

  const renameTrack = (fileId, displayName) => {
    setTracks((currentTracks) =>
      currentTracks.map((track) =>
        track.fileId === fileId ? { ...track, displayName } : track,
      ),
    )
    persist(() => updateHikeRecord(fileId, { displayName }))
  }

  const changeTrackColor = (fileId, color) => {
    setTracks((currentTracks) =>
      currentTracks.map((track) =>
        track.fileId === fileId ? { ...track, color } : track,
      ),
    )
    persist(() => updateHikeRecord(fileId, { color }))
  }

  const persistLayout = (layout) => {
    setLiveLayout(layout.hikes)
    setFolderProfile((current) => {
      if (!current) return current
      const orderedFileIds = layout.hikes
        .filter((hike) => hike.folderId === current.folderId)
        .map((hike) => hike.id)
      if (
        orderedFileIds.length === current.fileIds.length &&
        orderedFileIds.every((id, index) => id === current.fileIds[index])
      ) {
        return current
      }
      return { ...current, fileIds: orderedFileIds }
    })

    if (!isLoggedInRef.current) return
    const key = JSON.stringify(layout)
    if (key === lastLayoutKeyRef.current) return

    clearTimeout(layoutTimerRef.current)
    layoutTimerRef.current = setTimeout(() => {
      lastLayoutKeyRef.current = key
      persist(() => saveLayoutRecord(layout))
    }, 50)
  }

  const deleteTrack = (fileId) => {
    persist(() => deleteHikeRecord(fileId))
    setMagicLinks((current) =>
      current.map((link) => ({
        ...link,
        hikeIds: link.hikeIds.filter((id) => id !== fileId),
      })),
    )
    setTracks((currentTracks) =>
      currentTracks.filter((track) => track.fileId !== fileId),
    )
    setCenterTarget((currentTarget) =>
      currentTarget?.fileId === fileId ? null : currentTarget,
    )
    if (activeProfileFileId === fileId) {
      setActiveProfileFileId(null)
      setHoveredPoint(null)
    }
  }

  const clearHikes = () => {
    setLiveLayout(null)
    setFolderNames({})
    setTracks([])
    setMagicLinks([])
    setIsMagicPanelOpen(false)
    setMagicModal(null)
    setHikeResetSignal((signal) => signal + 1)
    setCenterTarget(null)
    setActiveProfileFileId(null)
    setFolderProfile(null)
    setHoveredPoint(null)
    setIsDrawingPath(false)
    setDrawingPoints([])
    updateDrawingRoute([])
    setIsRouteLoading(false)
    drawingPointsRef.current = []
    setDrawingRouteCommand((command) => ({
      id: command.id + 1,
      shouldRoute: false,
    }))
    setUndoDrawingSnapshots([])
    setRedoDrawingSnapshots([])
    setDrawingError('')
  }

  const flushPersistQueue = useCallback(() => persistQueueRef.current, [])
  const libraryChangeKey = [
    tracks.map((track) => `${track.fileId}:${track.displayName ?? ''}:${track.color}`).join(),
    libraryFolders.folders.map((folder) => `${folder.id}:${folder.name}`).join(),
    JSON.stringify(libraryFolders.folderByFileId),
    persistTick,
  ].join('|')
  const canSync = isNativeApp && Boolean(account) && server.isReachable
  const { status: syncStatus, canDownload, canUpload, refresh: refreshSyncStatus } = useSyncStatus({
    enabled: canSync && !shareToken,
    paused: isSyncOpen,
    onAutoSynced: (hasDownloads) => {
      if (hasDownloads) handleSessionChange({ email: 'local' })
    },
    url: server.url,
    flush: flushPersistQueue,
    changeKey: libraryChangeKey,
  })

  // Magic links live on the server, so the Android app only lists them when logged in.
  useEffect(() => {
    if (!isNativeApp || shareToken) return undefined
    if (!account || !server.isReachable) {
      setMagicLinks([])
      return undefined
    }
    let isCurrent = true
    fetchMagicLinks()
      .then((links) => {
        if (isCurrent) setMagicLinks(links)
      })
      .catch(() => {})
    return () => {
      isCurrent = false
    }
  }, [account, server.isReachable, shareToken, isMagicPanelOpen])

  useEffect(() => {
    if (!syncNotice) return undefined
    const timer = setTimeout(() => setSyncNotice(null), 3500)
    return () => clearTimeout(timer)
  }, [syncNotice])

  const handleSessionChange = (user) => {
    sessionGenerationRef.current += 1
    const generation = sessionGenerationRef.current
    clearTimeout(layoutTimerRef.current)
    persistQueueRef.current = Promise.resolve()
    isLoggedInRef.current = Boolean(user)
    clearTimeout(viewTimerRef.current)
    setIsLoggedIn(Boolean(user))
    lastLayoutKeyRef.current = ''
    clearHikes()
    setLibraryFolders((current) => ({
      version: current.version + 1,
      folders: [],
      folderByFileId: {},
    }))
    if (!user) return

    fetchLibrary()
      .then(({ folders, hikes, magicLinks: links, lastView }) => {
        if (generation !== sessionGenerationRef.current) return
        if (lastView) setRestoreView(lastView)
        const folderByFileId = Object.fromEntries(
          hikes
            .filter((hike) => hike.folderId)
            .map((hike) => [hike.id, hike.folderId]),
        )
        lastLayoutKeyRef.current = JSON.stringify({
          folders: folders.map((folder) => folder.id),
          hikes: hikes.map((hike) => ({
            id: hike.id,
            folderId: hike.folderId ?? null,
          })),
        })
        if (!isNativeApp) setMagicLinks(links ?? [])
        setTracks(
          hikes.map((hike) => ({
            fileId: hike.id,
            fileName: hike.fileName,
            displayName: hike.displayName ?? undefined,
            color: hike.color,
            geojson: hike.geojson,
          })),
        )
        setLibraryFolders((current) => ({
          version: current.version + 1,
          folders,
          folderByFileId,
        }))
      })
      .catch((loadError) => console.error(loadError))
  }

  const openSharedLink = (token, origin) => {
    handleSessionChange(null)
    setSharedInfo({ name: '', error: '' })
    setFolderProfile(null)
    setActiveProfileFileId(null)
    setIsMagicPanelOpen(false)
    setIsAccountMenuOpen(false)
    setSharedTarget({ token, origin })
  }

  const exitSharedLink = () => {
    setSharedTarget(null)
    setSharedInfo({ name: '', error: '' })
    setFolderProfile(null)
    setActiveProfileFileId(null)
    handleSessionChange({ email: 'local' })
  }

  // Magic links open in the app: the native side forwards the intent URL.
  useEffect(() => {
    if (!isNativeApp) return undefined
    const open = (url) => {
      const target = parseShareUrl(url)
      if (target) openSharedLink(target.token, target.origin)
    }
    const handleLink = (event) => open(event.url)
    window.addEventListener('trace-deep-link', handleLink)
    window.Capacitor.nativePromise('DeepLink', 'getPending', {})
      .then(({ url }) => url && open(url))
      .catch(() => {})
    return () => window.removeEventListener('trace-deep-link', handleLink)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Fall back to an available base map and drop unavailable overlays.
  useEffect(() => {
    if (hasOfflineMaps === null) return
    if (unavailableLayers.has(selected)) {
      const fallback = Object.keys(baseLayers).find(
        (key) => !unavailableLayers.has(key),
      )
      if (fallback) setSelected(fallback)
    }
    setActiveOverlays((current) =>
      current.some((key) => unavailableLayers.has(key))
        ? current.filter((key) => !unavailableLayers.has(key))
        : current,
    )
  }, [unavailableLayers, selected, hasOfflineMaps])

  // Follow the device theme until the user picks one manually.
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (!query) return undefined
    const handleChange = () => {
      if (!hasChosenThemeRef.current) setTheme(getDeviceTheme())
    }
    query.addEventListener('change', handleChange)
    return () => query.removeEventListener('change', handleChange)
  }, [])

  // The Android app has no account: it loads the on-device library at launch.
  useEffect(() => {
    if (isNativeApp) handleSessionChange({ email: 'local' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!isNativeApp || shareToken) return
    let active = true
    loadDrawingDraft().then((draft) => {
      if (!active) return
      if (draft) {
        if (
          !Array.isArray(draft.points) || !Array.isArray(draft.route) ||
          !Array.isArray(draft.modes) || !Array.isArray(draft.undo) ||
          !Array.isArray(draft.redo) || typeof draft.pending !== 'boolean'
        ) {
          throw new Error('Brouillon de randonnée invalide.')
        }
        drawingPointsRef.current = draft.points
        drawingRouteRef.current = draft.route
        drawingModesRef.current = draft.modes
        setDrawingPoints(draft.points)
        setDrawingRoute(draft.route)
        setDrawingModes(draft.modes)
        setDrawingMode(draft.mode === 'straight' ? 'straight' : 'road')
        setUndoDrawingSnapshots(draft.undo)
        setRedoDrawingSnapshots(draft.redo)
        setDrawingError(draft.error ?? '')
        setDrawingRouteCommand((command) => ({
          id: command.id + 1,
          shouldRoute: draft.pending,
        }))
        setIsDrawingPath(true)
      }
      setDraftReady(true)
    }).catch((error) => {
      if (!active) return
      console.error('Impossible de restaurer le brouillon de randonnée.', error)
      setDraftStorageError('Impossible de restaurer le brouillon de randonnée. Redémarrez l’application.')
    })
    return () => { active = false }
  }, [shareToken])

  useEffect(() => {
    if (!isNativeApp || !draftReady || shareToken) return
    const operation = isDrawingPath
      ? saveDrawingDraft({
          points: drawingPoints,
          route: drawingRoute,
          modes: drawingModes,
          mode: drawingMode,
          undo: undoDrawingSnapshots,
          redo: redoDrawingSnapshots,
          pending: drawingRouteCommand.shouldRoute,
          error: drawingError,
        })
      : clearDrawingDraft()
    operation.then(
      () => setDraftStorageError(''),
      (error) => {
        console.error('Impossible de sauvegarder le brouillon de randonnée.', error)
        setDraftStorageError('Impossible de sauvegarder le brouillon de randonnée sur cet appareil.')
      },
    )
  }, [draftReady, shareToken, isDrawingPath, drawingPoints, drawingRoute,
    drawingModes, drawingMode, undoDrawingSnapshots, redoDrawingSnapshots,
    drawingRouteCommand.shouldRoute, drawingError])

  useEffect(() => {
    if (!isNativeApp) return
    const updateVisibility = () => setIsAppVisible(document.visibilityState !== 'hidden')
    const pause = () => setIsAppVisible(false)
    const resume = () => setIsAppVisible(true)
    document.addEventListener('visibilitychange', updateVisibility)
    window.addEventListener('trace-app-pause', pause)
    window.addEventListener('trace-app-resume', resume)
    return () => {
      document.removeEventListener('visibilitychange', updateVisibility)
      window.removeEventListener('trace-app-pause', pause)
      window.removeEventListener('trace-app-resume', resume)
    }
  }, [])

  useEffect(() => {
    const cancelRoute = () => {
      if (!isRouteLoading) return
      const previousSnapshot = undoDrawingSnapshots.at(-1)
      if (previousSnapshot) {
        restoreDrawingSnapshot(previousSnapshot)
        setUndoDrawingSnapshots((snapshots) => snapshots.slice(0, -1))
        setDrawingError('')
      } else {
        setDrawingError('Impossible de restaurer le parcours avant le calcul annulé.')
      }
      setDrawingRouteCommand((command) => ({
        id: command.id + 1,
        shouldRoute: false,
      }))
      setIsRouteLoading(false)
    }
    const handleKeyDown = (event) => {
      if (isNativeApp || !isRouteLoading || event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      window.dispatchEvent(new Event('trace-route-cancel'))
    }
    window.addEventListener('trace-route-cancel', cancelRoute)
    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      window.removeEventListener('trace-route-cancel', cancelRoute)
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [isRouteLoading, undoDrawingSnapshots])

  const toggleDrawingPath = () => {
    if (isDrawingPath) {
      setIsDrawingPath(false)
      setDrawingError('')
      return
    }

    setActiveProfileFileId(null)
    setFolderProfile(null)
    setHoveredPoint(null)
    setActiveControl(null)
    setDrawingPoints([])
    updateDrawingRoute([])
    drawingPointsRef.current = []
    setDrawingRouteCommand((command) => ({
      id: command.id + 1,
      shouldRoute: false,
    }))
    setUndoDrawingSnapshots([])
    setRedoDrawingSnapshots([])
    setDrawingError('')
    setIsDrawingPath(true)
  }

  const discardDrawingPath = () => {
    setIsDiscardDrawingDialogOpen(false)
    setIsDrawingPath(false)
    setDrawingPoints([])
    updateDrawingRoute([])
    setIsRouteLoading(false)
    drawingPointsRef.current = []
    setDrawingRouteCommand((command) => ({
      id: command.id + 1,
      shouldRoute: false,
    }))
    setUndoDrawingSnapshots([])
    setRedoDrawingSnapshots([])
    setDrawingError('')
  }

  const handleProfileClose = () => {
    if (isDrawingPath) {
      if (drawingPointsRef.current.length > 0) {
        setIsDiscardDrawingDialogOpen(true)
      } else {
        setIsDrawingPath(false)
        setDrawingError('')
      }
      return
    }

    setActiveProfileFileId(null)
    setFolderProfile(null)
    setHoveredPoint(null)
  }

  useEffect(() => {
    if (!isNativeApp) return
    const handleBack = () => {
      if (isRouteLoading) {
        window.dispatchEvent(new Event('trace-route-cancel'))
        return
      }
      const dialog = [...document.querySelectorAll('dialog[open]')].at(-1)
      if (dialog) {
        if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close()
        return
      }
      if (shareToken) {
        exitSharedLink()
        return
      }
      if (isOfflineMapsOpen || selectingOfflineMap) {
        window.dispatchEvent(new Event('trace-offline-back'))
      } else if (isSettingsOpen) {
        setIsSettingsOpen(false)
      } else if (isAccountMenuOpen) {
        setIsAccountMenuOpen(false)
      } else if (isHikePanelOpen) {
        setHikePanelCloseSignal((signal) => signal + 1)
      } else if (isLayerSwitcherOpen) {
        setIsLayerSwitcherOpen(false)
      } else if (isMagicPanelOpen) {
        setIsMagicPanelOpen(false)
      } else if (activeControl === 'search') {
        setSearchCloseSignal((signal) => signal + 1)
        setActiveControl(null)
      } else if (profileTrack) {
        handleProfileClose()
      }
    }
    window.addEventListener('trace-android-back', handleBack)
    return () => window.removeEventListener('trace-android-back', handleBack)
  }, [isRouteLoading, isOfflineMapsOpen, isSettingsOpen, selectingOfflineMap, isAccountMenuOpen,
    isHikePanelOpen, isLayerSwitcherOpen, isMagicPanelOpen, activeControl,
    profileTrack, isDrawingPath, shareToken])

  const openSaveDrawingModal = () => {
    setDrawingTitle('')
    setDrawingModalError('')
    setDrawingModal('save')
  }

  const openExportDrawingModal = () => {
    setExportFileName(drawingTitle.trim() || 'Nouveau parcours')
    setExportFormat('geojson')
    setDrawingModalError('')
    setDrawingModal('export')
  }

  const saveDrawing = async (event) => {
    event.preventDefault()
    if (isDrawingSaving) return
    const title = drawingTitle.trim()
    const positions = drawingRoute.length > 0 ? drawingRoute : drawingPoints
    if (!title) {
      setDrawingModalError('Saisissez un titre pour la randonnée.')
      return
    }
    if (positions.length === 0) {
      setDrawingModalError('Ajoutez au moins un point avant d’enregistrer.')
      return
    }

    const fileName = `${getSafeFileStem(title)}.geojson`
    const fileId = crypto.randomUUID()
    const savedTrack = {
      fileId,
      fileName,
      displayName: title,
      color: getTrackColor(tracks.length),
      geojson: createTrackGeoJson(positions),
    }
    if (isNativeApp) {
      setIsDrawingSaving(true)
      try {
        await createHikeRecord(savedTrack)
      } catch (error) {
        console.error('Impossible d’enregistrer la randonnée.', error)
        setDrawingModalError('Impossible d’enregistrer la randonnée sur cet appareil.')
        setIsDrawingSaving(false)
        return
      }
      setIsDrawingSaving(false)
    } else {
      persist(() => createHikeRecord(savedTrack))
    }
    setTracks((currentTracks) => [...currentTracks, savedTrack])
    setActiveProfileFileId(fileId)
    setHoveredPoint(null)
    setIsDrawingPath(false)
    setDrawingPoints([])
    drawingPointsRef.current = []
    updateDrawingRoute([])
    setIsRouteLoading(false)
    setDrawingRouteCommand((command) => ({
      id: command.id + 1,
      shouldRoute: false,
    }))
    setUndoDrawingSnapshots([])
    setRedoDrawingSnapshots([])
    setDrawingError('')
    setDrawingModal(null)
    setDrawingModalError('')
  }

  const exportTrack = (fileId) => {
    const track = tracks.find((item) => item.fileId === fileId)
    if (!track) return
    const name =
      track.displayName ||
      track.fileName.replace(/\.(geojson|json|gpx)$/i, '')
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(track.geojson)], {
        type: 'application/geo+json',
      }),
    )
    const link = document.createElement('a')
    link.href = url
    link.download = `${getSafeFileStem(name)}.geojson`
    document.body.append(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const exportDrawing = (event) => {
    event.preventDefault()
    const fileStem = getSafeFileStem(exportFileName)
    const positions = drawingRoute.length > 0 ? drawingRoute : drawingPoints
    if (positions.length === 0) {
      setDrawingModalError('Ajoutez au moins un point avant d’exporter.')
      return
    }

    let downloadUrl
    let downloadLink
    try {
      const contents = serializeTrackFile(fileStem, positions, exportFormat)
      const mimeType =
        exportFormat === 'geojson'
          ? 'application/geo+json'
          : 'application/gpx+xml'
      const extension = exportFormat === 'geojson' ? 'geojson' : 'gpx'
      const blob = new Blob([contents], { type: mimeType })
      downloadUrl = URL.createObjectURL(blob)
      downloadLink = document.createElement('a')
      downloadLink.href = downloadUrl
      downloadLink.download = `${fileStem}.${extension}`
      document.body.append(downloadLink)
      downloadLink.click()
      downloadLink.remove()
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000)
      setDrawingModal(null)
      setDrawingModalError('')
    } catch (error) {
      downloadLink?.remove()
      if (downloadUrl) URL.revokeObjectURL(downloadUrl)
      setDrawingModalError(
        error instanceof Error
          ? `Impossible de créer le fichier : ${error.message}`
          : 'Impossible de créer le fichier exporté.',
      )
    }
  }

  const commitDrawingPoints = (nextPoints, shouldRoute = true) => {
    const previousSnapshot = {
      points: drawingPointsRef.current,
      route: drawingRouteRef.current,
      modes: drawingModesRef.current,
    }
    setUndoDrawingSnapshots((snapshots) => [
      ...snapshots,
      previousSnapshot,
    ])
    setRedoDrawingSnapshots([])
    drawingPointsRef.current = nextPoints
    setDrawingPoints(nextPoints)
    if (shouldRoute) updateDrawingRoute([])
    setDrawingRouteCommand((command) => ({
      id: command.id + 1,
      shouldRoute,
    }))
    setDrawingError('')
  }

  const updateDrawingModes = (modes) => {
    drawingModesRef.current = modes
    setDrawingModes(modes)
  }

  const addDrawingPoint = (coordinates) => {
    const nextModes = [
      ...drawingModesRef.current.slice(0, drawingPointsRef.current.length),
      drawingMode,
    ]
    commitDrawingPoints([...drawingPointsRef.current, coordinates])
    updateDrawingModes(nextModes)
  }

  const insertDrawingPoint = (index, coordinates) => {
    const currentPoints = drawingPointsRef.current
    if (index < 0 || index > currentPoints.length) return

    const nextPoints = [...currentPoints]
    nextPoints.splice(index, 0, coordinates)
    const nextModes = drawingModesRef.current.slice(0, currentPoints.length)
    nextModes.splice(index, 0, nextModes[index] ?? drawingMode)
    commitDrawingPoints(nextPoints, false)
    updateDrawingModes(nextModes)
  }

  const startMovingDrawingPoint = () => {
    const previousSnapshot = {
      points: drawingPointsRef.current,
      route: drawingRouteRef.current,
      modes: drawingModesRef.current,
    }
    setUndoDrawingSnapshots((snapshots) => [
      ...snapshots,
      previousSnapshot,
    ])
    setRedoDrawingSnapshots([])
  }

  const moveDrawingPoint = (index, coordinates) => {
    const currentPoints = drawingPointsRef.current
    if (index < 0 || index >= currentPoints.length) return

    const nextPoints = currentPoints.map((point, pointIndex) =>
      pointIndex === index ? coordinates : point,
    )
    drawingPointsRef.current = nextPoints
    setDrawingPoints(nextPoints)
    setDrawingError('')
  }

  const finishMovingDrawingPoint = () => {
    updateDrawingRoute([])
    setDrawingRouteCommand((command) => ({
      id: command.id + 1,
      shouldRoute: true,
    }))
  }

  const undoDrawingChange = () => {
    if (undoDrawingSnapshots.length === 0) return

    const previousSnapshot = undoDrawingSnapshots.at(-1)
    const currentSnapshot = {
      points: drawingPointsRef.current,
      route: drawingRouteRef.current,
      modes: drawingModesRef.current,
    }
    setRedoDrawingSnapshots((snapshots) => [
      ...snapshots,
      currentSnapshot,
    ])
    setUndoDrawingSnapshots((snapshots) => snapshots.slice(0, -1))
    restoreDrawingSnapshot(previousSnapshot)
    setIsRouteLoading(false)
    setDrawingRouteCommand((command) => ({
      id: command.id + 1,
      shouldRoute: false,
    }))
  }

  const redoDrawingChange = () => {
    if (redoDrawingSnapshots.length === 0) return

    const nextSnapshot = redoDrawingSnapshots.at(-1)
    const currentSnapshot = {
      points: drawingPointsRef.current,
      route: drawingRouteRef.current,
      modes: drawingModesRef.current,
    }
    setUndoDrawingSnapshots((snapshots) => [
      ...snapshots,
      currentSnapshot,
    ])
    setRedoDrawingSnapshots((snapshots) => snapshots.slice(0, -1))
    restoreDrawingSnapshot(nextSnapshot)
    setIsRouteLoading(false)
    setDrawingRouteCommand((command) => ({
      id: command.id + 1,
      shouldRoute: false,
    }))
  }

  if (shareToken && sharedInfo.error) {
    return (
      <main className="shared-link-error-page" data-theme={theme}>
        <div className="shared-link-error-card" role="alert">
          <svg
            className="shared-link-error-icon"
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="32"
            height="32"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1" />
            <path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" />
            <path d="m4 4 16 16" />
          </svg>
          <h1>Lien magique introuvable</h1>
          <p>{sharedInfo.error}</p>
          {isNativeApp ? (
            <button
              type="button"
              className="shared-link-error-home"
              onClick={exitSharedLink}
            >
              Retour à la carte
            </button>
          ) : (
            <a className="shared-link-error-home" href="/">
              Retour à la carte
            </a>
          )}
        </div>
      </main>
    )
  }

  return (
    <div
      className={`app${isNativeApp ? ' is-native' : ''}${isDrawingPath ? ' is-drawing-path' : ''}${shareToken ? ' is-shared' : ''}${selectingOfflineMap ? ' is-selecting-offline-map' : ''}`}
      data-theme={theme}
    >
      <div className="map-wrapper">
        <Map
          selected={selected}
          activeOverlays={activeOverlays}
          is3dEnabled={is3dEnabled}
          elevationFactor={elevationFactor}
          searchTarget={searchTarget}
          restoreView={restoreView}
          onViewChange={persistView}
          tracks={tracks}
          selectedTrack={activeProfileTrack}
          centerTarget={centerTarget}
          hoveredPoint={hoveredPoint}
          isDrawingPath={isDrawingPath}
          drawingPoints={drawingPoints}
          drawingRoute={drawingRoute}
          drawingRouteCommand={drawingRouteCommand}
          drawingModes={drawingModes}
          onDrawingPoint={addDrawingPoint}
          onInsertDrawingPoint={insertDrawingPoint}
          onStartMovingDrawingPoint={startMovingDrawingPoint}
          onMoveDrawingPoint={moveDrawingPoint}
          onFinishMovingDrawingPoint={finishMovingDrawingPoint}
          onDrawingError={setDrawingError}
          onDrawingRouteChange={updateDrawingRoute}
          onRouteLoadingChange={setIsRouteLoading}
          onRouteFinished={() => setDrawingRouteCommand((command) =>
            command.shouldRoute ? { ...command, shouldRoute: false } : command,
          )}
          isAppVisible={isAppVisible}
          selectingOfflineMap={selectingOfflineMap}
          offlineSelectionControlsHeight={offlineSelectionControlsHeight}
          onOfflineBoundsChange={setOfflineBounds}
          offlineMapsVersion={offlineMapsVersion}
          offlineMapTarget={offlineMapTarget}
        />
        {!shareToken && (
        <AccountMenu
          isOpen={isAccountMenuOpen}
          onOpenChange={setIsAccountMenuOpen}
          theme={theme}
          onSessionChange={handleSessionChange}
          onOpenMagicLinks={openMagicPanel}
          server={server}
          onAccountChange={setAccount}
          onOpenSettings={() => {
            setIsOfflineMapsOpen(false)
            setIsSettingsOpen(true)
          }}
          onToggleTheme={() => {
            hasChosenThemeRef.current = true
            setTheme((currentTheme) =>
              currentTheme === 'light' ? 'dark' : 'light',
            )
          }}
        />
        )}
        {syncNotice && (
          <div key={syncNotice.id} className="sync-toast" role="status">
            {syncNotice.text}
          </div>
        )}
        {isNativeApp && !shareToken && (
          <SyncDialog
            isOpen={isSyncOpen}
            serverUrl={server.url}
            flush={flushPersistQueue}
            onClose={() => setIsSyncOpen(false)}
            onSynced={(hasDownloads) => {
              if (hasDownloads) handleSessionChange({ email: 'local' })
              refreshSyncStatus()
            }}
            onNotice={(text) => setSyncNotice({ id: Date.now(), text })}
          />
        )}
        {isNativeApp && !shareToken && (
          <SettingsPanel
            isOpen={isSettingsOpen}
            serverUrl={server.url}
            isReachable={server.isReachable}
            onServerChange={server.update}
            onClose={() => setIsSettingsOpen(false)}
          />
        )}
        {isNativeApp && !shareToken && (
          <OfflineMapsPanel
            isOpen={isOfflineMapsOpen}
            selecting={selectingOfflineMap}
            bounds={offlineBounds}
            drawingActive={isDrawingPath}
            onSelectionControlsHeightChange={setOfflineSelectionControlsHeight}
            onClose={() => setIsOfflineMapsOpen(false)}
            onSelect={() => {
              setOfflineBounds(null)
              setSelected('plan')
              setSelectingOfflineMap(true)
            }}
            onCancelSelection={() => setSelectingOfflineMap(false)}
            onMapsChanged={() => setOfflineMapsVersion((version) => version + 1)}
            onCenter={(bounds) => {
              setSelected('plan')
              setOfflineMapTarget({ ...bounds })
              setIsOfflineMapsOpen(false)
            }}
          />
        )}
        {isNativeApp && !shareToken && (
          <button
            type="button"
            className="offline-maps-trigger"
            aria-label="Cartes hors ligne"
            title="Cartes hors ligne"
            onClick={() => {
              setIsSettingsOpen(false)
              setIsOfflineMapsOpen(true)
            }}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15m6-12v15" />
            </svg>
          </button>
        )}
        <LayerSwitcher
          isOpen={isLayerSwitcherOpen}
          onOpenChange={setIsLayerSwitcherOpen}
          current={selected}
          onSelect={setSelected}
          activeOverlays={activeOverlays}
          unavailable={unavailableLayers}
          onToggleOverlay={(key) => {
            setActiveOverlays((current) =>
              current.includes(key)
                ? current.filter((activeKey) => activeKey !== key)
                : [...current, key],
            )
          }}
        />
        {!shareToken && (
          <MagicLinkPanel
            key={hikeResetSignal}
            isOpen={isMagicPanelOpen}
            links={displayedMagicLinks}
            focus={magicFocus}
            tracks={tracks}
            onCenterHike={(fileId) => {
              setFolderProfile(null)
              centerOnTrack(fileId)
              setActiveProfileFileId(fileId)
              setHoveredPoint(null)
              setIsMagicPanelOpen(false)
            }}
            onReorderHikes={reorderMagicLinkHikes}
            onOpenLink={(link) => openSharedLink(link.token, server.url)}
            onClose={() => setIsMagicPanelOpen(false)}
            onDelete={(id) =>
              setMagicDeletion(magicLinks.find((link) => link.id === id) ?? null)
            }
          />
        )}
        {!shareToken && (
        <FileImportPanel
          resetSignal={hikeResetSignal}
          closeSignal={hikePanelCloseSignal}
          onOpenChange={handleHikePanelOpenChange}
          onCreateMagicLink={isLoggedIn && (!isNativeApp || (account && server.isReachable)) ? openMagicModal : undefined}
          onSync={canSync ? () => setIsSyncOpen(true) : undefined}
          syncStatus={syncStatus}
          syncDirections={{ canDownload, canUpload }}
          deletionScope={isNativeApp ? (account ? 'server' : 'device') : undefined}
          library={libraryFolders}
          tracks={tracks}
          onLayoutChange={persistLayout}
          onCreateFolder={(folder) => {
            setFolderNames((current) => ({ ...current, [folder.id]: folder.name }))
            persist(() => createFolderRecord(folder))
          }}
          onRenameFolder={(id, name) => {
            setFolderNames((current) => ({ ...current, [id]: name }))
            persist(() => renameFolderRecord(id, name))
          }}
          onDeleteFolder={(id) => {
            setMagicLinks((current) => current.filter((link) => link.folderId !== id))
            persist(() => deleteFolderRecord(id))
          }}
          onFilesAdded={(loadedFiles) => {
            const newTracks = loadedFiles.map((track, index) => ({
              ...track,
              color: getTrackColor(tracks.length + index),
            }))
            setTracks((currentTracks) => [...currentTracks, ...newTracks])
            newTracks.forEach((track) =>
              persist(() => createHikeRecord(track)),
            )
          }}
          onRenameFile={renameTrack}
          onChangeFileColor={changeTrackColor}
          onExportFile={exportTrack}
          onDeleteFile={deleteTrack}
          onCenterFile={(fileId) => {
            setFolderProfile(null)
            centerOnTrack(fileId)
            setActiveProfileFileId(fileId)
            setHoveredPoint(null)
          }}
          onCenterFolder={(fileIds, name, folderId) => {
            setFolderProfile({ name, fileIds, folderId })
            setActiveProfileFileId(null)
            centerOnTracks(fileIds, true)
            setHoveredPoint(null)
          }}
        />
        )}
        {!shareToken && (
          <DrawingPathControl
            isActive={isDrawingPath}
            onToggle={toggleDrawingPath}
            disabled={!draftReady}
          />
        )}
        {profileTrack && (
          <ElevationProfilePanel
            track={profileTrack}
            height={profilePanelHeight}
            onHeightChange={setProfilePanelHeight}
            isDrawingPath={isDrawingPath}
            canSaveDrawing={drawingPoints.length > 0}
            canUndoDrawingChange={undoDrawingSnapshots.length > 0}
            canRedoDrawingChange={redoDrawingSnapshots.length > 0}
            drawingError={drawingError}
            drawingMode={drawingMode}
            onChangeDrawingMode={setDrawingMode}
            onUndoDrawingChange={undoDrawingChange}
            onRedoDrawingChange={redoDrawingChange}
            onSaveDrawing={openSaveDrawingModal}
            onExportDrawing={openExportDrawingModal}
            onCenter={
              isDrawingPath
                ? undefined
                : activeProfileTrack
                  ? () => centerOnTrack(activeProfileTrack.fileId)
                  : () => centerOnTracks(folderProfileTracks.map(({ fileId }) => fileId), true)
            }
            onPreviousTrack={
              folderProfile && folderProfileTracks.length > 1
                ? () => navigateFolderProfile(-1)
                : undefined
            }
            onNextTrack={
              folderProfile && folderProfileTracks.length > 1
                ? () => navigateFolderProfile(1)
                : undefined
            }
            trackList={
              shareToken && folderProfile
                ? folderProfileTracks
                : undefined
            }
            activeTrackId={activeProfileFileId}
            onSelectTrack={
              shareToken && folderProfile
                ? selectFolderProfile
                : undefined
            }
            onClose={shareToken ? undefined : handleProfileClose}
            isCollapsible={Boolean(shareToken)}
            onHoverPoint={setHoveredPoint}
          />
        )}
        <dialog
          ref={magicDeleteDialogRef}
          className="file-import-modal"
          aria-labelledby="magic-delete-title"
          onCancel={(event) => {
            event.preventDefault()
            setMagicDeletion(null)
          }}
          onClose={() => setMagicDeletion(null)}
          onClick={(event) => {
            if (event.target === event.currentTarget) setMagicDeletion(null)
          }}
        >
          {magicDeletion && (
            <>
              <div className="file-import-modal-header">
                <h2 id="magic-delete-title">Supprimer le lien magique ?</h2>
              </div>
              <p>
                « {magicDeletion.name} » ne sera plus accessible à ceux qui
                possèdent ce lien. Les randonnées ne sont pas supprimées.
              </p>
              <div className="file-import-modal-actions">
                <button
                  type="button"
                  className="file-import-modal-cancel"
                  autoFocus
                  onClick={() => setMagicDeletion(null)}
                >
                  Annuler
                </button>
                <button
                  type="button"
                  className="file-import-modal-confirm"
                  onClick={() => {
                    deleteMagicLink(magicDeletion.id)
                    setMagicDeletion(null)
                  }}
                >
                  Supprimer
                </button>
              </div>
            </>
          )}
        </dialog>
        <dialog
          ref={magicDialogRef}
          className="file-import-modal"
          aria-labelledby="magic-modal-title"
          onCancel={(event) => {
            event.preventDefault()
            setMagicModal(null)
          }}
          onClose={() => setMagicModal(null)}
          onClick={(event) => {
            if (event.target === event.currentTarget) setMagicModal(null)
          }}
        >
          {magicModal && (
            <>
              <div className="file-import-modal-header">
                <h2 id="magic-modal-title">Créer un lien magique</h2>
              </div>
              <form className="file-import-modal-form" onSubmit={createMagicLink}>
                <label
                  className="file-import-modal-label"
                  htmlFor="magic-link-name"
                >
                  Nom du lien
                </label>
                <input
                  id="magic-link-name"
                  type="text"
                  autoFocus
                  maxLength={120}
                  required
                  value={magicName}
                  onChange={(event) => setMagicName(event.target.value)}
                />
                {magicError && (
                  <p className="file-import-message is-error" role="alert">
                    {magicError}
                  </p>
                )}
                <div className="file-import-modal-actions">
                  <button
                    type="button"
                    className="file-import-modal-cancel"
                    onClick={() => setMagicModal(null)}
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    className="file-import-modal-submit"
                    disabled={!magicName.trim() || isMagicSaving}
                  >
                    Créer
                  </button>
                </div>
              </form>
            </>
          )}
        </dialog>
        <dialog
          ref={drawingModalRef}
          className="file-import-modal"
          aria-labelledby="drawing-modal-title"
          onCancel={(event) => {
            event.preventDefault()
            if (!isDrawingSaving) setDrawingModal(null)
          }}
          onClose={() => setDrawingModal(null)}
          onClick={(event) => {
            if (!isDrawingSaving && event.target === event.currentTarget) {
              setDrawingModal(null)
            }
          }}
        >
          {drawingModal === 'save' && (
            <>
              <div className="file-import-modal-header">
                <h2 id="drawing-modal-title">Enregistrer la randonnée</h2>
              </div>
              <form className="file-import-modal-form" onSubmit={saveDrawing}>
                <label
                  className="file-import-modal-label"
                  htmlFor="drawing-save-title"
                >
                  Titre
                </label>
                <input
                  id="drawing-save-title"
                  type="text"
                  autoFocus
                  maxLength={120}
                  required
                  value={drawingTitle}
                  onChange={(event) => setDrawingTitle(event.target.value)}
                />
                {drawingModalError && (
                  <p className="file-import-message is-error" role="alert">
                    {drawingModalError}
                  </p>
                )}
                <div className="file-import-modal-actions">
                  <button
                    type="button"
                    className="file-import-modal-cancel"
                    onClick={() => setDrawingModal(null)}
                    disabled={isDrawingSaving}
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    className="file-import-modal-submit"
                    disabled={!drawingTitle.trim() || isDrawingSaving}
                  >
                    Enregistrer
                  </button>
                </div>
              </form>
            </>
          )}
          {drawingModal === 'export' && (
            <>
              <div className="file-import-modal-header">
                <h2 id="drawing-modal-title">Exporter la randonnée</h2>
              </div>
              <form className="file-import-modal-form" onSubmit={exportDrawing}>
                <label
                  className="file-import-modal-label"
                  htmlFor="drawing-export-file-name"
                >
                  Nom du fichier
                </label>
                <input
                  id="drawing-export-file-name"
                  type="text"
                  autoFocus
                  maxLength={120}
                  required
                  value={exportFileName}
                  onChange={(event) => setExportFileName(event.target.value)}
                />
                <label
                  className="file-import-modal-label"
                  htmlFor="drawing-export-format"
                >
                  Format
                </label>
                <select
                  id="drawing-export-format"
                  value={exportFormat}
                  onChange={(event) => setExportFormat(event.target.value)}
                >
                  <option value="geojson">GeoJSON (.geojson)</option>
                  <option value="gpx">GPX (.gpx)</option>
                </select>
                {drawingModalError && (
                  <p className="file-import-message is-error" role="alert">
                    {drawingModalError}
                  </p>
                )}
                <div className="file-import-modal-actions">
                  <button
                    type="button"
                    className="file-import-modal-cancel"
                    onClick={() => setDrawingModal(null)}
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    className="file-import-modal-submit"
                    disabled={!exportFileName.trim()}
                  >
                    Télécharger
                  </button>
                </div>
              </form>
            </>
          )}
        </dialog>
        <dialog
          ref={discardDrawingDialogRef}
          className="file-import-modal"
          aria-labelledby="discard-drawing-title"
          aria-describedby="discard-drawing-description"
          onCancel={(event) => {
            event.preventDefault()
            setIsDiscardDrawingDialogOpen(false)
          }}
          onClose={() => setIsDiscardDrawingDialogOpen(false)}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setIsDiscardDrawingDialogOpen(false)
            }
          }}
        >
          <div className="file-import-modal-header">
            <h2 id="discard-drawing-title">Abandonner la randonnée ?</h2>
          </div>
          <p id="discard-drawing-description">
            Les points tracés ne sont pas enregistrés et seront perdus si vous
            abandonnez cette randonnée.
          </p>
          <div className="file-import-modal-actions">
            <button
              type="button"
              className="file-import-modal-cancel"
              autoFocus
              onClick={() => setIsDiscardDrawingDialogOpen(false)}
            >
              Continuer le tracé
            </button>
            <button
              type="button"
              className="file-import-modal-confirm"
              onClick={discardDrawingPath}
            >
              Abandonner la randonnée
            </button>
          </div>
        </dialog>
        <TerrainToggle
          is3dEnabled={is3dEnabled}
          onToggle={handleTerrainToggle}
        />
        {is3dEnabled && (
          <ElevationControl
            value={elevationFactor}
            onChange={setElevationFactor}
            activeControl={activeControl}
            onActivate={setActiveControl}
            onDeactivate={deactivateControl}
          />
        )}
        <PlaceSearch
          onSelect={setSearchTarget}
          is3dEnabled={is3dEnabled}
          activeControl={activeControl}
          onActivate={setActiveControl}
          onDeactivate={deactivateControl}
          closeSignal={searchCloseSignal}
        />
        {draftStorageError && (
          <div className="drawing-storage-error" role="alert">
            {draftStorageError}
          </div>
        )}
        {isRouteLoading && (
          <div
            className="drawing-route-loading"
            role="status"
            aria-live="polite"
          >
            <div className="drawing-route-loading-card">
              <span className="drawing-route-spinner" aria-hidden="true" />
              <span>
                Calcul de l’itinéraire pédestre…
                <small className="drawing-route-cancel-hint">
                  {isNativeApp ? 'Utilisez Retour pour annuler le calcul.' : 'Appuyez sur Échap pour annuler le calcul.'}
                </small>
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
