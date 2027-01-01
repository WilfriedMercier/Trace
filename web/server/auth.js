import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import argon2 from 'argon2'
import {
  LIBRARY_SCHEMA,
  createLibraryHandler,
  createSharedHandler,
} from './library.js'
import {
  assertMagicLinkKey,
  decryptMagicLinkToken,
  encryptMagicLinkToken,
  hashMagicLinkToken,
  loadMagicLinkKey,
} from './magicLinkCrypto.js'

const SESSION_COOKIE = 'trace_session'
const SESSION_LIFETIME_MS = 12 * 60 * 60 * 1000
const SESSION_LIFETIME_SECONDS = SESSION_LIFETIME_MS / 1000
const MAX_BODY_BYTES = 16 * 1024
const MAX_LOGIN_ATTEMPTS = 10
const LOGIN_WINDOW_MS = 15 * 60 * 1000
const PASSWORD_HASH_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 1,
  hashLength: 32,
}

export function getDatabasePath() {
  return resolve(process.env.DATABASE_PATH || 'data/auth.sqlite')
}

function migrateMagicLinks(database, key) {
  const readColumns = () =>
    database.prepare('PRAGMA table_info(magic_links)').all().map(({ name }) => name)
  const hashOnlyError = () =>
    new Error(
      'Les jetons uniquement hashés ne peuvent pas être chiffrés. Restaurez une sauvegarde en clair ou utilisez une nouvelle base de données.',
    )
  let columns = readColumns()

  if (
    columns.includes('token') &&
    (columns.includes('token_hash') || columns.includes('token_encrypted'))
  ) {
    throw new Error('The magic_links table has ambiguous token columns.')
  }
  if (
    columns.includes('token_hash') &&
    !columns.includes('token') &&
    !columns.includes('token_encrypted')
  ) {
    throw hashOnlyError()
  }
  if (
    columns.includes('token_hash') &&
    columns.includes('token_encrypted') &&
    columns.includes('folder_id')
  ) {
    return
  }
  if (!columns.includes('token') && !columns.includes('token_hash')) {
    throw new Error('The magic_links table has no token column.')
  }

  database.exec('BEGIN IMMEDIATE')
  try {
    columns = readColumns()
    const hasPlaintextToken = columns.includes('token')
    const hasTokenHash = columns.includes('token_hash')
    const hasEncryptedToken = columns.includes('token_encrypted')
    if (hasPlaintextToken && (hasTokenHash || hasEncryptedToken)) {
      throw new Error('The magic_links table has ambiguous token columns.')
    }
    if (hasTokenHash && !hasPlaintextToken && !hasEncryptedToken) {
      throw hashOnlyError()
    }

    if (hasPlaintextToken) {
      database.exec('ALTER TABLE magic_links RENAME COLUMN token TO token_encrypted')
      database.exec('ALTER TABLE magic_links ADD COLUMN token_hash TEXT')
      const links = database
        .prepare('SELECT id, token_encrypted FROM magic_links')
        .all()
      const update = database.prepare(
        'UPDATE magic_links SET token_hash = ?, token_encrypted = ? WHERE id = ?',
      )
      for (const link of links) {
        const token = link.token_encrypted
        update.run(
          hashMagicLinkToken(token),
          encryptMagicLinkToken(token, key, link.id),
          link.id,
        )
      }
      database.exec(
        'CREATE UNIQUE INDEX IF NOT EXISTS magic_links_token_hash_unique ON magic_links(token_hash)',
      )
    } else if (!hasTokenHash || !hasEncryptedToken) {
      throw new Error('The magic_links table has no usable token columns.')
    }

    if (!readColumns().includes('folder_id')) {
      database.exec(
        'ALTER TABLE magic_links ADD COLUMN folder_id TEXT REFERENCES folders(id) ON DELETE CASCADE',
      )
    }
    database.exec('COMMIT')
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

const KEY_CHECK_ID = 'magic-link-key-check'
const KEY_CHECK_TOKEN = 'trace-magic-link-key-check-v1'
const KEY_CHECK_ERROR =
  'La clé des liens magiques configurée ne permet pas de déchiffrer les jetons existants.'

function assertMagicLinkKeyMatches(database, key) {
  const readCheck = () =>
    database
      .prepare('SELECT payload FROM magic_link_key_check WHERE id = ?')
      .get(KEY_CHECK_ID)
  let check = readCheck()

  if (!check) {
    const links = database
      .prepare(
        'SELECT id, token_encrypted FROM magic_links WHERE token_encrypted IS NOT NULL',
      )
      .all()
    const hasReadableLink = links.some((link) => {
      try {
        decryptMagicLinkToken(link.token_encrypted, key, link.id)
        return true
      } catch {
        return false
      }
    })
    if (links.length > 0 && !hasReadableLink) throw new Error(KEY_CHECK_ERROR)

    database
      .prepare(
        'INSERT OR IGNORE INTO magic_link_key_check (id, payload) VALUES (?, ?)',
      )
      .run(
        KEY_CHECK_ID,
        encryptMagicLinkToken(KEY_CHECK_TOKEN, key, KEY_CHECK_ID),
      )
    check = readCheck()
  }

  let valid = false
  try {
    valid =
      decryptMagicLinkToken(check.payload, key, KEY_CHECK_ID) === KEY_CHECK_TOKEN
  } catch {
    // The generic configuration error below avoids exposing crypto details.
  }
  if (!valid) throw new Error(KEY_CHECK_ERROR)
}

export function openAuthDatabase(
  databasePath = getDatabasePath(),
  {
    magicLinkKey,
    production = process.env.NODE_ENV === 'production',
    env = process.env,
  } = {},
) {
  if (databasePath !== ':memory:') {
    const databaseDirectory = dirname(databasePath)
    mkdirSync(databaseDirectory, { recursive: true, mode: 0o700 })
    chmodSync(databaseDirectory, 0o700)
  }

  const key =
    magicLinkKey ?? loadMagicLinkKey(databasePath, { production, env })
  assertMagicLinkKey(key)
  const database = new DatabaseSync(databasePath)
  try {
    database.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS users (
        email TEXT PRIMARY KEY,
        password_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        email TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
      CREATE TABLE IF NOT EXISTS magic_link_key_check (
        id TEXT PRIMARY KEY,
        payload TEXT NOT NULL
      ) WITHOUT ROWID;
      ${LIBRARY_SCHEMA}
    `)
    migrateMagicLinks(database, key)
    assertMagicLinkKeyMatches(database, key)
    if (databasePath !== ':memory:') chmodSync(databasePath, 0o600)
    return database
  } catch (error) {
    database.close()
    throw error
  }
}

export function normalizeEmail(email) {
  if (typeof email !== 'string') {
    throw new Error('Adresse e-mail invalide.')
  }

  const normalizedEmail = email.trim().toLowerCase()
  if (
    normalizedEmail.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
  ) {
    throw new Error('Adresse e-mail invalide.')
  }

  return normalizedEmail
}

export async function hashPassword(password) {
  return argon2.hash(password, PASSWORD_HASH_OPTIONS)
}

export async function createUser(
  email,
  password,
  databasePath = getDatabasePath(),
  options = {},
) {
  const normalizedEmail = normalizeEmail(email)
  if (
    typeof password !== 'string' ||
    Buffer.byteLength(password, 'utf8') < 12 ||
    Buffer.byteLength(password, 'utf8') > 1024
  ) {
    throw new Error('Le mot de passe doit contenir entre 12 et 1024 octets.')
  }

  const passwordHash = await hashPassword(password)
  const database = openAuthDatabase(databasePath, options)
  try {
    database
      .prepare(
        'INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?)',
      )
      .run(normalizedEmail, passwordHash, Date.now())
  } catch (error) {
    if (error.code?.startsWith('ERR_SQLITE_CONSTRAINT')) {
      throw new Error('Un compte avec cette adresse existe déjà.')
    }
    throw error
  } finally {
    database.close()
  }
}

function getCookie(req, name) {
  const prefix = `${name}=`
  return req.headers.cookie
    ?.split(';')
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(prefix))
    ?.slice(prefix.length)
}

function hashSessionToken(token) {
  return createHash('sha256').update(token).digest('hex')
}

function respond(res, status, body) {
  res.writeHead(status, {
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
  })
  res.end(JSON.stringify(body))
}

function setSecurityHeaders(res, isProduction) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  if (isProduction) {
    res.setHeader(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains',
    )
  }
}

function getBearerToken(req) {
  const match = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')
  return match?.[1]
}

function isNativeClient(req) {
  return req.headers['x-trace-client'] === 'native' && !req.headers.origin
}

function validateOrigin(req, expectedOrigin) {
  const origin = req.headers.origin
  // The Android app sends native HTTP requests without an Origin header and
  // authenticates with a bearer token, which browsers cannot forge cross-site.
  if (origin === undefined) return isNativeClient(req) || Boolean(getBearerToken(req))
  if (typeof origin !== 'string') return false

  if (expectedOrigin) return origin === expectedOrigin

  const protocol = req.socket.encrypted ? 'https:' : 'http:'
  return origin === `${protocol}//${req.headers.host}`
}

function getClientAddress(req) {
  if (process.env.TRUST_PROXY === '1') {
    const forwardedFor = req.headers['x-forwarded-for']
    if (typeof forwardedFor === 'string') {
      const proxyAddress = forwardedFor.split(',')[0].trim()
      if (proxyAddress) return proxyAddress
    }
  }

  return req.socket.remoteAddress || 'unknown'
}

async function readJsonBody(req, { maxBytes = MAX_BODY_BYTES } = {}) {
  if (!req.headers['content-type']?.toLowerCase().startsWith('application/json')) {
    const error = new Error('Le format de la requête est invalide.')
    error.status = 415
    throw error
  }

  const chunks = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    if (length > maxBytes) {
      const error = new Error('La requête est trop volumineuse.')
      error.status = 413
      throw error
    }
    chunks.push(chunk)
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    const error = new Error('Le contenu JSON est invalide.')
    error.status = 400
    throw error
  }
}

function createLoginLimiter() {
  const attempts = new Map()

  return {
    isLimited(key, now = Date.now()) {
      const current = attempts.get(key)
      if (!current || now - current.startedAt >= LOGIN_WINDOW_MS) {
        attempts.set(key, { count: 1, startedAt: now })
        if (attempts.size > 10_000) {
          const oldestKey = attempts.keys().next().value
          if (oldestKey !== undefined) attempts.delete(oldestKey)
        }
        return false
      }

      current.count += 1
      return current.count > MAX_LOGIN_ATTEMPTS
    },
    clear(key) {
      attempts.delete(key)
    },
  }
}

function getOriginForProduction(value) {
  if (!value) {
    throw new Error('APP_ORIGIN doit être configuré en production.')
  }

  const origin = new URL(value)
  if (origin.protocol !== 'https:' || origin.origin !== value.replace(/\/$/, '')) {
    throw new Error('APP_ORIGIN doit être une origine HTTPS sans chemin.')
  }
  return origin.origin
}

export function createAuthApi({
  databasePath = getDatabasePath(),
  isProduction = false,
  magicLinkKey,
  env = process.env,
  expectedOrigin = isProduction
    ? getOriginForProduction(env.APP_ORIGIN)
    : null,
} = {}) {
  const key =
    magicLinkKey ??
    loadMagicLinkKey(databasePath, { production: isProduction, env })
  const database = openAuthDatabase(databasePath, {
    magicLinkKey: key,
    production: isProduction,
    env,
  })
  const loginLimiter = createLoginLimiter()
  const dummyHash = hashPassword(randomBytes(32).toString('base64url'))

  const getSessionEmail = (req) => {
    const token = getBearerToken(req) ?? getCookie(req, SESSION_COOKIE)
    if (!token) return null

    const now = Date.now()
    database.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now)
    const session = database
      .prepare(
        `SELECT users.email
         FROM sessions JOIN users ON users.email = sessions.email
         WHERE sessions.token_hash = ? AND sessions.expires_at > ?`,
      )
      .get(hashSessionToken(token), now)
    return session?.email ?? null
  }

  const handleLibrary = createLibraryHandler({
    database,
    magicLinkKey: key,
    getSessionEmail,
    validateOrigin: (req) => validateOrigin(req, expectedOrigin),
    readJsonBody,
    respond,
  })

  const handleShared = createSharedHandler({ database, respond })

  const handleRequest = async (req, res) => {
    setSecurityHeaders(res, isProduction)
    const path = req.url?.split('?')[0]

    if (path?.startsWith('/api/shared/')) {
      handleShared(req, res, path)
      return
    }

    if (path === '/api/library' || path?.startsWith('/api/library/')) {
      await handleLibrary(req, res, path)
      return
    }

    if (req.method === 'GET' && path === '/api/health') {
      respond(res, 200, { app: 'trace', ok: true })
      return
    }

    if (req.method === 'GET' && path === '/api/auth/session') {
      const email = getSessionEmail(req)
      respond(res, 200, { user: email ? { email } : null })
      return
    }

    if (req.method === 'POST' && path === '/api/auth/login') {
      if (!validateOrigin(req, expectedOrigin)) {
        respond(res, 403, { error: 'Origine de requête non autorisée.' })
        return
      }

      const address = getClientAddress(req)
      if (loginLimiter.isLimited(address)) {
        res.setHeader('Retry-After', String(LOGIN_WINDOW_MS / 1000))
        respond(res, 429, {
          error: 'Trop de tentatives. Réessayez dans quelques minutes.',
        })
        return
      }

      const body = await readJsonBody(req)
      const email =
        typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
      const password = typeof body?.password === 'string' ? body.password : ''
      if (email.length > 254 || Buffer.byteLength(password, 'utf8') > 1024) {
        respond(res, 400, { error: 'Identifiants invalides.' })
        return
      }

      const user = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        ? database
            .prepare('SELECT email, password_hash FROM users WHERE email = ?')
            .get(email)
        : null
      let passwordMatches = false
      if (user) {
        try {
          passwordMatches = await argon2.verify(user.password_hash, password)
        } catch {
          console.error('Authentication failed: stored password hash is invalid.')
        }
      } else {
        await argon2.verify(await dummyHash, password)
      }

      if (!user || !passwordMatches) {
        respond(res, 401, { error: 'Adresse e-mail ou mot de passe incorrect.' })
        return
      }

      loginLimiter.clear(address)
      const token = randomBytes(32).toString('base64url')
      const expiresAt = Date.now() + SESSION_LIFETIME_MS
      database
        .prepare(
          'INSERT INTO sessions (token_hash, email, expires_at) VALUES (?, ?, ?)',
        )
        .run(hashSessionToken(token), user.email, expiresAt)
      res.setHeader(
        'Set-Cookie',
        `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_LIFETIME_SECONDS}${isProduction ? '; Secure' : ''}`,
      )
      respond(res, 200, {
        user: { email: user.email },
        ...(isNativeClient(req) ? { token } : {}),
      })
      return
    }

    if (req.method === 'POST' && path === '/api/auth/logout') {
      if (!validateOrigin(req, expectedOrigin)) {
        respond(res, 403, { error: 'Origine de requête non autorisée.' })
        return
      }

      const token = getBearerToken(req) ?? getCookie(req, SESSION_COOKIE)
      if (token) {
        database
          .prepare('DELETE FROM sessions WHERE token_hash = ?')
          .run(hashSessionToken(token))
      }
      res.setHeader(
        'Set-Cookie',
        `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${isProduction ? '; Secure' : ''}`,
      )
      respond(res, 200, { user: null })
      return
    }

    respond(res, 404, { error: 'Route introuvable.' })
  }

  return {
    handle(req, res, next) {
      if (!/^\/api\/(auth|library|shared|health)(\/|\?|$)/.test(req.url ?? '')) {
        next()
        return
      }

      void handleRequest(req, res).catch((error) => {
        const status = Number.isInteger(error.status) ? error.status : 500
        if (status >= 500) {
          console.error(`Authentication API error: ${error.name || 'Error'}`)
        }
        if (!res.headersSent) {
          respond(res, status, {
            error:
              status >= 500
                ? 'Une erreur interne est survenue.'
                : error.message,
          })
        } else {
          res.destroy()
        }
      })
    },
    close() {
      database.close()
    },
  }
}
