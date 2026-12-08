import { useEffect, useRef, useState } from 'react'
import { isNativeApp } from './apiBase.js'
import { getStoredServerUrl } from './serverApi.js'
import PanelResizeHandle from './PanelResizeHandle.jsx'

// The /share/<token> path lets the Android app claim the link on any server.
export const getMagicLinkUrl = (token) =>
  `${isNativeApp ? getStoredServerUrl() : window.location.origin}/share/${token}`

const icon = (path) => (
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
    {path}
  </svg>
)

export default function MagicLinkPanel({
  isOpen,
  links,
  tracks,
  onClose,
  onDelete,
  onCenterHike,
  onReorderHikes,
  onOpenLink,
  focus,
}) {
  const [copiedId, setCopiedId] = useState(null)
  const [expandedIds, setExpandedIds] = useState(() => new Set())
  const [dropTarget, setDropTarget] = useState(null)
  const [panelWidth, setPanelWidth] = useState(null)
  const [highlightedId, setHighlightedId] = useState(null)
  const listRef = useRef(null)
  const panelRef = useRef(null)

  useEffect(() => {
    if (!focus) return undefined
    setExpandedIds((current) => new Set(current).add(focus.id))
    setHighlightedId(focus.id)
    // scrollIntoView would also scroll the translated-off-screen map container.
    const scrollTimer = setTimeout(() => {
      const item = listRef.current?.querySelector(`[data-link-id="${focus.id}"]`)
      let scroller = item?.parentElement
      while (scroller && scroller.scrollHeight <= scroller.clientHeight) {
        scroller = scroller.parentElement
        if (scroller === panelRef.current?.parentElement) return
      }
      if (!item || !scroller) return
      const offset = item.getBoundingClientRect().top - scroller.getBoundingClientRect().top
      scroller.scrollTop += offset - 8
    }, 250)
    const clearTimer = setTimeout(() => setHighlightedId(null), 2500)
    return () => {
      clearTimeout(scrollTimer)
      clearTimeout(clearTimer)
    }
  }, [focus])
  const draggedRef = useRef(null)

  const reorder = (event, link, targetId) => {
    event.preventDefault()
    event.stopPropagation()
    const source = draggedRef.current
    if (!source || source.linkId !== link.id || source.hikeId === targetId) {
      setDropTarget(null)
      return
    }

    const position =
      event.clientY < event.currentTarget.getBoundingClientRect().top +
        event.currentTarget.getBoundingClientRect().height / 2
        ? 'before'
        : 'after'
    const nextIds = link.hikeIds.filter((id) => id !== source.hikeId)
    const targetIndex = nextIds.indexOf(targetId)
    nextIds.splice(targetIndex + (position === 'after' ? 1 : 0), 0, source.hikeId)
    onReorderHikes(link.id, nextIds)
    draggedRef.current = null
    setDropTarget(null)
  }

  const toggle = (id) =>
    setExpandedIds((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })

  const copy = async (link) => {
    try {
      await navigator.clipboard.writeText(getMagicLinkUrl(link.token))
      setCopiedId(link.id)
      setTimeout(() => setCopiedId((id) => (id === link.id ? null : id)), 1500)
    } catch (error) {
      console.error(error)
    }
  }

  return (
    <aside
      ref={panelRef}
      className={`magic-link-panel${isOpen ? ' is-open' : ''}`}
      aria-labelledby="magic-link-title"
      aria-hidden={!isOpen}
      style={panelWidth === null ? undefined : { '--magic-link-panel-width': `${panelWidth}px` }}
    >
      <PanelResizeHandle
        axis="horizontal"
        label="Redimensionner le panneau des liens magiques"
        minSize={280}
        maxSize={640}
        onResize={setPanelWidth}
      />
      <header className="magic-link-panel-header">
        <h2 id="magic-link-title">Liens magiques</h2>
        <button
          type="button"
          className="magic-link-panel-close"
          aria-label="Fermer le panneau des liens magiques"
          onClick={onClose}
        >
          {icon(<path d="m6 6 12 12M18 6 6 18" />)}
        </button>
      </header>
      {links.length === 0 ? (
        <p className="magic-link-empty">Aucun lien magique pour le moment.</p>
      ) : (
        <ul className="magic-link-list" ref={listRef}>
          {links.map((link) => (
            <li
              key={link.id}
              data-link-id={link.id}
              className={`magic-link-item${highlightedId === link.id ? ' is-highlighted' : ''}`}
            >
              <div className="magic-link-row">
              <button
                type="button"
                className="magic-link-action"
                aria-expanded={expandedIds.has(link.id)}
                aria-label={`${expandedIds.has(link.id) ? 'Replier' : 'Déplier'} le lien ${link.name}`}
                title={expandedIds.has(link.id) ? 'Replier' : 'Déplier'}
                onClick={() => toggle(link.id)}
              >
                {icon(<path d={expandedIds.has(link.id) ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} />)}
              </button>
              <div className="magic-link-item-text">
                <span className="magic-link-item-name" title={link.name}>
                  {link.name}
                </span>
                <span className="magic-link-item-meta">
                  {link.hikeIds.length} randonnée
                  {link.hikeIds.length > 1 ? 's' : ''}
                  {copiedId === link.id ? ' · lien copié' : ''}
                </span>
              </div>
              <button
                type="button"
                className="magic-link-action"
                aria-label={`Copier le lien ${link.name}`}
                title="Copier le lien"
                onClick={() => copy(link)}
              >
                {icon(
                  <>
                    <rect x="9" y="9" width="11" height="11" rx="2" />
                    <path d="M5 15V6a2 2 0 0 1 2-2h8" />
                  </>,
                )}
              </button>
              {isNativeApp ? (
                <button
                  type="button"
                  className="magic-link-action"
                  aria-label={`Ouvrir le lien ${link.name}`}
                  title="Ouvrir dans l’application"
                  onClick={() => onOpenLink?.(link)}
                >
                  {icon(<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />)}
                </button>
              ) : (
                <a
                  className="magic-link-action"
                  href={getMagicLinkUrl(link.token)}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Ouvrir le lien ${link.name}`}
                  title="Ouvrir dans un nouvel onglet"
                >
                  {icon(<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />)}
                </a>
              )}
              <button
                type="button"
                className="magic-link-action is-danger"
                aria-label={`Supprimer le lien ${link.name}`}
                title="Supprimer le lien"
                onClick={() => onDelete(link.id)}
              >
                {icon(<path d="M4 7h16M10 11v6m4-6v6M5 7l1 14h12l1-14M9 7V4h6v3" />)}
              </button>
              </div>
              {expandedIds.has(link.id) && (
                <ul className="magic-link-hikes">
                  {link.hikeIds.length === 0 && (
                    <li className="magic-link-hike-empty">Aucune randonnée</li>
                  )}
                  {link.hikeIds.map((hikeId) => {
                    const track = tracks.find((item) => item.fileId === hikeId)
                    const name = track?.displayName ||
                      track?.fileName?.replace(/\.(geojson|json|gpx)$/i, '') ||
                      hikeId
                    return (
                      <li
                        key={hikeId}
                        className={`magic-link-hike${dropTarget?.linkId === link.id && dropTarget?.hikeId === hikeId ? ` is-drop-target-${dropTarget.position}` : ''}`}
                        onDragOver={(event) => {
                          event.preventDefault()
                          event.stopPropagation()
                          const bounds = event.currentTarget.getBoundingClientRect()
                          setDropTarget({
                            linkId: link.id,
                            hikeId,
                            position:
                              event.clientY < bounds.top + bounds.height / 2
                                ? 'before'
                                : 'after',
                          })
                        }}
                        onDrop={(event) => reorder(event, link, hikeId)}
                      >
                        <span
                          className="magic-link-hike-drag-handle"
                          draggable={!link.folderId}
                          style={link.folderId ? { display: 'none' } : undefined}
                          aria-label={`Déplacer ${name}`}
                          onDragStart={(event) => {
                            draggedRef.current = { linkId: link.id, hikeId }
                            event.dataTransfer.effectAllowed = 'move'
                            event.dataTransfer.setData('text/plain', hikeId)
                          }}
                          onDragEnd={() => {
                            draggedRef.current = null
                            setDropTarget(null)
                          }}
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
                        <span
                          className="shared-hike-dot"
                          style={{ '--track-color': track?.color }}
                          aria-hidden="true"
                        />
                        <span className="magic-link-hike-name" title={name}>
                          {name}
                        </span>
                        <button
                          type="button"
                          className="magic-link-action"
                          aria-label={`Centrer la carte sur ${name}`}
                          title={`Centrer la carte sur ${name}`}
                          onClick={() => onCenterHike(hikeId)}
                        >
                          {icon(
                            <>
                              <circle cx="12" cy="12" r="8" />
                              <circle cx="12" cy="12" r="2" />
                              <path d="M12 2v3m0 14v3M2 12h3m14 0h3" />
                            </>,
                          )}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </aside>
  )
}
