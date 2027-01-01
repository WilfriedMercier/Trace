import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { dirname, resolve } from 'node:path'

const KEY_BYTES = 32
const IV_BYTES = 12
const TAG_BYTES = 16
const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/

export function hashMagicLinkToken(token) {
  return createHash('sha256').update(token).digest('hex')
}

export function assertMagicLinkKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) {
    throw new Error('La clé des liens magiques doit contenir 32 octets.')
  }
  return key
}

function parseKey(value) {
  const normalized = value.trim()
  if (!KEY_PATTERN.test(normalized)) {
    throw new Error('La clé des liens magiques doit être en base64url (32 octets).')
  }
  return assertMagicLinkKey(Buffer.from(normalized, 'base64url'))
}

function readKeyFile(keyFile) {
  return parseKey(readFileSync(keyFile, 'utf8'))
}

export function loadMagicLinkKey(
  databasePath,
  { production = false, env = process.env } = {},
) {
  if (env.MAGIC_LINK_ENCRYPTION_KEY) {
    return parseKey(env.MAGIC_LINK_ENCRYPTION_KEY)
  }
  if (env.MAGIC_LINK_KEY_FILE) {
    return readKeyFile(resolve(env.MAGIC_LINK_KEY_FILE))
  }
  if (production) {
    throw new Error(
      'Configurez MAGIC_LINK_ENCRYPTION_KEY ou MAGIC_LINK_KEY_FILE en production.',
    )
  }
  if (databasePath === ':memory:') return randomBytes(KEY_BYTES)

  const keyFile = `${databasePath}.key`
  if (existsSync(keyFile)) return readKeyFile(keyFile)

  const key = randomBytes(KEY_BYTES)
  mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 })
  try {
    writeFileSync(keyFile, `${key.toString('base64url')}\n`, {
      mode: 0o600,
      flag: 'wx',
    })
    chmodSync(keyFile, 0o600)
    return key
  } catch (error) {
    if (error.code === 'EEXIST') return readKeyFile(keyFile)
    throw error
  }
}

function authenticationData(linkId) {
  return Buffer.from(`magic-link:${linkId}`, 'utf8')
}

export function encryptMagicLinkToken(token, key, linkId) {
  assertMagicLinkKey(key)
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(authenticationData(linkId))
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [
    'v1',
    iv.toString('base64url'),
    tag.toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.')
}

export function decryptMagicLinkToken(payload, key, linkId) {
  assertMagicLinkKey(key)
  try {
    const [version, ivValue, tagValue, encryptedValue, ...rest] =
      payload.split('.')
    if (version !== 'v1' || rest.length > 0) throw new Error('Invalid payload')
    const iv = Buffer.from(ivValue, 'base64url')
    const tag = Buffer.from(tagValue, 'base64url')
    const encrypted = Buffer.from(encryptedValue, 'base64url')
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES || !encrypted.length) {
      throw new Error('Invalid payload')
    }
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAAD(authenticationData(linkId))
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString(
      'utf8',
    )
  } catch {
    throw new Error('Impossible de déchiffrer le jeton du lien magique.')
  }
}
