import { useEffect, useRef, useState } from 'react'
import { getPlanSize, planSync, runSync } from './sync.js'

const hikeName = (hike) => hike.displayName || hike.fileName.replace(/\.[^.]+$/, '')

const folderIcon = (
  <svg className="sync-folder-icon" aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </svg>
)

const fieldLabels = {
  name: 'Nom du dossier',
  displayName: 'Nom de la randonnée',
  color: 'Couleur de la randonnée',
  folderId: 'Dossier de la randonnée',
  order: 'Ordre',
}

function ConflictValue({ field, value, label }) {
  if (field === 'order') return <span className="sync-value sync-order">{label}</span>
  if (field === 'folderId') return <span className="sync-value">{label ? `Dossier « ${label} »` : 'Aucun dossier'}</span>
  if (field === 'color') {
    return (
      <span className="sync-value">
        <span className="sync-swatch" style={{ background: value }} aria-hidden="true" />
        {value}
      </span>
    )
  }
  return <span className="sync-value">{value ? `« ${value} »` : 'Nom du fichier (sans nom personnalisé)'}</span>
}

function ConflictList({ conflicts, choices, onChoose }) {
  if (conflicts.length === 0) return null
  return (
    <section className="sync-section">
      <h3>Modifications différentes ({conflicts.length})</h3>
      <p className="sync-hint">Pour chaque modification, choisissez la version à conserver.</p>
      <div className="sync-conflicts">
        {conflicts.map((conflict) => (
          <fieldset key={conflict.key} className="sync-conflict">
            <legend>
              {conflict.kind === 'order'
                ? conflict.subject
                : `${conflict.kind === 'folder' ? 'Dossier' : 'Randonnée'} « ${conflict.subject} » — ${fieldLabels[conflict.field]}`}
            </legend>
            {[['local', "Version de l'appareil"], ['remote', 'Version du serveur']].map(([side, label]) => (
              <label key={side} className="sync-choice">
                <input
                  type="radio"
                  name={conflict.key}
                  checked={choices[conflict.key] === side}
                  onChange={() => onChoose(conflict.key, side)}
                />
                <span>
                  <strong>Garder la {label.toLowerCase()}</strong>
                  <ConflictValue field={conflict.field} value={conflict[side]} label={conflict[`${side}Label`]} />
                </span>
              </label>
            ))}
          </fieldset>
        ))}
      </div>
    </section>
  )
}

// Hikes are grouped under their folder (collapsible); folders without hikes in
// the transfer are listed on their own.
function TransferList({ title, folders, hikes, folderNames }) {
  if (folders.length === 0 && hikes.length === 0) return null
  const newFolderIds = new Set(folders.map((folder) => folder.id))
  const groups = new Map(folders.map((folder) => [folder.id, []]))
  const loose = []
  for (const hike of hikes) {
    if (hike.folderId && (groups.has(hike.folderId) || folderNames[hike.folderId])) {
      if (!groups.has(hike.folderId)) groups.set(hike.folderId, [])
      groups.get(hike.folderId).push(hike)
    } else {
      loose.push(hike)
    }
  }
  const hikeItem = (hike) => (
    <li key={hike.id}>
      <span className="sync-tag">Nouvelle randonnée</span> {hikeName(hike)}
    </li>
  )
  return (
    <section className="sync-section">
      <h3>{title} ({folders.length + hikes.length})</h3>
      <div className="sync-tree">
        {[...groups].map(([id, items]) => (
          <details key={id} className="sync-folder">
            <summary>
              <span className="sync-chevron" aria-hidden="true" />
              {folderIcon}
              <span className="sync-folder-name">{folderNames[id] ?? 'Dossier'}</span>
              <span className="sync-tag">{newFolderIds.has(id) ? 'Nouveau dossier' : 'Dossier existant'}</span>
              <small>{items.length} {items.length === 1 ? 'randonnée' : 'randonnées'}</small>
            </summary>
            {items.length > 0 && <ul>{items.map(hikeItem)}</ul>}
          </details>
        ))}
        {loose.length > 0 && <ul className="sync-loose">{loose.map(hikeItem)}</ul>}
      </div>
    </section>
  )
}

