import { useEffect, useRef, useState } from 'react'
import { apiUrl, isNativeApp } from './apiBase.js'
import { getStoredToken, serverRequest, storeToken } from './serverApi.js'

export default function AccountMenu({
  theme,
  onToggleTheme,
  onSessionChange,
  onOpenMagicLinks,
  server,
  onAccountChange,
  onOpenSettings,
  isOpen,
  onOpenChange,
}) {
  const menuRef = useRef(null)
  const dialogRef = useRef(null)
  const [isLoginOpen, setIsLoginOpen] = useState(false)
  const [isCheckingSession, setIsCheckingSession] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [user, setUser] = useState(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [isPasswordVisible, setIsPasswordVisible] = useState(false)
  const [error, setError] = useState('')
  const [isShaking, setIsShaking] = useState(false)
  const [notice, setNotice] = useState(null)

  useEffect(() => {
    if (isNativeApp) return undefined
    let active = true
    fetch(apiUrl('/api/auth/session'), { credentials: 'same-origin' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Impossible de vérifier la session.')
        return response.json()
      })
      .then(({ user: currentUser }) => {
        if (!active) return
        setUser(currentUser)
        if (currentUser) {
          onSessionChange(currentUser)
          setNotice({ id: Date.now(), text: `Connecté : ${currentUser.email}` })
        }
      })
      .catch(() => {
        if (active) setError('Service de connexion indisponible.')
      })
      .finally(() => {
        if (active) setIsCheckingSession(false)
      })

    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Native: restore the saved account once the server answers.
  const nativeUrl = isNativeApp && server?.isReachable ? server.url : ''
  useEffect(() => {
    if (!isNativeApp) return undefined
    const token = getStoredToken()
    if (!nativeUrl || !token) {
      setIsCheckingSession(false)
      return undefined
    }
    let active = true
    serverRequest(nativeUrl, 'GET', '/api/auth/session', { token })
      .then(({ status, data }) => {
        if (!active) return
        if (status === 200 && data?.user) setUser(data.user)
        else if (status === 200 || status === 401) storeToken(null)
      })
      .catch(() => {})
      .finally(() => {
        if (active) setIsCheckingSession(false)
      })
    return () => {
      active = false
    }
  }, [nativeUrl])

  useEffect(() => {
    onAccountChange?.(user)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user])

  useEffect(() => {
    if (!notice) return undefined

    const timer = setTimeout(() => setNotice(null), 4000)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (!isOpen) return undefined

    const closeOnOutsideClick = (event) => {
      if (!menuRef.current?.contains(event.target)) onOpenChange(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    return () =>
      document.removeEventListener('pointerdown', closeOnOutsideClick)
  }, [isOpen, onOpenChange])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (isLoginOpen && !dialog.open) dialog.showModal()
    if (!isLoginOpen && dialog.open) dialog.close()
  }, [isLoginOpen])

  const closeLogin = () => {
    setIsLoginOpen(false)
    setPassword('')
    setIsPasswordVisible(false)
    setError('')
  }

  const handleLogin = async (event) => {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)

    try {
      if (isNativeApp) {
        const { status, data } = await serverRequest(server.url, 'POST', '/api/auth/login', {
          body: { email, password },
        })
        if (status !== 200 || !data?.token) {
          throw new Error(data?.error || 'Connexion impossible.')
        }
        storeToken(data.token)
        setUser(data.user)
        setNotice({ id: Date.now(), text: `Connecté : ${data.user.email}` })
        setEmail('')
        setPassword('')
        setIsPasswordVisible(false)
        setIsLoginOpen(false)
        return
      }
      const response = await fetch(apiUrl('/api/auth/login'), {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      const result = await response.json()
      if (!response.ok) {
        throw new Error(result.error || 'Connexion impossible.')
      }

      setUser(result.user)
      onSessionChange(result.user)
      setNotice({ id: Date.now(), text: `Connecté : ${result.user.email}` })
      setEmail('')
      setPassword('')
      setIsPasswordVisible(false)
      setIsLoginOpen(false)
    } catch (loginError) {
      setIsShaking(true)
      setError(
        loginError instanceof Error
          ? loginError.message
          : 'Connexion impossible.',
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleLogout = async () => {
    setError('')
    try {
      if (isNativeApp) {
        const token = getStoredToken()
        storeToken(null)
        setUser(null)
        setNotice({ id: Date.now(), text: 'Déconnecté' })
        onOpenChange(false)
        // Best effort: the local session is already gone if the server is down.
        if (token && server?.url) {
          await serverRequest(server.url, 'POST', '/api/auth/logout', { token }).catch(() => {})
        }
        return
      }
      const response = await fetch(apiUrl('/api/auth/logout'), {
        method: 'POST',
        credentials: 'same-origin',
      })
      if (!response.ok) throw new Error('Déconnexion impossible.')
      setUser(null)
      onSessionChange(null)
      setNotice({ id: Date.now(), text: 'Déconnecté' })
      onOpenChange(false)
    } catch (logoutError) {
      setError(
        logoutError instanceof Error
          ? logoutError.message
          : 'Déconnexion impossible.',
      )
    }
  }

  return (
    <div
      className={`account-menu${isOpen ? ' is-open' : ''}`}
      ref={menuRef}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !isLoginOpen) onOpenChange(false)
      }}
    >
      <button
        type="button"
        className={`account-menu-trigger${user ? ' is-signed-in' : ''}`}
        aria-label="Ouvrir le menu du compte"
        aria-expanded={isOpen}
        aria-controls="account-menu-panel"
        onClick={() => onOpenChange(!isOpen)}
      >
        <svg
          className="account-menu-trigger-icon"
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="22"
          height="22"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        >
          <line x1="4" y1="6" x2="20" y2="6" />
          <line x1="4" y1="12" x2="20" y2="12" />
          <line x1="4" y1="18" x2="20" y2="18" />
        </svg>
      </button>
      {notice && (
        <div
          key={notice.id}
          className={`account-notice${user ? '' : ' is-signed-out'}`}
          role="status"
        >
          {notice.text}
        </div>
      )}
      <div
        id="account-menu-panel"
        className="account-menu-panel"
        role="group"
        aria-label="Compte"
        aria-hidden={!isOpen}
        inert={isOpen ? undefined : ''}
      >
        {isCheckingSession ? (
          <p className="account-menu-status">Vérification de la session…</p>
        ) : null}
        <div className="account-menu-actions">
          {!isCheckingSession &&
            (user ? (
              <button
                type="button"
                className="account-menu-icon-button account-menu-sign-out"
                aria-label="Se déconnecter"
                title={isNativeApp ? 'Se déconnecter' : `Se déconnecter (${user.email})`}
                onClick={handleLogout}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M14 7l5 5-5 5M19 12H9" />
                  <path d="M13 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6" />
                </svg>
              </button>
            ) : (
              <button
                type="button"
                className="account-menu-icon-button account-menu-sign-in"
                aria-label="Se connecter"
                title={
                  isNativeApp && !server?.isReachable
                    ? 'Configurez et testez un serveur dans les paramètres pour vous connecter'
                    : 'Se connecter'
                }
                disabled={isNativeApp && !server?.isReachable}
                onClick={() => {
                  onOpenChange(false)
                  setError('')
                  setIsLoginOpen(true)
                }}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M10 17l5-5-5-5M15 12H3" />
                  <path d="M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7" />
                </svg>
              </button>
            ))}
          {user && (
            <button
              type="button"
              className="account-menu-icon-button account-menu-magic-links"
              aria-label="Liens magiques"
              title="Liens magiques"
              onClick={() => {
                onOpenChange(false)
                onOpenMagicLinks?.()
              }}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="20"
                height="20"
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
          {isNativeApp && (
            <button
              type="button"
              className="account-menu-icon-button account-menu-settings"
              aria-label="Paramètres"
              title="Paramètres"
              onClick={() => {
                onOpenChange(false)
                onOpenSettings?.()
              }}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="20"
                height="20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5h0a1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
              </svg>
            </button>
          )}
          <button
            type="button"
            className="account-menu-icon-button account-menu-theme-toggle"
            aria-label={
              theme === 'dark' ? 'Passer au thème clair' : 'Passer au thème sombre'
            }
            aria-pressed={theme === 'dark'}
            title={
              theme === 'dark' ? 'Passer au thème clair' : 'Passer au thème sombre'
            }
            onClick={onToggleTheme}
          >
            {theme === 'dark' ? (
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="20"
                height="20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" />
              </svg>
            ) : (
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="20"
                height="20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.6 8.6 0 1 0 11 11Z" />
              </svg>
            )}
          </button>
        </div>
        {error && !isLoginOpen && (
          <p className="account-menu-error" role="alert">
            {error}
          </p>
        )}
      </div>

      <dialog
        ref={dialogRef}
        className={`account-login-modal${isShaking ? ' is-shaking' : ''}`}
        onAnimationEnd={() => setIsShaking(false)}
        aria-labelledby="account-login-title"
        aria-describedby="account-login-description"
        onCancel={(event) => {
          event.preventDefault()
          closeLogin()
        }}
        onClose={() => {
          setIsLoginOpen(false)
          setPassword('')
          setIsPasswordVisible(false)
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) closeLogin()
        }}
      >
        <div className="account-login-header">
          <div>
            <h2 id="account-login-title">Se connecter</h2>
            <p id="account-login-description">
              Connectez-vous à votre compte.
            </p>
          </div>
          <button
            type="button"
            className="account-login-close"
            aria-label="Fermer la fenêtre de connexion"
            onClick={closeLogin}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              width="20"
              height="20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <form className="account-login-form" onSubmit={handleLogin}>
          <label>
            Adresse e-mail
            <input
              type="email"
              name="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              autoFocus
            />
          </label>
          <label>
            Mot de passe
            <span className="account-password-field">
              <input
                type={isPasswordVisible ? 'text' : 'password'}
                name="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
              <button
                type="button"
                className="account-password-toggle"
                aria-label={
                  isPasswordVisible
                    ? 'Masquer le mot de passe'
                    : 'Afficher le mot de passe'
                }
                aria-pressed={isPasswordVisible}
                onClick={() =>
                  setIsPasswordVisible((isVisible) => !isVisible)
                }
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
                  <circle cx="12" cy="12" r="2.5" />
                  {isPasswordVisible && <path d="m4 4 16 16" />}
                </svg>
              </button>
            </span>
          </label>
          {error && (
            <p className="account-login-error" role="alert">
              {error}
            </p>
          )}
          <button
            type="submit"
            className="account-login-submit"
            disabled={isSubmitting}
          >
            {isSubmitting ? 'Connexion…' : 'Se connecter'}
          </button>
        </form>
      </dialog>
    </div>
  )
}
