import { useState } from 'react'

export const getMagicLinkUrl = (token) =>
  `${window.location.origin}/?share=${token}`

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
}) {
  const [copiedId, setCopiedId] = useState(null)
  const [expandedIds, setExpandedIds] = useState(() => new Set())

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
      className={`magic-link-panel${isOpen ? ' is-open' : ''}`}
      aria-labelledby="magic-link-title"
      aria-hidden={!isOpen}
    >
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
        <ul className="magic-link-list">
          {links.map((link) => (
            <li key={link.id} className="magic-link-item">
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
                      <li key={hikeId} className="magic-link-hike">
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