export default function SyncDialog({ isOpen, serverUrl, flush, onClose, onSynced, onNotice }) {
  const dialogRef = useRef(null)
  const [phase, setPhase] = useState('loading')
  const [plan, setPlan] = useState(null)
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState('')
  const [choices, setChoices] = useState({})
  const changedRef = useRef(false)

  useEffect(() => {
    const dialog = dialogRef.current
    if (isOpen && !dialog.open) dialog.showModal()
    if (!isOpen && dialog.open) dialog.close()
  }, [isOpen])

  useEffect(() => {
    if (!isOpen) return undefined
    let active = true
    changedRef.current = false
    setPhase('loading')
    setPlan(null)
    setError('')
    setChoices({})
    Promise.resolve(flush?.())
      .then(() => planSync(serverUrl))
      .then((result) => {
        if (!active) return
        setPlan(result)
        setPhase('confirm')
      })
      .catch((reason) => {
        if (!active) return
        setError(reason.message)
        setPhase('error')
      })
    return () => { active = false }
  }, [isOpen, serverUrl, flush])

  const isBusy = phase === 'syncing'
  const close = () => {
    if (isBusy) return
    onClose()
    if (changedRef.current) onSynced(true)
  }

  const start = async () => {
    setPhase('syncing')
    setProgress({ completed: 0, total: getPlanSize(plan), label: '' })
    try {
      await runSync(serverUrl, plan, setProgress, choices)
      onClose()
      onSynced(plan.downloadFolders.length + plan.downloadHikes.length + plan.conflicts.length > 0)
      onNotice?.('Synchronisation réussie')
    } catch (reason) {
      // Downloaded records are already stored, so the list must still refresh.
      changedRef.current = true
      setError(reason.message)
      setPhase('error')
    }
  }

  const isComplete = plan ? plan.conflicts.every(({ key }) => choices[key]) : false
  const size = plan ? getPlanSize(plan) : 0
  const percent = progress?.total ? Math.round((progress.completed / progress.total) * 100) : 0

  return (
    <dialog
      ref={dialogRef}
      className="file-import-modal sync-dialog"
      aria-labelledby="sync-title"
      onCancel={(event) => { event.preventDefault(); close() }}
      onClose={() => { if (!isBusy) onClose() }}
    >
      <div className="file-import-modal-header"><h2 id="sync-title">Synchronisation</h2></div>
      {phase === 'loading' && (
        <p className="sync-line"><span className="drawing-route-spinner" aria-hidden="true" />Analyse en cours…</p>
      )}
      {phase === 'confirm' && plan && (
        size === 0 ? (
          <>
            <p>Tout est déjà synchronisé avec le serveur.</p>
            <div className="file-import-modal-actions">
              <button type="button" className="file-import-modal-cancel" autoFocus onClick={close}>Fermer</button>
            </div>
          </>
        ) : (
          <>
            <p>La synchronisation va appliquer les changements suivants entre cet appareil et le serveur.</p>
            <div className="sync-lists">
              <TransferList title="À télécharger depuis le serveur" folders={plan.downloadFolders} hikes={plan.downloadHikes} folderNames={plan.folderNames} />
              <ConflictList conflicts={plan.conflicts} choices={choices} onChoose={(key, side) => setChoices((current) => ({ ...current, [key]: side }))} />
              <TransferList title="À envoyer vers le serveur" folders={plan.uploadFolders} hikes={plan.uploadHikes} folderNames={plan.folderNames} />
            </div>
            <div className="file-import-modal-actions">
              <button type="button" className="file-import-modal-cancel" autoFocus onClick={close}>Annuler</button>
              <button type="button" className="file-import-modal-submit" disabled={!isComplete} onClick={start}>Synchroniser</button>
            </div>
          </>
        )
      )}
      {phase === 'syncing' && progress && (
        <>
          <p className="sync-line"><span className="drawing-route-spinner" aria-hidden="true" />{progress.label || 'Synchronisation…'}</p>
          <progress className="sync-progress" max={progress.total} value={progress.completed} aria-label="Progression de la synchronisation" />
          <p className="sync-count">{progress.completed} / {progress.total} ({percent} %)</p>
        </>
      )}
      {phase === 'error' && (
        <>
          <p className="offline-maps-error" role="alert">Échec de la synchronisation : {error}</p>
          <div className="file-import-modal-actions">
            <button type="button" className="file-import-modal-cancel" autoFocus onClick={close}>Fermer</button>
          </div>
        </>
      )}
    </dialog>
  )
}
