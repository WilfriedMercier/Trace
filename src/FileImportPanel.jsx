import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { summarizeTrack } from './elevationProfile.js'
import { parseTrackFile } from './trackFiles.js'

const ACCEPTED_FILE_TYPES = /\.(geojson|json|gpx)$/i
const FILE_NAME_COLLATOR = new Intl.Collator('fr', {
  numeric: true,
  sensitivity: 'base',
})

function getDisplayName(fileName) {
  return fileName.replace(/\.(geojson|json|gpx)$/i, '') || fileName
}

function getTrackDisplayName(track) {
  return track.displayName || getDisplayName(track.fileName)
}

function formatDistance(distance) {
  return `${(distance / 1000).toFixed(2)} km`
}

function formatElevation(elevation) {
  return `${Math.round(elevation)} m`
}

function formatGrade(grade) {
  if (grade === null) return '—'
  return `${grade > 0 ? '+' : ''}${grade.toFixed(1)}%`
}

function normalizeSearchText(value) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

function fuzzyMatchesName(name, query) {
  if (name.includes(query)) return true

  const maxEdits = Math.min(2, Math.floor(query.length / 4))
  if (maxEdits === 0) return false

  let previousRow = Array.from(
    { length: query.length + 1 },
    (_, index) => index,
  )

  for (const character of name) {
    const currentRow = [0]

    for (let index = 1; index <= query.length; index += 1) {
      const substitutionCost = character === query[index - 1] ? 0 : 1
      currentRow[index] = Math.min(
        previousRow[index] + 1,
        currentRow[index - 1] + 1,
        previousRow[index - 1] + substitutionCost,
      )
    }

    if (currentRow[query.length] <= maxEdits) return true
    previousRow = currentRow
  }

  return false
}

