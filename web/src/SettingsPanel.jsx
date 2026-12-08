import { useEffect, useState } from 'react'
import { checkServer, normalizeServerUrl } from './serverApi.js'
import PanelResizeHandle from './PanelResizeHandle.jsx'

export default function SettingsPanel({ isOpen, serverUrl, isReachable, onServerChange, onClose }) {
  const [value, setValue] = useState(serverUrl)
  const [isChecking, setIsChecking] = useState(false)
  const [message, setMessage] = useState(null)
  const [panelWidth, setPanelWidth] = useState(null)

  useEffect(() => {
    if (isOpen) {
      setValue(serverUrl)
      setMessage(null)
    }
  }, [isOpen, serverUrl])

  if (!isOpen) return null

  const test = async (event) => {
    event.preventDefault()
    if (isChecking) return
    setIsChecking(true)
    setMessage(null)
    try {
      const url = await checkServer(value)
      onServerChange(url, true)
      setValue(url)
      setMessage({ ok: true, text: 'Serveur joignable. La connexion est possible.' })
    } catch (reason) {
      try {
        onServerChange(normalizeServerUrl(value), false)
      } catch {
        onServerChange('', false)
      }
      setMessage({ ok: false, text: reason.message })
    } finally {
      setIsChecking(false)
    }
  }

  const status = isChecking ? 'checking' : isReachable ? 'ok' : 'unknown'

  return (
    <>
      <aside
        className="offline-maps-panel settings-panel"
        aria-label="Paramètres"
        style={panelWidth === null ? undefined : { '--offline-maps-panel-width': `${panelWidth}px` }}
      >
        <PanelResizeHandle
          axis="horizontal"
          label="Redimensionner le panneau des paramètres"
          minSize={280}
          maxSize={640}
          onResize={setPanelWidth}
        />
        <div className="offline-maps-content">
          <div className="offline-maps-heading">
            <h2>Paramètres</h2>
            <button type="button" className="account-login-close" onClick={onClose} aria-label="Fermer">
              <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </button>
          </div>
          <form className="account-login-form settings-server-form" onSubmit={test}>
            <label>
              Adresse du serveur
              <input
                type="url"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="https://trace.exemple.fr"
                value={value}
                disabled={isChecking}
                onChange={(event) => {
                  setValue(event.target.value)
                  setMessage(null)
                }}
              />
            </label>
            <button type="submit" className="file-import-modal-submit" disabled={isChecking || !value.trim()}>
              {isChecking ? 'Vérification…' : 'Tester la connexion'}
            </button>
          </form>
          {status !== 'unknown' && <p className={`settings-status is-${status}`} role="status">
            {status === 'checking' && 'Vérification…'}
            {status === 'ok' && 'Serveur joignable'}
          </p>}
          {message && !message.ok && <p className="offline-maps-error" role="alert">{message.text}</p>}
        </div>
      </aside>
      {isChecking && (
        <div className="drawing-route-loading" role="dialog" aria-modal="true" aria-label="Vérification du serveur">
          <div className="drawing-route-loading-card">
            <span className="drawing-route-spinner" aria-hidden="true" />
            <strong>Vérification du serveur…</strong>
          </div>
        </div>
      )}
    </>
  )
}
