import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  combineTracksForElevationProfile,
  summarizeTrack,
} from './elevationProfile.js'
import { parseTrackFile } from './trackFiles.js'
import PanelResizeHandle from './PanelResizeHandle.jsx'

const ACCEPTED_FILE_TYPES = /\.(geojson|json|gpx)$/i
const FILE_DRAG_TYPE = 'application/x-trace-hike'
const FOLDER_DRAG_TYPE = 'application/x-trace-folder'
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

function Statistics({ statistics, label }) {
  if (!statistics) return null

  return (
    <div
      className="file-import-statistics"
      role="group"
      aria-label={`Statistiques de ${label}`}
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
      ].map(([name, value]) => (
        <div className="file-import-statistic" key={name}>
          <span className="file-import-statistic-label">{name}</span>
          <strong>{value}</strong>
        </div>
      ))}
    </div>
  )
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

function sortFileNames(fileNames, direction, getFileDisplayName) {
  return [...fileNames].sort((first, second) => {
    if (!direction) return 0

    const comparison = FILE_NAME_COLLATOR.compare(
      getFileDisplayName(first),
      getFileDisplayName(second),
    )
    const stableComparison =
      comparison ||
      FILE_NAME_COLLATOR.compare(getDisplayName(first), getDisplayName(second))
    return direction === 'asc' ? stableComparison : -stableComparison
  })
}

export function SortIcon({ direction }) {
  return (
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
      {direction === 'asc' ? (
        <>
          <path d="M5 5v14m0 0-3-3m3 3 3-3" />
          <text
            x="12"
            y="10"
            fill="currentColor"
            stroke="none"
            fontSize="8"
            fontWeight="600"
          >
            A
          </text>
          <text
            x="12"
            y="20"
            fill="currentColor"
            stroke="none"
            fontSize="8"
            fontWeight="600"
          >
            Z
          </text>
        </>
      ) : direction === 'desc' ? (
        <>
          <path d="M5 19V5m0 0-3 3m3-3 3 3" />
          <text
            x="12"
            y="10"
            fill="currentColor"
            stroke="none"
            fontSize="8"
            fontWeight="600"
          >
            Z
          </text>
          <text
            x="12"
            y="20"
            fill="currentColor"
            stroke="none"
            fontSize="8"
            fontWeight="600"
          >
            A
          </text>
        </>
      ) : (
        <path d="M7 4v16m0 0-3-3m3 3 3-3M17 20V4m0 0 3 3m-3-3-3 3" />
      )}
    </svg>
  )
}