export default function FileImportPanel({
  resetSignal,
  tracks,
  onFilesAdded,
  onCenterFile,
  onRenameFile,
  onChangeFileColor,
  onDeleteFile,
}) {
  const listId = useId()
  const fileInputRef = useRef(null)
  const triggerRef = useRef(null)
  const draggedFileRef = useRef(null)
  const resetGenerationRef = useRef(0)
  const fileNamesRef = useRef(new Set())
  const processingNamesRef = useRef(new Set())
  const [isOpen, setIsOpen] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [files, setFiles] = useState([])
  const [expandedFiles, setExpandedFiles] = useState(() => new Set())
  const [searchQuery, setSearchQuery] = useState('')
  const [sortDirection, setSortDirection] = useState(null)
  const [dropTarget, setDropTarget] = useState(null)
  const [error, setError] = useState('')
  const [editingFileId, setEditingFileId] = useState(null)
  const [renameValue, setRenameValue] = useState('')

  useLayoutEffect(() => {
    if (resetSignal === 0) return

    resetGenerationRef.current += 1
    fileNamesRef.current.clear()
    processingNamesRef.current.clear()
    draggedFileRef.current = null
    setIsDragging(false)
    setFiles([])
    setExpandedFiles(new Set())
    setSearchQuery('')
    setSortDirection(null)
    setDropTarget(null)
    setError('')
    setEditingFileId(null)
    setRenameValue('')
  }, [resetSignal])

  useEffect(() => {
    if (!isOpen) return undefined

    const closeOnEscape = (event) => {
      if (event.key !== 'Escape') return
      if (
        event.target instanceof Element &&
        event.target.closest('dialog[open]')
      ) {
        return
      }

      event.preventDefault()
      event.stopPropagation()
      setIsOpen(false)
      triggerRef.current?.focus()
    }

    window.addEventListener('keydown', closeOnEscape, true)
    return () => window.removeEventListener('keydown', closeOnEscape, true)
  }, [isOpen])

  const addFiles = async (fileList) => {
    const incomingFiles = Array.from(fileList)
    if (incomingFiles.length === 0) return

    const resetGeneration = resetGenerationRef.current
    const messages = []
    const loadedFiles = []

    for (const file of incomingFiles) {
      if (resetGeneration !== resetGenerationRef.current) break
      if (!ACCEPTED_FILE_TYPES.test(file.name)) {
        messages.push(`${file.name} : choisissez un fichier GeoJSON ou GPX.`)
        continue
      }

      const fileId = file.name.toLocaleLowerCase()
      if (
        fileNamesRef.current.has(fileId) ||
        processingNamesRef.current.has(fileId)
      ) {
        continue
      }

      processingNamesRef.current.add(fileId)
      try {
        const geojson = await parseTrackFile(file)
        if (resetGeneration !== resetGenerationRef.current) continue
        fileNamesRef.current.add(fileId)
        loadedFiles.push({ fileId, fileName: file.name, geojson })
      } catch (fileError) {
        if (resetGeneration === resetGenerationRef.current) {
          messages.push(
            `${file.name} : ${fileError instanceof Error ? fileError.message : 'fichier corrompu.'}`,
          )
        }
      } finally {
        if (resetGeneration === resetGenerationRef.current) {
          processingNamesRef.current.delete(fileId)
        }
      }
    }

    if (resetGeneration !== resetGenerationRef.current) return

    if (loadedFiles.length > 0) {
      setFiles((currentFiles) => [
        ...currentFiles,
        ...loadedFiles.map(({ fileName }) => fileName),
      ])
      onFilesAdded(loadedFiles)
    }
    setError(messages.join(' '))
  }

  const handleFileChange = (event) => {
    addFiles(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
  }

  const handleDrop = (event) => {
    event.preventDefault()
    setIsDragging(false)
    addFiles(event.dataTransfer.files ?? [])
  }

  const toggleFileDetails = (fileName) => {
    const key = fileName.toLocaleLowerCase()
    setExpandedFiles((currentFiles) => {
      const nextFiles = new Set(currentFiles)
      if (nextFiles.has(key)) {
        nextFiles.delete(key)
      } else {
        nextFiles.add(key)
      }
      return nextFiles
    })
  }

  const handleDeleteFile = (fileId, displayName) => {
    if (
      !window.confirm(
        `Supprimer la randonnée « ${displayName} » ? Cette action est définitive.`,
      )
    ) {
      return
    }

    onDeleteFile(fileId)
    fileNamesRef.current.delete(fileId)
    setFiles((currentFiles) =>
      currentFiles.filter(
        (fileName) => fileName.toLocaleLowerCase() !== fileId,
      ),
    )
    setExpandedFiles((currentFiles) => {
      const nextFiles = new Set(currentFiles)
      nextFiles.delete(fileId)
      return nextFiles
    })
    setEditingFileId((currentFileId) =>
      currentFileId === fileId ? null : currentFileId,
    )
  }

  const commitRename = (event, fileId) => {
    event.preventDefault()
    const displayName = renameValue.trim()
    if (!displayName) return

    onRenameFile(fileId, displayName)
    setEditingFileId(null)
  }

  const handleFileDragStart = (event, fileName) => {
    draggedFileRef.current = fileName
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', fileName)
  }

  const handleFileDragOver = (event, fileName) => {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'

    const bounds = event.currentTarget.getBoundingClientRect()
    setDropTarget({
      fileName,
      position: event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after',
    })
  }

  const handleFileDrop = (event, targetFileName) => {
    event.preventDefault()
    const sourceFileName =
      draggedFileRef.current || event.dataTransfer.getData('text/plain')
    const bounds = event.currentTarget.getBoundingClientRect()
    const position =
      event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after'

    if (sourceFileName && sourceFileName !== targetFileName) {
      const reorderedVisibleFiles = [...visibleFiles]
      const sourceIndex = reorderedVisibleFiles.indexOf(sourceFileName)
      const targetIndex = reorderedVisibleFiles.indexOf(targetFileName)
      if (sourceIndex !== -1 && targetIndex !== -1) {
        const [movedFile] = reorderedVisibleFiles.splice(sourceIndex, 1)
        const adjustedTargetIndex = reorderedVisibleFiles.indexOf(targetFileName)
        const insertIndex =
          adjustedTargetIndex + (position === 'after' ? 1 : 0)
        reorderedVisibleFiles.splice(insertIndex, 0, movedFile)

        const didReorder = !reorderedVisibleFiles.every(
          (fileName, index) => fileName === visibleFiles[index],
        )
        if (didReorder) {
          const visibleFileNames = new Set(
            visibleFiles.map((fileName) => fileName.toLocaleLowerCase()),
          )
          setFiles((currentFiles) => {
            let visibleIndex = 0
            return currentFiles.map((fileName) =>
              visibleFileNames.has(fileName.toLocaleLowerCase())
                ? reorderedVisibleFiles[visibleIndex++]
                : fileName,
            )
          })
          setSortDirection(null)
        }
      }

    }

    draggedFileRef.current = null
    setDropTarget(null)
  }

  const normalizedQuery = normalizeSearchText(searchQuery.trim())
  const getFileTrack = (fileName) =>
    tracks.find((track) => track.fileId === fileName.toLocaleLowerCase())
  const getFileDisplayName = (fileName) => {
    const track = getFileTrack(fileName)
    return track ? getTrackDisplayName(track) : getDisplayName(fileName)
  }
  const visibleFiles = files
    .filter((fileName) =>
      fuzzyMatchesName(
        normalizeSearchText(getFileDisplayName(fileName)),
        normalizedQuery,
      ),
    )
    .sort((first, second) => {
      if (!sortDirection) return 0

      const comparison = FILE_NAME_COLLATOR.compare(
        getFileDisplayName(first),
        getFileDisplayName(second),
      )
      const stableComparison =
        comparison ||
        FILE_NAME_COLLATOR.compare(
          getDisplayName(first),
          getDisplayName(second),
        )
      return sortDirection === 'asc' ? stableComparison : -stableComparison
    })
  const sortLabel =
    sortDirection === 'asc'
      ? 'A → Z'
      : sortDirection === 'desc'
        ? 'Z → A'
        : 'Sans tri'
  const statisticsByFileId = useMemo(
    () => new Map(tracks.map((track) => [track.fileId, summarizeTrack(track)])),
    [tracks],
  )

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`file-panel-trigger${isOpen ? ' is-open' : ''}`}
        aria-label={
          isOpen
            ? "Fermer le panneau d'importation"
            : "Ouvrir le panneau d'importation"
        }
        aria-expanded={isOpen}
        aria-controls="file-import-panel"
        onClick={() => setIsOpen((open) => !open)}
      >
        {isOpen ? (
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="22"
            height="22"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        ) : (
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="22"
            height="22"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="14" cy="4" r="2" />
            <path d="m12 7.5 2.5-.8 2.4 2.4 2.2.7M12 7.5l-2 4.2 3 2.3M13 14l-2.5 3.8L8 20m5-6 3 2.3 1.5 3.7M8 11.7l-2.2 8M19 11.7l1.4 8" />
          </svg>
        )}
      </button>

      <aside
        id="file-import-panel"
        className={`file-import-panel${isOpen ? ' is-open' : ''}`}
        aria-labelledby="file-import-title"
        aria-hidden={!isOpen}
      >
        <div className="file-import-content">
          <header className="file-import-header">
            <div>
              <p className="file-import-eyebrow">Données</p>
              <h2 id="file-import-title">Importer un fichier</h2>
            </div>
          </header>

          {files.length > 0 && (
            <div className="file-import-controls">
              <label className="file-import-search">
                <span className="sr-only">Rechercher un fichier</span>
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
                  <circle cx="10.8" cy="10.8" r="6.8" />
                  <path d="m16 16 4.5 4.5" />
                </svg>
                <input
                  type="search"
                  value={searchQuery}
                  placeholder="Rechercher un fichier"
                  onChange={(event) => setSearchQuery(event.target.value)}
                />
              </label>
              <button
                type="button"
                className={`file-import-sort${sortDirection ? ' is-active' : ''}`}
                aria-label={`Mode de tri actuel : ${sortLabel}`}
                aria-pressed={sortDirection !== null}
                onClick={() =>
                  setSortDirection((direction) =>
                    direction === null
                      ? 'asc'
                      : direction === 'asc'
                        ? 'desc'
                        : null,
                  )
                }
              >
                {sortLabel}
              </button>
            </div>
          )}

          <ul
            className="file-import-file-list"
            aria-label="Fichiers chargés"
            aria-live="polite"
          >
            {visibleFiles.map((fileName, index) => {
              const key = fileName.toLocaleLowerCase()
              const detailsId = `${listId}-details-${index}`
              const isExpanded = expandedFiles.has(key)
              const track = getFileTrack(fileName)
              const statistics = track
                ? statisticsByFileId.get(track.fileId)
                : null
              const displayName = track
                ? getTrackDisplayName(track)
                : getDisplayName(fileName)
              const isDropTarget =
                dropTarget?.fileName.toLocaleLowerCase() === key

              return (
                <li
                  className={`file-import-file${isDropTarget ? ` is-drop-target-${dropTarget.position}` : ''}${draggedFileRef.current?.toLocaleLowerCase() === key ? ' is-dragging' : ''}`}
                  key={key}
                  draggable
                  onDragStart={(event) => handleFileDragStart(event, fileName)}
                  onDragOver={(event) => handleFileDragOver(event, fileName)}
                  onDrop={(event) => handleFileDrop(event, fileName)}
                  onDragEnd={() => {
                    draggedFileRef.current = null
                    setDropTarget(null)
                  }}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) {
                      setDropTarget(null)
                    }
                  }}
                >
                  <div className="file-import-file-row">
                    <svg
                      className="file-import-drag-handle"
                      aria-hidden="true"
                      viewBox="0 0 16 20"
                      width="12"
                      height="16"
                      fill="currentColor"
                    >
                      <circle cx="5" cy="4" r="1.2" />
                      <circle cx="11" cy="4" r="1.2" />
                      <circle cx="5" cy="10" r="1.2" />
                      <circle cx="11" cy="10" r="1.2" />
                      <circle cx="5" cy="16" r="1.2" />
                      <circle cx="11" cy="16" r="1.2" />
                    </svg>
                    <span className="file-import-file-name" title={fileName}>
                      {displayName}
                    </span>
                    <button
                      type="button"
                      className="file-import-center"
                      aria-label={`Centrer la carte sur ${displayName}`}
                      title={`Centrer la carte sur ${displayName}`}
                      onClick={() => {
                        onCenterFile(key)
                        setIsOpen(false)
                      }}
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
                        strokeLinejoin="round"
                      >
                        <circle cx="12" cy="12" r="8" />
                        <circle cx="12" cy="12" r="2" />
                        <path d="M12 2v3m0 14v3M2 12h3m14 0h3" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      className="file-import-details-toggle"
                      aria-label={`Afficher les informations pour ${displayName}`}
                      aria-expanded={isExpanded}
                      aria-controls={detailsId}
                      onClick={() => toggleFileDetails(fileName)}
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        width="18"
                        height="18"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    </button>
                  </div>
                  <div
                    id={detailsId}
                    className="file-import-file-details"
                    hidden={!isExpanded}
                  >
                    {track && (
                      <>
                        <div className="file-import-detail-actions">
                          <input
                            className="file-import-color-picker"
                            type="color"
                            value={track.color ?? '#d12f2f'}
                            aria-label={`Changer la couleur de ${displayName}`}
                            title={`Changer la couleur de ${displayName}`}
                            onChange={(event) =>
                              onChangeFileColor(key, event.target.value)
                            }
                          />
                          <button
                            type="button"
                            className="file-import-detail-action"
                            aria-label={`Renommer ${displayName}`}
                            title={`Renommer ${displayName}`}
                            onClick={() => {
                              setRenameValue(displayName)
                              setEditingFileId(key)
                            }}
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
                              strokeLinejoin="round"
                            >
                              <path d="m15 5 4 4M4 20l4.3-.9L19 8.4 15.6 5 4.9 15.7 4 20Z" />
                            </svg>
                          </button>
                          <button
                            type="button"
                            className="file-import-detail-action file-import-delete"
                            aria-label={`Supprimer ${displayName}`}
                            title={`Supprimer ${displayName}`}
                            onClick={() =>
                              handleDeleteFile(key, displayName)
                            }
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
                              strokeLinejoin="round"
                            >
                              <path d="M4 7h16M10 11v6m4-6v6M5 7l1 14h12l1-14M9 7V4h6v3" />
                            </svg>
                          </button>
                        </div>
                        {editingFileId === key && (
                          <form
                            className="file-import-rename-form"
                            onSubmit={(event) => commitRename(event, key)}
                          >
                            <input
                              className="file-import-rename-input"
                              type="text"
                              value={renameValue}
                              aria-label={`Nouveau nom pour ${displayName}`}
                              autoFocus
                              onChange={(event) =>
                                setRenameValue(event.target.value)
                              }
                              onKeyDown={(event) => {
                                if (event.key === 'Escape') {
                                  setEditingFileId(null)
                                }
                              }}
                            />
                            <button
                              type="submit"
                              className="file-import-rename-save"
                              disabled={!renameValue.trim()}
                            >
                              Enregistrer
                            </button>
                            <button
                              type="button"
                              className="file-import-rename-cancel"
                              onClick={() => setEditingFileId(null)}
                            >
                              Annuler
                            </button>
                          </form>
                        )}
                        {statistics && (
                          <div
                            className="file-import-statistics"
                            role="group"
                            aria-label={`Statistiques de ${displayName}`}
                          >
                            {[
                              ['Distance totale', formatDistance(statistics.distance)],
                              ['Dénivelé positif', formatElevation(statistics.ascent)],
                              ['Dénivelé négatif', formatElevation(statistics.descent)],
                              [
                                'Pente moyenne en montée',
                                formatGrade(statistics.averageUphillGrade),
                              ],
                              [
                                'Pente moyenne en descente',
                                formatGrade(statistics.averageDownhillGrade),
                              ],
                            ].map(([label, value]) => (
                              <div className="file-import-statistic" key={label}>
                                <span className="file-import-statistic-label">
                                  {label}
                                </span>
                                <strong>{value}</strong>
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>

          <div className="file-import-upload">
            <input
              ref={fileInputRef}
              className="file-import-input"
              type="file"
              multiple
              accept=".geojson,.json,.gpx,application/geo+json,application/gpx+xml"
              aria-label="Choisir des fichiers GeoJSON ou GPX"
              onChange={handleFileChange}
            />
            <button
              type="button"
              className={`file-drop-zone${isDragging ? ' is-dragging' : ''}`}
              onClick={() => fileInputRef.current?.click()}
              onDragEnter={() => setIsDragging(true)}
              onDragOver={(event) => {
                event.preventDefault()
                setIsDragging(true)
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) {
                  setIsDragging(false)
                }
              }}
              onDrop={handleDrop}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="30"
                height="30"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 16V4m0 0L7 9m5-5 5 5" />
                <path d="M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" />
              </svg>
              <span className="file-drop-title">
                {isDragging ? 'Déposez le fichier ici' : 'Glissez-déposez un fichier'}
              </span>
              <span className="file-drop-browse">ou cliquez pour parcourir</span>
              <small>GeoJSON (.geojson, .json) ou GPX (.gpx)</small>
            </button>
            {error && (
              <p className="file-import-message is-error" role="alert">
                {error}
              </p>
            )}
          </div>
        </div>
      </aside>
    </>
  )
}
