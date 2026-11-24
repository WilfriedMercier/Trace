import { useId, useRef, useState } from 'react'

const ACCEPTED_FILE_TYPES = /\.(geojson|json|gpx)$/i

export default function FileImportPanel() {
  const listId = useId()
  const fileInputRef = useRef(null)
  const [isOpen, setIsOpen] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [files, setFiles] = useState([])
  const [expandedFiles, setExpandedFiles] = useState(() => new Set())
  const [error, setError] = useState('')

  const addFiles = (fileList) => {
    const incomingFiles = Array.from(fileList)
    if (incomingFiles.length === 0) return

    const validFiles = incomingFiles.filter((file) =>
      ACCEPTED_FILE_TYPES.test(file.name),
    )

    setFiles((currentFiles) => {
      const existingNames = new Set(
        currentFiles.map((fileName) => fileName.toLocaleLowerCase()),
      )
      const newFiles = []

      validFiles.forEach((file) => {
        const key = file.name.toLocaleLowerCase()
        if (existingNames.has(key)) return

        existingNames.add(key)
        newFiles.push(file.name)
      })

      return [...currentFiles, ...newFiles]
    })
    setError(
      validFiles.length === incomingFiles.length
        ? ''
        : 'Choisissez des fichiers GeoJSON ou GPX.',
    )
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

  return (
    <>
      <button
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
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 16V4m0 0L7 9m5-5 5 5" />
            <path d="M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" />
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

          <ul className="file-import-file-list" aria-label="Fichiers chargés">
            {files.map((fileName, index) => {
              const key = fileName.toLocaleLowerCase()
              const detailsId = `${listId}-details-${index}`
              const isExpanded = expandedFiles.has(key)
              const displayName =
                fileName.replace(/\.(geojson|json|gpx)$/i, '') || fileName

              return (
                <li className="file-import-file" key={key}>
                  <div className="file-import-file-row">
                    <span className="file-import-file-name" title={fileName}>
                      {displayName}
                    </span>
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
                  />
                </li>
              )
            })}
          </ul>

          <div className="file-import-spacer" />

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