export default function FileImportPanel({
  resetSignal,
  closeSignal,
  onOpenChange,
  onCreateMagicLink,
  onSync,
  syncStatus,
  syncDirections,
  deletionScope,
  library,
  tracks,
  onLayoutChange,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onFilesAdded,
  onCenterFile,
  onCenterFolder,
  onRenameFile,
  onChangeFileColor,
  onExportFile,
  onDeleteFile,
}) {
  const listId = useId()
  const fileInputRef = useRef(null)
  const triggerRef = useRef(null)
  const deletionNote = deletionScope && (
    <p className="file-import-delete-scope">
      {deletionScope === 'server'
        ? 'Cette suppression sera définitive sur cet appareil et sur le serveur.'
        : 'Cette suppression aura lieu uniquement sur cet appareil.'}
    </p>
  )
  const folderDeleteDialogRef = useRef(null)
  const fileDeleteDialogRef = useRef(null)
  const renameDialogRef = useRef(null)
  const draggedFileRef = useRef(null)
  const draggedFolderRef = useRef(null)
  const resetGenerationRef = useRef(0)
  const fileNamesRef = useRef(new Set())
  const [isOpen, setIsOpen] = useState(false)

  useEffect(() => {
    onOpenChange?.(isOpen)
  }, [isOpen, onOpenChange])

  useEffect(() => {
    if (closeSignal) setIsOpen(false)
  }, [closeSignal])
  const [panelWidth, setPanelWidth] = useState(null)
  const [isDragging, setIsDragging] = useState(false)
  const [files, setFiles] = useState([])
  const [folders, setFolders] = useState([])
  const [folderByFileId, setFolderByFileId] = useState({})
  const [folderSearchQueries, setFolderSearchQueries] = useState({})
  const [folderSortDirections, setFolderSortDirections] = useState({})
  const [collapsedFolders, setCollapsedFolders] = useState(() => new Set())
  const [expandedFiles, setExpandedFiles] = useState(() => new Set())
  const [expandedFolderStats, setExpandedFolderStats] = useState(
    () => new Set(),
  )
  const [searchQuery, setSearchQuery] = useState('')
  const [sortDirection, setSortDirection] = useState(null)
  const [dropTarget, setDropTarget] = useState(null)
  const [folderDropTargetId, setFolderDropTargetId] = useState(null)
  const [folderOrderDropTarget, setFolderOrderDropTarget] = useState(null)
  const [error, setError] = useState('')
  const [fileDeletion, setFileDeletion] = useState(null)
  const [renameTarget, setRenameTarget] = useState(null)
  const [renameValue, setRenameValue] = useState('')
  const [folderDeletion, setFolderDeletion] = useState(null)

  useLayoutEffect(() => {
    if (resetSignal === 0) return

    resetGenerationRef.current += 1
    fileNamesRef.current.clear()
    draggedFileRef.current = null
    draggedFolderRef.current = null
    setIsDragging(false)
    setFiles([])
    setFolders([])
    setFolderByFileId({})
    setFolderSearchQueries({})
    setFolderSortDirections({})
    setCollapsedFolders(new Set())
    setExpandedFiles(new Set())
    setExpandedFolderStats(new Set())
    setSearchQuery('')
    setSortDirection(null)
    setDropTarget(null)
    setFolderDropTargetId(null)
    setFolderOrderDropTarget(null)
    setError('')
    setFileDeletion(null)
    setRenameTarget(null)
    setRenameValue('')
    setFolderDeletion(null)
  }, [resetSignal])

  useLayoutEffect(() => {
    if (library.version === 0) return

    setFolders(library.folders)
    setFolderByFileId(library.folderByFileId)
    setCollapsedFolders(new Set(library.folders.map((folder) => folder.id)))
  }, [library])

  // Hike identifiers are UUIDs, so files holds hike ids rather than names.
  useEffect(() => {
    const newTracks = tracks.filter(
      (track) => !fileNamesRef.current.has(track.fileId),
    )
    if (newTracks.length === 0) return

    newTracks.forEach((track) => fileNamesRef.current.add(track.fileId))
    setFiles((currentFiles) => [
      ...currentFiles,
      ...newTracks.map((track) => track.fileId),
    ])
  }, [tracks])

  useEffect(() => {
    const knownIds = new Set(tracks.map((track) => track.fileId))
    onLayoutChange({
      folders: folders.map((folder) => folder.id),
      hikes: files
        .filter((fileId) => knownIds.has(fileId))
        .map((fileId) => ({
          id: fileId,
          folderId: folderByFileId[fileId] ?? null,
        })),
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, folders, folderByFileId])

  useEffect(() => {
    if (!isOpen) return undefined

    const closeOnEscape = (event) => {
      const isSearchField =
        event.target instanceof Element &&
        event.target.closest('.file-import-search, .file-import-folder-search')
      if (event.key === 'Enter' && isSearchField) {
        event.preventDefault()
        event.target.blur()
        return
      }
      if (event.key !== 'Escape') return
      if (document.querySelector('.app.is-selecting-offline-map, .offline-maps-progress')) return
      if (isSearchField) {
        event.preventDefault()
        event.stopPropagation()
        event.target.blur()
        return
      }
      const activeDialog =
        event.target instanceof Element
          ? event.target.closest('dialog[open]')
          : null
      if (
        activeDialog &&
        [
          folderDeleteDialogRef.current,
          fileDeleteDialogRef.current,
          renameDialogRef.current,
        ].includes(activeDialog)
      ) {
        event.preventDefault()
        event.stopPropagation()
        if (activeDialog === folderDeleteDialogRef.current) {
          setFolderDeletion(null)
        } else if (activeDialog === fileDeleteDialogRef.current) {
          setFileDeletion(null)
        } else {
          setRenameTarget(null)
        }
        return
      }
      if (activeDialog) {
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

  useEffect(() => {
    const dialog = folderDeleteDialogRef.current
    if (!dialog) return
    if (folderDeletion && !dialog.open) dialog.showModal()
    if (!folderDeletion && dialog.open) dialog.close()
  }, [folderDeletion])

  useEffect(() => {
    const dialog = fileDeleteDialogRef.current
    if (!dialog) return
    if (fileDeletion && !dialog.open) dialog.showModal()
    if (!fileDeletion && dialog.open) dialog.close()
  }, [fileDeletion])

  useEffect(() => {
    const dialog = renameDialogRef.current
    if (!dialog) return
    if (renameTarget && !dialog.open) dialog.showModal()
    if (!renameTarget && dialog.open) dialog.close()
  }, [renameTarget])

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

      try {
        const geojson = await parseTrackFile(file)
        if (resetGeneration !== resetGenerationRef.current) continue
        const fileId = crypto.randomUUID()
        fileNamesRef.current.add(fileId)
        loadedFiles.push({ fileId, fileName: file.name, geojson })
      } catch (fileError) {
        if (resetGeneration === resetGenerationRef.current) {
          messages.push(
            `${file.name} : ${fileError instanceof Error ? fileError.message : 'fichier corrompu.'}`,
          )
        }
      }
    }

    if (resetGeneration !== resetGenerationRef.current) return

    if (loadedFiles.length > 0) {
      setFiles((currentFiles) => [
        ...currentFiles,
        ...loadedFiles.map(({ fileId }) => fileId),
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

  const createFolder = () => {
    const id = crypto.randomUUID()
    const existingNames = new Set(
      folders.map((folder) => folder.name.trim().toLocaleLowerCase()),
    )
    let number = 1
    while (existingNames.has(`dossier ${number}`)) number += 1
    const name = `Dossier ${number}`
    setFolders((currentFolders) => [...currentFolders, { id, name }])
    setCollapsedFolders((currentFolders) => new Set(currentFolders).add(id))
    onCreateFolder({ id, name })
  }

  const toggleFolder = (folderId) => {
    setCollapsedFolders((currentFolders) => {
      const nextFolders = new Set(currentFolders)
      if (nextFolders.has(folderId)) {
        nextFolders.delete(folderId)
      } else {
        nextFolders.add(folderId)
      }
      return nextFolders
    })
  }

  const requestFolderDeletion = (folderId) => {
    const folder = folders.find(
      (currentFolder) => currentFolder.id === folderId,
    )
    if (!folder) return

    const folderFiles = files.filter(
      (fileName) => folderByFileId[fileName.toLocaleLowerCase()] === folderId,
    )
    if (folderFiles.length === 0) {
      deleteFolder({ folderId, files: [] })
      return
    }
    setFolderDeletion({
      folderId,
      folderName: folder.name,
      files: folderFiles.map((fileName) => ({
        fileId: fileName.toLocaleLowerCase(),
        displayName: getFileDisplayName(fileName),
      })),
    })
  }

  const confirmFolderDeletion = () => {
    if (folderDeletion) deleteFolder(folderDeletion)
  }

  const deleteFolder = ({ folderId, files: folderFiles }) => {
    onDeleteFolder(folderId)
    const fileIds = new Set(folderFiles.map(({ fileId }) => fileId))
    folderFiles.forEach(({ fileId }) => {
      onDeleteFile(fileId)
      fileNamesRef.current.delete(fileId)
    })
    setFiles((currentFiles) =>
      currentFiles.filter(
        (fileName) => !fileIds.has(fileName.toLocaleLowerCase()),
      ),
    )
    setFolders((currentFolders) =>
      currentFolders.filter((currentFolder) => currentFolder.id !== folderId),
    )
    setFolderByFileId((currentFolders) => {
      const nextFolders = { ...currentFolders }
      Object.entries(nextFolders).forEach(([fileId, assignedFolderId]) => {
        if (assignedFolderId === folderId) delete nextFolders[fileId]
      })
      return nextFolders
    })
    setExpandedFiles(
      (currentFiles) =>
        new Set([...currentFiles].filter((fileId) => !fileIds.has(fileId))),
    )
    setCollapsedFolders((currentFolders) => {
      const nextFolders = new Set(currentFolders)
      nextFolders.delete(folderId)
      return nextFolders
    })
    setFolderSearchQueries((currentQueries) => {
      const nextQueries = { ...currentQueries }
      delete nextQueries[folderId]
      return nextQueries
    })
    setFolderSortDirections((currentDirections) => {
      const nextDirections = { ...currentDirections }
      delete nextDirections[folderId]
      return nextDirections
    })
    setRenameTarget((currentTarget) => {
      if (!currentTarget) return null
      if (currentTarget.type === 'folder') {
        return currentTarget.id === folderId ? null : currentTarget
      }
      return fileIds.has(currentTarget.id) ? null : currentTarget
    })
    if (draggedFolderRef.current === folderId) draggedFolderRef.current = null
    setFolderDropTargetId((currentFolderId) =>
      currentFolderId === folderId ? null : currentFolderId,
    )
    setFolderOrderDropTarget(null)
    setFolderDeletion(null)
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

  const requestFileDeletion = (fileId, displayName) => {
    setFileDeletion({ fileId, displayName })
  }

  const confirmFileDeletion = () => {
    if (!fileDeletion) return

    const { fileId } = fileDeletion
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
    setFolderByFileId((currentFolders) => {
      const nextFolders = { ...currentFolders }
      delete nextFolders[fileId]
      return nextFolders
    })
    setRenameTarget((currentTarget) =>
      currentTarget?.type === 'file' && currentTarget.id === fileId
        ? null
        : currentTarget,
    )
    setFileDeletion(null)
  }

  const commitRename = (event) => {
    event.preventDefault()
    const name = renameValue.trim()
    if (!name || !renameTarget) return

    if (renameTarget.type === 'file') {
      onRenameFile(renameTarget.id, name)
    } else {
      onRenameFolder(renameTarget.id, name)
      setFolders((currentFolders) =>
        currentFolders.map((folder) =>
          folder.id === renameTarget.id ? { ...folder, name } : folder,
        ),
      )
    }
    setRenameTarget(null)
  }

  const handleFileDragStart = (event, fileName) => {
    draggedFolderRef.current = null
    draggedFileRef.current = fileName
    setFolderOrderDropTarget(null)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(FILE_DRAG_TYPE, fileName)
  }

  const isHikeDrag = (event) =>
    Boolean(draggedFileRef.current) ||
    Array.from(event.dataTransfer.types).includes(FILE_DRAG_TYPE)

  const isFolderDrag = (event) =>
    Boolean(draggedFolderRef.current) ||
    Array.from(event.dataTransfer.types).includes(FOLDER_DRAG_TYPE)

  const handleFolderDragStart = (event, folderId) => {
    draggedFileRef.current = null
    draggedFolderRef.current = folderId
    setDropTarget(null)
    setFolderDropTargetId(null)
    setFolderOrderDropTarget(null)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(FOLDER_DRAG_TYPE, folderId)
  }

  const handleFileDragOver = (event, fileName) => {
    if (!isHikeDrag(event)) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'move'

    const bounds = event.currentTarget.getBoundingClientRect()
    setDropTarget({
      fileName,
      position:
        event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after',
    })
  }

  const clearFileDrag = () => {
    draggedFileRef.current = null
    setDropTarget(null)
    setFolderDropTargetId(null)
    setFolderOrderDropTarget(null)
  }

  const clearFolderDrag = () => {
    draggedFolderRef.current = null
    setDropTarget(null)
    setFolderDropTargetId(null)
    setFolderOrderDropTarget(null)
  }

  const handleFileDrop = (event, targetFileName, targetFolderId) => {
    if (!isHikeDrag(event)) return
    event.preventDefault()
    event.stopPropagation()
    const sourceFileName =
      draggedFileRef.current || event.dataTransfer.getData(FILE_DRAG_TYPE)
    const bounds = event.currentTarget.getBoundingClientRect()
    const position =
      event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after'

    const sourceFileId = sourceFileName?.toLocaleLowerCase()
    const targetFileId = targetFileName.toLocaleLowerCase()
    const sourceFolderId = folderByFileId[sourceFileId] ?? null

    if (sourceFileId && sourceFileId !== targetFileId) {
      if (sourceFolderId !== targetFolderId) {
        setFolderByFileId((currentFolders) => {
          const nextFolders = { ...currentFolders }
          if (targetFolderId) {
            nextFolders[sourceFileId] = targetFolderId
          } else {
            delete nextFolders[sourceFileId]
          }
          return nextFolders
        })
        setFiles((currentFiles) => {
          const nextFiles = currentFiles.filter(
            (fileName) => fileName.toLocaleLowerCase() !== sourceFileId,
          )
          const targetIndex = nextFiles.findIndex(
            (fileName) => fileName.toLocaleLowerCase() === targetFileId,
          )
          if (targetIndex === -1) return currentFiles
          nextFiles.splice(
            targetIndex + (position === 'after' ? 1 : 0),
            0,
            sourceFileName,
          )
          return nextFiles
        })
        setSortDirection(null)
        if (targetFolderId) {
          setFolderSortDirections((currentDirections) => {
            const nextDirections = { ...currentDirections }
            delete nextDirections[targetFolderId]
            return nextDirections
          })
        }
      } else {
        const visibleGroupFiles =
          targetFolderId === null
            ? rootFiles
            : (visibleFilesByFolder.get(targetFolderId) ?? [])
        const reorderedVisibleFiles = [...visibleGroupFiles]
        const sourceIndex = reorderedVisibleFiles.findIndex(
          (fileName) => fileName.toLocaleLowerCase() === sourceFileId,
        )
        const targetIndex = reorderedVisibleFiles.findIndex(
          (fileName) => fileName.toLocaleLowerCase() === targetFileId,
        )
        if (sourceIndex !== -1 && targetIndex !== -1) {
          const [movedFile] = reorderedVisibleFiles.splice(sourceIndex, 1)
          const adjustedTargetIndex = reorderedVisibleFiles.findIndex(
            (fileName) => fileName.toLocaleLowerCase() === targetFileId,
          )
          const insertIndex =
            adjustedTargetIndex + (position === 'after' ? 1 : 0)
          reorderedVisibleFiles.splice(insertIndex, 0, movedFile)

          const didReorder = !reorderedVisibleFiles.every(
            (fileName, index) => fileName === visibleGroupFiles[index],
          )
          if (didReorder) {
            const visibleFileIds = new Set(
              visibleGroupFiles.map((fileName) => fileName.toLocaleLowerCase()),
            )
            setFiles((currentFiles) => {
              let visibleIndex = 0
              return currentFiles.map((fileName) =>
                visibleFileIds.has(fileName.toLocaleLowerCase())
                  ? reorderedVisibleFiles[visibleIndex++]
                  : fileName,
              )
            })
            setSortDirection(null)
            if (targetFolderId) {
              setFolderSortDirections((currentDirections) => {
                const nextDirections = { ...currentDirections }
                delete nextDirections[targetFolderId]
                return nextDirections
              })
            }
          }
        }
      }
    }

    clearFileDrag()
  }

  const handleFolderDragOver = (event, folderId) => {
    if (isFolderDrag(event)) {
      if (draggedFolderRef.current === folderId) return
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = 'move'
      const bounds = event.currentTarget.getBoundingClientRect()
      setFolderOrderDropTarget({
        folderId,
        position:
          event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after',
      })
      setFolderDropTargetId(null)
      return
    }

    if (!isHikeDrag(event)) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'move'
    setFolderDropTargetId(folderId)
    setFolderOrderDropTarget(null)
  }

  const handleFolderDrop = (event, folderId) => {
    if (isFolderDrag(event)) {
      event.preventDefault()
      event.stopPropagation()
      const sourceFolderId =
        draggedFolderRef.current || event.dataTransfer.getData(FOLDER_DRAG_TYPE)
      if (sourceFolderId && sourceFolderId !== folderId) {
        setSortDirection(null)
        const bounds = event.currentTarget.getBoundingClientRect()
        const position =
          event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after'
        setFolders((currentFolders) => {
          const nextFolders = [...currentFolders]
          const sourceIndex = nextFolders.findIndex(
            (folder) => folder.id === sourceFolderId,
          )
          const targetIndex = nextFolders.findIndex(
            (folder) => folder.id === folderId,
          )
          if (sourceIndex === -1 || targetIndex === -1) return currentFolders

          const [movedFolder] = nextFolders.splice(sourceIndex, 1)
          const adjustedTargetIndex = nextFolders.findIndex(
            (folder) => folder.id === folderId,
          )
          nextFolders.splice(
            adjustedTargetIndex + (position === 'after' ? 1 : 0),
            0,
            movedFolder,
          )
          return nextFolders
        })
      }
      clearFolderDrag()
      return
    }

    if (!isHikeDrag(event)) return
    event.preventDefault()
    event.stopPropagation()
    const sourceFileName =
      draggedFileRef.current || event.dataTransfer.getData(FILE_DRAG_TYPE)
    if (sourceFileName) {
      const sourceFileId = sourceFileName.toLocaleLowerCase()
      setFolderByFileId((currentFolders) => ({
        ...currentFolders,
        [sourceFileId]: folderId,
      }))
      setFiles((currentFiles) => [
        ...currentFiles.filter(
          (fileName) => fileName.toLocaleLowerCase() !== sourceFileId,
        ),
        sourceFileName,
      ])
      setSortDirection(null)
    }
    clearFileDrag()
  }

  const handleRootDrop = (event) => {
    if (
      event.target.closest(
        '.file-import-file, .file-import-folder, .file-import-folder-controls, .file-import-folder-no-results',
      )
    ) {
      return
    }
    if (!isHikeDrag(event)) return
    event.preventDefault()
    event.stopPropagation()
    const sourceFileName =
      draggedFileRef.current || event.dataTransfer.getData(FILE_DRAG_TYPE)
    if (sourceFileName) {
      const sourceFileId = sourceFileName.toLocaleLowerCase()
      setFolderByFileId((currentFolders) => {
        const nextFolders = { ...currentFolders }
        delete nextFolders[sourceFileId]
        return nextFolders
      })
      setFiles((currentFiles) => [
        ...currentFiles.filter(
          (fileName) => fileName.toLocaleLowerCase() !== sourceFileId,
        ),
        sourceFileName,
      ])
      setSortDirection(null)
    }
    clearFileDrag()
  }

  const normalizedQuery = normalizeSearchText(searchQuery.trim())
  const getFileTrack = (fileName) =>
    tracks.find((track) => track.fileId === fileName.toLocaleLowerCase())
  const getFileDisplayName = (fileId) => {
    const track = getFileTrack(fileId)
    return track ? getTrackDisplayName(track) : fileId
  }
  const matchesGlobalQuery = (fileName) =>
    fuzzyMatchesName(
      normalizeSearchText(getFileDisplayName(fileName)),
      normalizedQuery,
    )
  const folderViews = folders.map((folder) => {
    const fileNames = files.filter(
      (fileName) => folderByFileId[fileName.toLocaleLowerCase()] === folder.id,
    )
    const folderMatchesGlobalQuery =
      !normalizedQuery ||
      fuzzyMatchesName(normalizeSearchText(folder.name), normalizedQuery)
    const matchingFolderFiles = folderMatchesGlobalQuery
      ? fileNames
      : fileNames.filter(matchesGlobalQuery)
    const folderQuery = normalizeSearchText(
      (folderSearchQueries[folder.id] ?? '').trim(),
    )
    const matchingFolderQueryFiles = matchingFolderFiles.filter((fileName) =>
      fuzzyMatchesName(
        normalizeSearchText(getFileDisplayName(fileName)),
        folderQuery,
      ),
    )
    const folderSortDirection = folderSortDirections[folder.id] ?? sortDirection
    const visibleFolderFiles = sortFileNames(
      matchingFolderQueryFiles,
      folderSortDirection,
      getFileDisplayName,
    )

    return {
      folder,
      fileCount: fileNames.length,
      folderMatchesGlobalQuery,
      visibleFiles: visibleFolderFiles,
      isVisible:
        !normalizedQuery ||
        folderMatchesGlobalQuery ||
        matchingFolderFiles.length > 0,
    }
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
  const statisticsByFolderId = useMemo(
    () =>
      new Map(
        folders.map((folder) => {
          const folderTracks = files
            .filter(
              (fileId) =>
                folderByFileId[fileId.toLocaleLowerCase()] === folder.id,
            )
            .map((fileId) =>
              tracks.find((track) => track.fileId === fileId),
            )
            .filter(Boolean)
          return [
            folder.id,
            folderTracks.length > 0
              ? summarizeTrack(
                  combineTracksForElevationProfile(folderTracks, folder.name),
                )
              : null,
          ]
        }),
      ),
    [files, folderByFileId, folders, tracks],
  )
  const rootFiles = sortFileNames(
    files.filter(
      (fileName) =>
        !folderByFileId[fileName.toLocaleLowerCase()] &&
        matchesGlobalQuery(fileName),
    ),
    sortDirection,
    getFileDisplayName,
  )
  const visibleFilesByFolder = new Map(
    folderViews.map(({ folder, visibleFiles }) => [folder.id, visibleFiles]),
  )
  const topLevelGroups = []
  folderViews.forEach((folderView) => {
    const { folder, fileCount } = folderView
    if (!folderView.isVisible) return

    const entries = [
      {
        type: 'folder',
        folder,
        folderFileCount: fileCount,
      },
    ]
    if (!collapsedFolders.has(folder.id)) {
      entries.push({
        type: 'folder-controls',
        folder,
        folderFileCount: fileCount,
      })
      if (fileCount > 0 && folderView.visibleFiles.length === 0) {
        entries.push({ type: 'folder-no-results', folder })
      }
      folderView.visibleFiles.forEach((fileName) =>
        entries.push({
          type: 'file',
          fileName,
          folderId: folder.id,
        }),
      )
    }
    topLevelGroups.push({ name: folder.name, entries })
  })
  rootFiles.forEach((fileName) =>
    topLevelGroups.push({
      name: getFileDisplayName(fileName),
      entries: [
        {
          type: 'file',
          fileName,
          folderId: null,
        },
      ],
    }),
  )
  if (sortDirection) {
    topLevelGroups.sort((first, second) => {
      const comparison = FILE_NAME_COLLATOR.compare(first.name, second.name)
      return sortDirection === 'asc' ? comparison : -comparison
    })
  }
  const listEntries = []
  topLevelGroups.forEach(({ entries }) => listEntries.push(...entries))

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
        style={
          panelWidth === null
            ? undefined
            : { '--file-import-panel-width': `${panelWidth}px` }
        }
        aria-labelledby="file-import-title"
        aria-hidden={!isOpen}
      >
        <PanelResizeHandle
          axis="horizontal"
          label="Redimensionner le panneau des randonnées"
          minSize={280}
          maxSize={640}
          onResize={setPanelWidth}
        />
        <div
          className="file-import-content"
          onDragOver={(event) => {
            if (!isHikeDrag(event)) return
            if (
              event.target.closest(
                '.file-import-file, .file-import-folder, .file-import-folder-controls, .file-import-folder-no-results',
              )
            ) {
              return
            }
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
          }}
          onDrop={handleRootDrop}
        >
          <header className="file-import-header">
            <h2 id="file-import-title">Randonnées</h2>
            {onSync && (
              <button
                type="button"
                className={`file-import-create-folder file-import-sync${syncStatus === 'pending' ? ' is-pending' : ''}`}
                aria-label={syncStatus === 'synced' ? 'Tout est synchronisé' : 'Synchroniser avec le serveur'}
                title={syncStatus === 'synced' ? 'Tout est synchronisé' : syncStatus === 'pending' ? `Synchronisation possible : ${[syncDirections?.canDownload && 'téléchargement', syncDirections?.canUpload && 'envoi'].filter(Boolean).join(' et ')}` : 'Synchroniser avec le serveur'}
                disabled={syncStatus === 'synced'}
                onClick={onSync}
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20 11a8 8 0 0 0-14.5-4.2L4 9m0-5v5h5" />
                  <path d="M4 13a8 8 0 0 0 14.5 4.2L20 15m0 5v-5h-5" />
                </svg>
                {syncStatus === 'pending' && (
                  <span className="sync-arrows" aria-hidden="true">
                    {syncDirections?.canDownload && (
                      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4v15m-6-6 6 6 6-6" /></svg>
                    )}
                    {syncDirections?.canUpload && (
                      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20V5m-6 6 6-6 6 6" /></svg>
                    )}
                  </span>
                )}
              </button>
            )}
          </header>

          {(files.length > 0 || folders.length > 0) && (
            <div className="file-import-controls">
              <label className="file-import-search">
                <span className="sr-only">
                  Rechercher un fichier ou un dossier
                </span>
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
                  placeholder="Rechercher un fichier ou un dossier"
                  onChange={(event) => setSearchQuery(event.target.value)}
                />
              </label>
              {files.length > 0 && (
                <button
                  type="button"
                  className="file-import-create-folder"
                  aria-label="Nouveau dossier"
                  title="Nouveau dossier"
                  onClick={createFolder}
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
                    <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
                    <path d="M12 10v6m-3-3h6" />
                  </svg>
                </button>
              )}
              {(files.length > 0 || folders.length > 0) && (
                <button
                  type="button"
                  disabled={
                    folders.length +
                      files.filter((fileId) => !folderByFileId[fileId]).length <
                    2
                  }
                  className={`file-import-sort${sortDirection ? ' is-active' : ''}`}
                  aria-label={`Trier les dossiers et les randonnées : ${sortLabel}`}
                  aria-pressed={sortDirection !== null}
                  title={`Trier les dossiers et les randonnées : ${sortLabel}`}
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
                  <SortIcon direction={sortDirection} />
                </button>
              )}
            </div>
          )}

          <ul
            className="file-import-file-list"
            aria-label="Fichiers et dossiers chargés"
            aria-live="polite"
          >
            {listEntries.map((entry, index) => {
              // Entries shown inside an open folder share its box.
              const isBoxed = (item) =>
                item?.type === 'folder-controls' ||
                item?.type === 'folder-no-results' ||
                (item?.type === 'file' && Boolean(item.folderId))
              const boxClass = isBoxed(entry)
                ? ` is-boxed${isBoxed(listEntries[index + 1]) ? '' : ' is-box-end'}`
                : ''
              if (entry.type === 'folder') {
                const { folder, folderFileCount } = entry
                const isExpanded = !collapsedFolders.has(folder.id)
                const isStatsExpanded = expandedFolderStats.has(folder.id)
                const statsId = `${listId}-folder-stats-${folder.id}`
                const folderStatistics = statisticsByFolderId.get(folder.id)
                const isOrderDropTarget =
                  folderOrderDropTarget?.folderId === folder.id

                return (
                  <li
                    className={`file-import-folder${isExpanded ? ' is-open' : ''}${folderDropTargetId === folder.id ? ' is-drop-target' : ''}${isOrderDropTarget ? ` is-order-drop-target-${folderOrderDropTarget.position}` : ''}`}
                    key={`folder-${folder.id}`}
                    onDragStart={(event) => {
                      if (
                        !(event.target instanceof Element) ||
                        !event.target.closest('.file-import-folder-drag-handle')
                      ) {
                        event.preventDefault()
                        return
                      }
                      handleFolderDragStart(event, folder.id)
                    }}
                    onDragEnd={clearFolderDrag}
                    onDragOver={(event) =>
                      handleFolderDragOver(event, folder.id)
                    }
                    onDrop={(event) => handleFolderDrop(event, folder.id)}
                    onDragLeave={(event) => {
                      if (!event.currentTarget.contains(event.relatedTarget)) {
                        setFolderDropTargetId(null)
                        setFolderOrderDropTarget(null)
                      }
                    }}
                  >
                    <div className="file-import-folder-header">
                      <span
                        className="file-import-folder-drag-handle"
                        draggable="true"
                        aria-hidden="true"
                      >
                        <svg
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
                      </span>
                      <span className="file-import-folder-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                        </svg>
                      </span>
                      <span className="file-import-folder-name">
                        {folder.name}
                      </span>
                      <button
                        type="button"
                        className="file-import-folder-action file-import-folder-center"
                        disabled={folderFileCount === 0}
                        aria-label={`Centrer la carte sur les randonnées du dossier ${folder.name}`}
                        title={`Centrer la carte sur les randonnées du dossier ${folder.name}`}
                        onClick={() => {
                          const fileIds = files
                            .filter(
                              (fileName) =>
                                folderByFileId[fileName.toLocaleLowerCase()] ===
                                folder.id,
                            )
                            .map((fileName) => fileName.toLocaleLowerCase())
                          onCenterFolder(fileIds, folder.name, folder.id)
                          setIsOpen(false)
                        }}
                      >
                        <svg
                          aria-hidden="true"
                          viewBox="0 0 24 24"
                          width="16"
                          height="16"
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
                        className="file-import-folder-action file-import-info"
                        aria-label={`${isExpanded ? 'Réduire' : 'Développer'} le dossier ${folder.name}`}
                        aria-expanded={isExpanded}
                        aria-controls={statsId}
                        title={`${isExpanded ? 'Réduire' : 'Développer'} le dossier`}
                        onClick={() => {
                          toggleFolder(folder.id)
                          setExpandedFolderStats((current) => {
                            const next = new Set(current)
                            if (isExpanded) next.delete(folder.id)
                            else next.add(folder.id)
                            return next
                          })
                        }}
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
                      id={statsId}
                      className="file-import-folder-details"
                      hidden={!isStatsExpanded || !folderStatistics}
                    >
                      <Statistics
                        statistics={folderStatistics}
                        label={folder.name}
                      />
                    </div>
                  </li>
                )
              }

              if (entry.type === 'folder-controls') {
                const { folder, folderFileCount } = entry
                const folderSortDirection =
                  folderSortDirections[folder.id] ?? null
                const folderSortLabel =
                  folderSortDirection === 'asc'
                    ? 'A → Z'
                    : folderSortDirection === 'desc'
                      ? 'Z → A'
                      : 'Sans tri'

                return (
                  <li
                    className={`file-import-folder-controls${boxClass}`}
                    key={`folder-controls-${folder.id}`}
                    onDragOver={(event) =>
                      handleFolderDragOver(event, folder.id)
                    }
                    onDrop={(event) => handleFolderDrop(event, folder.id)}
                  >
                    <label
                      className={`file-import-folder-search${folderFileCount === 0 ? ' is-disabled' : ''}`}
                    >
                      <span className="sr-only">
                        Rechercher dans {folder.name}
                      </span>
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        width="16"
                        height="16"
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
                        value={folderSearchQueries[folder.id] ?? ''}
                        placeholder="Rechercher dans ce dossier"
                        disabled={folderFileCount === 0}
                        onChange={(event) =>
                          setFolderSearchQueries((currentQueries) => ({
                            ...currentQueries,
                            [folder.id]: event.target.value,
                          }))
                        }
                      />
                    </label>
                    <button
                      type="button"
                      className="file-import-folder-action file-import-folder-control-action file-import-rename"
                      aria-label={`Renommer le dossier ${folder.name}`}
                      title={`Renommer le dossier ${folder.name}`}
                      onClick={() => {
                        setRenameValue(folder.name)
                        setRenameTarget({
                          type: 'folder',
                          id: folder.id,
                          name: folder.name,
                        })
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
                      disabled={folderFileCount < 2}
                      className={`file-import-folder-sort${folderSortDirection ? ' is-active' : ''}`}
                      aria-label={`Trier les randonnées dans ${folder.name} : ${folderSortLabel}`}
                      aria-pressed={folderSortDirection !== null}
                      title={`Trier les randonnées : ${folderSortLabel}`}
                      onClick={() =>
                        setFolderSortDirections((currentDirections) => {
                          const currentDirection =
                            currentDirections[folder.id] ?? null
                          const nextDirection =
                            currentDirection === null
                              ? 'asc'
                              : currentDirection === 'asc'
                                ? 'desc'
                                : null
                          const nextDirections = { ...currentDirections }
                          if (nextDirection) {
                            nextDirections[folder.id] = nextDirection
                          } else {
                            delete nextDirections[folder.id]
                          }
                          return nextDirections
                        })
                      }
                    >
                      <SortIcon direction={folderSortDirection} />
                    </button>
                      {onCreateMagicLink && (
                        <button
                          type="button"
                          className="file-import-folder-action file-import-folder-control-action"
                          aria-label={`Créer un lien magique pour le dossier ${folder.name}`}
                          title={`Créer un lien magique pour le dossier ${folder.name}`}
                          onClick={() =>
                            onCreateMagicLink({
                              hikeIds: files
                                .filter(
                                  (fileName) =>
                                    folderByFileId[
                                      fileName.toLocaleLowerCase()
                                    ] === folder.id,
                                )
                                .map((fileName) => fileName.toLocaleLowerCase()),
                              defaultName: folder.name,
                              folderId: folder.id,
                            })
                          }
                        >
                          <svg
                            aria-hidden="true"
                            viewBox="0 0 24 24"
                            width="16"
                            height="16"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1" />
                            <path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" />
                          </svg>
                        </button>
                      )}
                    <button
                      type="button"
                      className="file-import-folder-action file-import-folder-control-action file-import-folder-delete"
                      aria-label={`Supprimer le dossier ${folder.name}`}
                      title={`Supprimer le dossier ${folder.name}`}
                      onClick={() => requestFolderDeletion(folder.id)}
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        width="16"
                        height="16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M4 7h16M10 11v6m4-6v6M5 7l1 14h12l1-14M9 7V4h6v3" />
                      </svg>
                    </button>
                  </li>
                )
              }

              if (entry.type === 'folder-no-results') {
                return (
                  <li
                    className={`file-import-folder-no-results${boxClass}`}
                    key={`folder-no-results-${entry.folder.id}`}
                    onDragOver={(event) =>
                      handleFolderDragOver(event, entry.folder.id)
                    }
                    onDrop={(event) => handleFolderDrop(event, entry.folder.id)}
                  >
                    Aucune randonnée ne correspond à la recherche
                  </li>
                )
              }

              const { fileName, folderId } = entry
              const key = fileName.toLocaleLowerCase()
              const detailsId = `${listId}-details-${index}`
              const isExpanded = expandedFiles.has(key)
              const track = getFileTrack(fileName)
              const statistics = track
                ? statisticsByFileId.get(track.fileId)
                : null
              const displayName = track ? getTrackDisplayName(track) : fileName
              const isDropTarget =
                dropTarget?.fileName.toLocaleLowerCase() === key

              return (
                <li
                  className={`file-import-file${folderId ? ' is-folder-child' : ''}${boxClass}${isDropTarget ? ` is-drop-target-${dropTarget.position}` : ''}${draggedFileRef.current?.toLocaleLowerCase() === key ? ' is-dragging' : ''}`}
                  key={`${folderId ?? 'root'}-${key}`}
                  onDragOver={(event) => handleFileDragOver(event, fileName)}
                  onDrop={(event) => handleFileDrop(event, fileName, folderId)}
                  onDragEnd={clearFileDrag}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) {
                      setDropTarget(null)
                    }
                  }}
                >
                  <div
                    className="file-import-file-row"
                    draggable
                    onDragStart={(event) =>
                      handleFileDragStart(event, fileName)
                    }
                  >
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
                    <span
                      className="file-import-file-name"
                      title={track?.fileName}
                    >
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
                      aria-label={`${isExpanded ? 'Masquer' : 'Afficher'} les informations pour ${displayName}`}
                      aria-expanded={isExpanded}
                      aria-controls={detailsId}
                      title={`${isExpanded ? 'Masquer' : 'Afficher'} les statistiques`}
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
                  {isExpanded && track && (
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
                        className="file-import-detail-action file-import-rename"
                        aria-label={`Renommer ${displayName}`}
                        title={`Renommer ${displayName}`}
                        onClick={() => {
                          setRenameValue(displayName)
                          setRenameTarget({
                            type: 'file',
                            id: key,
                            name: displayName,
                          })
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
                    {onCreateMagicLink && (
                      <button
                        type="button"
                        className="file-import-detail-action file-import-magic-link"
                        aria-label={`Créer un lien magique pour ${displayName}`}
                        title={`Créer un lien magique pour ${displayName}`}
                        onClick={() =>
                          onCreateMagicLink({
                            hikeIds: [key],
                            defaultName: displayName,
                          })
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
                          <path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1" />
                          <path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" />
                        </svg>
                      </button>
                    )}
                      {onExportFile && (
                        <button
                          type="button"
                          className="file-import-detail-action"
                          aria-label={`Exporter ${displayName} en GeoJSON`}
                          title={`Exporter ${displayName} en GeoJSON`}
                          onClick={() => onExportFile(key)}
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
                            <path d="M12 3v12m0 0 4-4m-4 4-4-4" />
                            <path d="M5 15v5h14v-5" />
                          </svg>
                        </button>
                      )}
                      <button
                        type="button"
                        className="file-import-detail-action file-import-delete"
                        aria-label={`Supprimer ${displayName}`}
                        title={`Supprimer ${displayName}`}
                        onClick={() => requestFileDeletion(key, displayName)}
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
                  )}
                  <div
                    id={detailsId}
                    className="file-import-file-details"
                    hidden={!isExpanded || !statistics}
                  >
                    <Statistics
                      statistics={statistics}
                      label={displayName}
                    />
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
              accept=".geojson,.json,.gpx,application/geo+json,application/gpx+xml,application/xml,text/xml,application/octet-stream"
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
                {isDragging
                  ? 'Déposez le fichier ici'
                  : 'Glissez-déposez un fichier'}
              </span>
              <span className="file-drop-browse">
                ou cliquez pour parcourir
              </span>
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

      <dialog
        ref={folderDeleteDialogRef}
        className="file-import-modal"
        aria-labelledby="file-import-folder-delete-title"
        aria-describedby="file-import-folder-delete-description"
        onCancel={(event) => {
          event.preventDefault()
          setFolderDeletion(null)
        }}
        onClose={() => setFolderDeletion(null)}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            setFolderDeletion(null)
          }
        }}
      >
        {folderDeletion && (
          <>
            <div className="file-import-modal-header">
              <h2 id="file-import-folder-delete-title">
                Supprimer le dossier ?
              </h2>
            </div>
            {folderDeletion.files.length > 0 ? (
              <>
                <p id="file-import-folder-delete-description">
                  Le dossier « {folderDeletion.folderName} » et les randonnées
                  ci-dessous seront supprimés définitivement de la liste et de
                  la carte.
                </p>
                {deletionNote}
                <ul className="file-import-folder-delete-list">
                  {folderDeletion.files.map(({ fileId, displayName }) => (
                    <li key={fileId}>{displayName}</li>
                  ))}
                </ul>
              </>
            ) : (
              <>
              <p id="file-import-folder-delete-description">
                Le dossier « {folderDeletion.folderName} » ne contient aucune
                randonnée. Sa suppression est définitive.
              </p>
              {deletionNote}
              </>
            )}
            <div className="file-import-modal-actions">
              <button
                type="button"
                className="file-import-modal-cancel"
                autoFocus
                onClick={() => setFolderDeletion(null)}
              >
                Annuler
              </button>
              <button
                type="button"
                className="file-import-modal-confirm"
                onClick={confirmFolderDeletion}
              >
                Supprimer le dossier
              </button>
            </div>
          </>
        )}
      </dialog>
      <dialog
        ref={fileDeleteDialogRef}
        className="file-import-modal"
        aria-labelledby={`${listId}-file-delete-title`}
        aria-describedby={`${listId}-file-delete-description`}
        onCancel={(event) => {
          event.preventDefault()
          setFileDeletion(null)
        }}
        onClose={() => setFileDeletion(null)}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            setFileDeletion(null)
          }
        }}
      >
        {fileDeletion && (
          <>
            <div className="file-import-modal-header">
              <h2 id={`${listId}-file-delete-title`}>
                Supprimer la randonnée ?
              </h2>
            </div>
            <p id={`${listId}-file-delete-description`}>
              La randonnée « {fileDeletion.displayName} » sera supprimée
              définitivement de la liste et de la carte.
            </p>
            {deletionNote}
            <div className="file-import-modal-actions">
              <button
                type="button"
                className="file-import-modal-cancel"
                autoFocus
                onClick={() => setFileDeletion(null)}
              >
                Annuler
              </button>
              <button
                type="button"
                className="file-import-modal-confirm"
                onClick={confirmFileDeletion}
              >
                Supprimer la randonnée
              </button>
            </div>
          </>
        )}
      </dialog>
      <dialog
        ref={renameDialogRef}
        className="file-import-modal"
        aria-labelledby={`${listId}-rename-title`}
        onCancel={(event) => {
          event.preventDefault()
          setRenameTarget(null)
        }}
        onClose={() => setRenameTarget(null)}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            setRenameTarget(null)
          }
        }}
      >
        {renameTarget && (
          <>
            <div className="file-import-modal-header">
              <h2 id={`${listId}-rename-title`}>
                {renameTarget.type === 'file'
                  ? 'Renommer la randonnée'
                  : 'Renommer le dossier'}
              </h2>
            </div>
            <form className="file-import-modal-form" onSubmit={commitRename}>
              <input
                className="file-import-rename-input"
                type="text"
                value={renameValue}
                aria-label={
                  renameTarget.type === 'file'
                    ? 'Nouveau nom de la randonnée'
                    : 'Nouveau nom du dossier'
                }
                autoFocus
                onChange={(event) => setRenameValue(event.target.value)}
              />
              <div className="file-import-modal-actions">
                <button
                  type="button"
                  className="file-import-modal-cancel"
                  onClick={() => setRenameTarget(null)}
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="file-import-modal-submit"
                  disabled={!renameValue.trim()}
                >
                  Enregistrer
                </button>
              </div>
            </form>
          </>
        )}
      </dialog>
    </>
  )
}
