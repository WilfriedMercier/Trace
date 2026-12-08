import { useEffect, useRef, useState } from 'react'
import {
  deleteOfflineMap,
  downloadOfflineMap,
  estimateRemainingSeconds,
  getTilePlan,
  listOfflineMaps,
  renameOfflineMap,
  resumeOfflineMap,
} from './offlineMaps.js'
import PanelResizeHandle from './PanelResizeHandle.jsx'
import { SortIcon } from './FileImportPanel.jsx'

function formatBytes(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} Go`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} Mo`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} Ko`
  return `${bytes} o`
}

function formatSpeed(bytesPerSecond) {
  if (!Number.isFinite(bytesPerSecond)) return '—'
  if (bytesPerSecond < 1024) return `${Math.round(bytesPerSecond)} o/s`
  if (bytesPerSecond < 1024 ** 2) return `${(bytesPerSecond / 1024).toFixed(1)} Ko/s`
  return `${(bytesPerSecond / 1024 ** 2).toFixed(1)} Mo/s`
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return '—'
  const rounded = Math.ceil(seconds)
  if (rounded < 60) return `${rounded} s`
  const minutes = Math.floor(rounded / 60)
  if (minutes < 60) return `${minutes} min ${rounded % 60} s`
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

function getMapName(map) {
  return map.name || `Carte du ${new Date(map.createdAt).toLocaleString('fr-FR')}`
}

export default function OfflineMapsPanel({
  isOpen,
  selecting,
  bounds,
  onClose,
  onSelect,
  onCancelSelection,
  onMapsChanged,
  onCenter,
  drawingActive,
  onSelectionControlsHeightChange,
  onDownloadingChange,
}) {
  const [maps, setMaps] = useState([])
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(null)
  const [renaming, setRenaming] = useState(null)
  const [renameValue, setRenameValue] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [progress, setProgress] = useState(null)
  const [panelWidth, setPanelWidth] = useState(null)
  const [query, setQuery] = useState('')
  const [sortDirection, setSortDirection] = useState(null)
  const controllerRef = useRef(null)
  const selectionControlsRef = useRef(null)
  const deleteDialogRef = useRef(null)
  const renameDialogRef = useRef(null)

  useEffect(() => {
    if (!isOpen) return
    let active = true
    listOfflineMaps().then(
      (items) => { if (active) setMaps(items) },
      (reason) => { if (active) setError(`Impossible de charger les cartes : ${reason.message}`) },
    )
    return () => { active = false }
  }, [isOpen])

  useEffect(() => () => controllerRef.current?.abort(), [])

  useEffect(() => {
    const dialog = deleteDialogRef.current
    if (deleting && !dialog.open) dialog.showModal()
    if (!deleting && dialog.open) dialog.close()
  }, [deleting])

  useEffect(() => {
    const dialog = renameDialogRef.current
    if (renaming && !dialog.open) dialog.showModal()
    if (!renaming && dialog.open) dialog.close()
  }, [renaming])

  const isDownloading = Boolean(progress)
  useEffect(() => {
    onDownloadingChange?.(isDownloading)
    return () => onDownloadingChange?.(false)
  }, [isDownloading, onDownloadingChange])
  useEffect(() => {
    if (!isOpen && !selecting && !isDownloading) return
    const handleBack = () => {
      if (isDownloading) controllerRef.current?.abort()
      else if (selecting) onCancelSelection()
      else onClose()
    }
    window.addEventListener('trace-offline-back', handleBack)
    return () => window.removeEventListener('trace-offline-back', handleBack)
  }, [isOpen, selecting, isDownloading, onCancelSelection, onClose])

  useEffect(() => {
    if (!selecting && !isDownloading) return
    const handleEscape = (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      if (isDownloading) controllerRef.current?.abort()
      else onCancelSelection()
    }
    window.addEventListener('keydown', handleEscape, true)
    return () => window.removeEventListener('keydown', handleEscape, true)
  }, [selecting, isDownloading, onCancelSelection])

  useEffect(() => {
    const controls = selectionControlsRef.current
    if (!selecting || isDownloading || !controls) return
    const observer = new ResizeObserver(() =>
      onSelectionControlsHeightChange(controls.getBoundingClientRect().height),
    )
    observer.observe(controls, { box: 'border-box' })
    onSelectionControlsHeightChange(controls.getBoundingClientRect().height)
    return () => observer.disconnect()
  }, [selecting, isDownloading, onSelectionControlsHeightChange])

  let plan = null
  let selectionError = ''
  if (selecting && bounds) {
    try {
      plan = getTilePlan(bounds)
    } catch (reason) {
      selectionError = reason.message
    }
  }

  const startDownload = async (map = null) => {
    const controller = new AbortController()
    controllerRef.current = controller
    setError('')
    const startedAt = performance.now()
    const previousBytes = map?.bytes ?? 0
    const previousCompleted = map?.completedTiles ?? 0
    let firstCompletion = null
    setProgress({ completed: previousCompleted, total: map?.tileCount ?? plan.count, speed: null, remainingSeconds: null })
    const updateProgress = (update) => {
      const now = performance.now()
      const seconds = (now - startedAt) / 1000
      if (!firstCompletion && update.completed > previousCompleted) {
        firstCompletion = { completed: update.completed, time: now }
      }
      const remainingSeconds = update.completed === update.total
        ? 0
        : firstCompletion
          ? estimateRemainingSeconds(update.completed, update.total, firstCompletion.completed, (now - firstCompletion.time) / 1000)
          : null
      setProgress({ ...update, speed: seconds > 0 ? (update.bytes - previousBytes) / seconds : null, remainingSeconds })
    }
    try {
      if (map) await resumeOfflineMap(map.id, controller.signal, updateProgress)
      else await downloadOfflineMap(bounds, controller.signal, updateProgress)
    } catch (reason) {
      if (!controller.signal.aborted || reason?.name !== 'AbortError') {
        setError(`Téléchargement impossible : ${reason.message}`)
      }
    } finally {
      controllerRef.current = null
      try {
        setMaps(await listOfflineMaps())
        onMapsChanged()
      } catch (reason) {
        setError(`Impossible de charger les cartes : ${reason.message}`)
      }
      if (!map) onCancelSelection()
      setProgress(null)
    }
  }

  const removeMap = async (id) => {
    setError('')
    setIsSaving(true)
    try {
      await deleteOfflineMap(id)
      setMaps(await listOfflineMaps())
      setDeleting(null)
      onMapsChanged()
    } catch (reason) {
      setError(`Suppression impossible : ${reason.message}`)
    } finally {
      setIsSaving(false)
    }
  }

  const saveName = async (event) => {
    event.preventDefault()
    if (!renaming || !renameValue.trim()) return
    setError('')
    setIsSaving(true)
    try {
      await renameOfflineMap(renaming.id, renameValue)
      setMaps(await listOfflineMaps())
      setRenaming(null)
    } catch (reason) {
      setError(`Modification impossible : ${reason.message}`)
    } finally {
      setIsSaving(false)
    }
  }

  const normalizedQuery = query.trim().toLocaleLowerCase('fr-FR')
  const visibleMaps = maps
    .filter((map) => getMapName(map).toLocaleLowerCase('fr-FR').includes(normalizedQuery))
    .sort((a, b) => {
      if (!sortDirection) return 0
      const comparison = getMapName(a).localeCompare(getMapName(b), 'fr', { numeric: true, sensitivity: 'base' })
      return sortDirection === 'asc' ? comparison : -comparison
    })
  const sortLabel = sortDirection === 'asc' ? 'A → Z' : sortDirection === 'desc' ? 'Z → A' : 'Sans tri'

  return (
    <>
      {isOpen && !selecting && !progress && (
        <aside
          className="offline-maps-panel"
          aria-label="Cartes hors ligne"
          style={panelWidth === null ? undefined : { '--offline-maps-panel-width': `${panelWidth}px` }}
        >
          <PanelResizeHandle
            axis="horizontal"
            label="Redimensionner le panneau des cartes hors ligne"
            minSize={280}
            maxSize={640}
            onResize={setPanelWidth}
          />
          <div className="offline-maps-content">
            <div className="offline-maps-heading">
              <h2>Cartes hors ligne</h2>
              <button type="button" className="account-login-close" onClick={onClose} aria-label="Fermer">
                <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
              </button>
            </div>
            {drawingActive && <p>Terminez le tracé en cours avant de sélectionner une carte.</p>}
            {maps.length > 0 && (
              <div className="file-import-folder-controls offline-maps-controls">
                <label className="file-import-folder-search">
                  <span className="sr-only">Rechercher une carte</span>
                  <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></svg>
                  <input type="search" value={query} placeholder="Rechercher une carte" onChange={(event) => setQuery(event.target.value)} />
                </label>
                <button
                  type="button"
                  className={`file-import-folder-sort${sortDirection ? ' is-active' : ''}`}
                  aria-label={`Trier les cartes : ${sortLabel}`}
                  aria-pressed={sortDirection !== null}
                  title={`Trier les cartes : ${sortLabel}`}
                  onClick={() => setSortDirection((direction) => (direction === null ? 'asc' : direction === 'asc' ? 'desc' : null))}
                >
                  <SortIcon direction={sortDirection} />
                </button>
              </div>
            )}
            {maps.length === 0 && <p>Aucune carte téléchargée.</p>}
            {maps.length > 0 && visibleMaps.length === 0 && <p className="file-import-folder-no-results offline-maps-no-results">Aucune carte trouvée.</p>}
            <ul className="offline-maps-list">
              {visibleMaps.map((map) => (
                <li key={map.id}>
                  <button type="button" className="offline-maps-name" onClick={() => onCenter(map.bounds)}>
                    <span className="offline-maps-title">{getMapName(map)}</span>
                    {map.status !== 'ready' && (
                      <small className="offline-maps-incomplete">
                        <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5m0 4h.01" /></svg>
                        Téléchargement incomplet
                      </small>
                    )}
                    <small>{formatBytes(map.bytes)} · {map.status === 'ready' ? map.tileCount : `${map.completedTiles} / ${map.tileCount}`} tuiles</small>
                    {map.missingTiles > 0 && (
                      <small className="offline-maps-incomplete">
                        <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5m0 4h.01" /></svg>
                        {map.missingTiles} {map.missingTiles === 1 ? 'tuile indisponible' : 'tuiles indisponibles'}
                      </small>
                    )}
                  </button>
                  <div className="offline-maps-actions">
                    {map.status !== 'ready' && (
                      <button type="button" className="file-import-detail-action file-import-resume" disabled={drawingActive} aria-label={`Reprendre ${getMapName(map)}`} title={`Reprendre ${getMapName(map)}`} onClick={() => startDownload(map)}>
                        <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12m-4-4 4 4 4-4M5 18v2h14v-2" /></svg>
                      </button>
                    )}
                    <button type="button" className="file-import-detail-action file-import-rename" aria-label={`Renommer ${getMapName(map)}`} title={`Renommer ${getMapName(map)}`} onClick={() => {
                      setError('')
                      setRenameValue(getMapName(map))
                      setRenaming(map)
                    }}>
                      <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m15 5 4 4M4 20l4.3-.9L19 8.4 15.6 5 4.9 15.7 4 20Z" /></svg>
                    </button>
                    <button type="button" className="file-import-detail-action file-import-delete" aria-label={`Supprimer ${getMapName(map)}`} title={`Supprimer ${getMapName(map)}`} onClick={() => {
                      setError('')
                      setDeleting(map)
                    }}>
                      <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M10 11v6m4-6v6M5 7l1 14h12l1-14M9 7V4h6v3" /></svg>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            {error && !deleting && !renaming && <p className="offline-maps-error" role="alert">{error}</p>}
            <button type="button" className="file-import-modal-submit offline-maps-download" disabled={drawingActive} onClick={() => {
              setError('')
              onSelect()
            }}>Télécharger une carte</button>
          </div>
        </aside>
      )}
      {selecting && !progress && (
        <div ref={selectionControlsRef} className="offline-map-selection-controls">
          <p>Déplacez ou zoomez la carte pour choisir la zone.</p>
          {plan && (
            <p>
              Estimation : {formatBytes(plan.estimatedBytes)} · {plan.count.toLocaleString('fr-FR')} tuiles
              <br />Durée minimale : {Math.ceil(plan.count / 4 / 60).toLocaleString('fr-FR')} min
            </p>
          )}
          {(selectionError || error) && <p className="offline-maps-error" role="alert">{selectionError || error}</p>}
          <div>
            <button type="button" className="file-import-modal-cancel" onClick={onCancelSelection}>Annuler</button>
            <button type="button" className="file-import-modal-submit" disabled={!plan || Boolean(selectionError)} onClick={() => startDownload()}>OK</button>
          </div>
        </div>
      )}
      {progress && (
        <div className="drawing-route-loading" role="dialog" aria-modal="true" aria-label="Téléchargement de la carte">
          <div className="drawing-route-loading-card offline-maps-progress">
            <span className="drawing-route-spinner" aria-hidden="true" />
            <div>
              <strong>Téléchargement de la carte…</strong>
              <p>{progress.completed.toLocaleString('fr-FR')} / {progress.total.toLocaleString('fr-FR')} tuiles</p>
              <p>Vitesse moyenne : {formatSpeed(progress.speed)}</p>
              <p>Temps restant estimé : {formatDuration(progress.remainingSeconds)}</p>
              <button type="button" className="file-import-modal-cancel" onClick={() => controllerRef.current?.abort()}>Annuler</button>
            </div>
          </div>
        </div>
      )}
      <dialog
        ref={deleteDialogRef}
        className="file-import-modal"
        aria-labelledby="offline-map-delete-title"
        aria-describedby="offline-map-delete-description"
        onCancel={(event) => { event.preventDefault(); if (!isSaving) setDeleting(null) }}
        onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!isSaving) setDeleting(null) } }}
        onClose={() => setDeleting(null)}
        onClick={(event) => { if (!isSaving && event.target === event.currentTarget) setDeleting(null) }}
      >
        {deleting && (
          <>
            <div className="file-import-modal-header"><h2 id="offline-map-delete-title">Supprimer la carte ?</h2></div>
            <p id="offline-map-delete-description">La carte « {getMapName(deleting)} » sera supprimée définitivement de l’appareil.</p>
            {error && <p className="offline-maps-error" role="alert">{error}</p>}
            <div className="file-import-modal-actions">
              <button type="button" className="file-import-modal-cancel" autoFocus disabled={isSaving} onClick={() => setDeleting(null)}>Annuler</button>
              <button type="button" className="file-import-modal-confirm" disabled={isSaving} onClick={() => removeMap(deleting.id)}>Supprimer la carte</button>
            </div>
          </>
        )}
      </dialog>
      <dialog
        ref={renameDialogRef}
        className="file-import-modal"
        aria-labelledby="offline-map-rename-title"
        onCancel={(event) => { event.preventDefault(); if (!isSaving) setRenaming(null) }}
        onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!isSaving) setRenaming(null) } }}
        onClose={() => setRenaming(null)}
        onClick={(event) => { if (!isSaving && event.target === event.currentTarget) setRenaming(null) }}
      >
        {renaming && (
          <>
            <div className="file-import-modal-header"><h2 id="offline-map-rename-title">Renommer la carte</h2></div>
            <form className="file-import-modal-form" onSubmit={saveName}>
              <input className="file-import-rename-input" type="text" value={renameValue} aria-label="Nouveau nom de la carte" autoFocus onChange={(event) => setRenameValue(event.target.value)} />
              {error && <p className="offline-maps-error" role="alert">{error}</p>}
              <div className="file-import-modal-actions">
                <button type="button" className="file-import-modal-cancel" disabled={isSaving} onClick={() => setRenaming(null)}>Annuler</button>
                <button type="submit" className="file-import-modal-submit" disabled={isSaving || !renameValue.trim()}>Enregistrer</button>
              </div>
            </form>
          </>
        )}
      </dialog>
    </>
  )
}
