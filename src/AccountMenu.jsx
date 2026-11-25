import { useEffect, useRef, useState } from 'react'

export default function AccountMenu() {
  const menuRef = useRef(null)
  const dialogRef = useRef(null)
  const [isOpen, setIsOpen] = useState(false)
  const [isLoginOpen, setIsLoginOpen] = useState(false)
  const [isCheckingSession, setIsCheckingSession] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [user, setUser] = useState(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    fetch('/api/auth/session', { credentials: 'same-origin' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Impossible de vérifier la session.')
        return response.json()
      })
      .then(({ user: currentUser }) => {
        if (active) setUser(currentUser)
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
  }, [])

  useEffect(() => {
    if (!isOpen) return undefined

    const closeOnOutsideClick = (event) => {
      if (!menuRef.current?.contains(event.target)) setIsOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    return () =>
      document.removeEventListener('pointerdown', closeOnOutsideClick)
  }, [isOpen])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (isLoginOpen && !dialog.open) dialog.showModal()
    if (!isLoginOpen && dialog.open) dialog.close()
  }, [isLoginOpen])

  const closeLogin = () => {
    setIsLoginOpen(false)
    setPassword('')
    setError('')
  }

  const handleLogin = async (event) => {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)

    try {
      const response = await fetch('/api/auth/login', {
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
      setEmail('')
      setPassword('')
      setIsLoginOpen(false)
    } catch (loginError) {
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
      const response = await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
      })
      if (!response.ok) throw new Error('Déconnexion impossible.')
      setUser(null)
      setIsOpen(false)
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
        if (event.key === 'Escape' && !isLoginOpen) setIsOpen(false)
      }}
    >
      <button
        type="button"
        className="account-menu-trigger"
        aria-label="Ouvrir le menu du compte"
        aria-expanded={isOpen}
        aria-controls="account-menu-panel"
        onClick={() => setIsOpen((open) => !open)}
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
        >
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      </button>
      <div
        id="account-menu-panel"
        className="account-menu-panel"
        role="group"
        aria-label="Compte"
        aria-hidden={!isOpen}
        hidden={!isOpen}
      >
        {isCheckingSession ? (
          <p className="account-menu-status">Vérification de la session…</p>
        ) : user ? (
          <>
            <p className="account-menu-status">{user.email}</p>
            <button
              type="button"
              className="account-menu-action"
              onClick={handleLogout}
            >
              Se déconnecter
            </button>
          </>
        ) : (
          <button
            type="button"
            className="account-menu-action account-menu-sign-in"
            onClick={() => {
              setIsOpen(false)
              setError('')
              setIsLoginOpen(true)
            }}
          >
            Se connecter
          </button>
        )}
        {error && !isLoginOpen && (
          <p className="account-menu-error" role="alert">
            {error}
          </p>
        )}
      </div>

      <dialog
        ref={dialogRef}
        className="account-login-modal"
        aria-labelledby="account-login-title"
        aria-describedby="account-login-description"
        onCancel={(event) => {
          event.preventDefault()
          closeLogin()
        }}
        onClose={() => {
          setIsLoginOpen(false)
          setPassword('')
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
            <input
              type="password"
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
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
