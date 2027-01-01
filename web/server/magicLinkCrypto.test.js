import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  decryptMagicLinkToken,
  encryptMagicLinkToken,
  loadMagicLinkKey,
} from './magicLinkCrypto.js'

const KEY = Buffer.alloc(32, 31)
const OTHER_KEY = Buffer.alloc(32, 32)
const TOKEN = 'a'.repeat(43)
const LINK_ID = '11111111-1111-4111-8111-111111111111'

test('encrypts with random IVs and authenticates key, payload, and link ID', () => {
  const first = encryptMagicLinkToken(TOKEN, KEY, LINK_ID)
  const second = encryptMagicLinkToken(TOKEN, KEY, LINK_ID)
  assert.notEqual(first, second)
  assert.equal(decryptMagicLinkToken(first, KEY, LINK_ID), TOKEN)
  assert.equal(decryptMagicLinkToken(second, KEY, LINK_ID), TOKEN)
  assert.throws(() => decryptMagicLinkToken(first, OTHER_KEY, LINK_ID), /Impossible/)
  assert.throws(
    () => decryptMagicLinkToken(first, KEY, '22222222-2222-4222-8222-222222222222'),
    /Impossible/,
  )

  const parts = first.split('.')
  parts[3] = `${parts[3][0] === 'A' ? 'B' : 'A'}${parts[3].slice(1)}`
  assert.throws(() => decryptMagicLinkToken(parts.join('.'), KEY, LINK_ID), /Impossible/)
  assert.throws(() => decryptMagicLinkToken('not-a-payload', KEY, LINK_ID), /Impossible/)
})

test('loads environment keys and requires explicit production configuration', () => {
  const encoded = KEY.toString('base64url')
  assert.deepEqual(
    loadMagicLinkKey(':memory:', {
      env: { MAGIC_LINK_ENCRYPTION_KEY: encoded },
    }),
    KEY,
  )
  assert.throws(
    () =>
      loadMagicLinkKey(':memory:', {
        env: { MAGIC_LINK_ENCRYPTION_KEY: 'short' },
      }),
    /base64url/,
  )
  assert.throws(
    () => loadMagicLinkKey(':memory:', { production: true, env: {} }),
    /Configurez/,
  )
  const ephemeral = loadMagicLinkKey(':memory:', { env: {} })
  assert.equal(ephemeral.length, 32)
})

test('generates and reuses a separate key file with mode 0600', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'trace-magic-key-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const databasePath = join(directory, 'auth.sqlite')
  const keyFile = `${databasePath}.key`

  const generated = loadMagicLinkKey(databasePath, { env: {} })
  const loaded = loadMagicLinkKey(databasePath, { env: {} })
  assert.deepEqual(loaded, generated)
  assert.equal(statSync(keyFile).mode & 0o777, 0o600)
  assert.equal(readFileSync(keyFile, 'utf8').trim(), generated.toString('base64url'))
  assert.deepEqual(
    loadMagicLinkKey(databasePath, {
      production: true,
      env: { MAGIC_LINK_KEY_FILE: keyFile },
    }),
    generated,
  )
})

test('does not change permissions on an operator-provided key file', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'trace-magic-key-readonly-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const databasePath = join(directory, 'auth.sqlite')
  const keyFile = `${databasePath}.key`
  const generated = loadMagicLinkKey(databasePath, { env: {} })
  chmodSync(keyFile, 0o444)

  const loaded = loadMagicLinkKey(':memory:', {
    production: true,
    env: { MAGIC_LINK_KEY_FILE: keyFile },
  })
  assert.deepEqual(loaded, generated)
  assert.equal(statSync(keyFile).mode & 0o777, 0o444)
})
