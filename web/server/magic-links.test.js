import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { createAuthApi, createUser, openAuthDatabase } from './auth.js'
import { decryptMagicLinkToken, encryptMagicLinkToken } from './magicLinkCrypto.js'
import { createSharedHandler } from './library.js'

const EXPECTED_ORIGIN = 'https://maps.example.test'
const PASSWORD = 'valid-test-password-23'
const TEST_KEY = Buffer.alloc(32, 21)
process.env.MAGIC_LINK_ENCRYPTION_KEY = TEST_KEY.toString('base64url')
const hashToken = (token) => createHash('sha256').update(token).digest('hex')

const GEOJSON = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: [[1, 2, 3], [4, 5, 6]] },
    },
  ],
}

function readTokenState(databasePath, linkId) {
  const database = new DatabaseSync(databasePath, { readOnly: true })
  try {
    const row = database
      .prepare('SELECT token_hash, token_encrypted FROM magic_links WHERE id = ?')
      .get(linkId)
    return {
      columns: database
        .prepare('PRAGMA table_info(magic_links)')
        .all()
        .map(({ name }) => name),
      hash: row?.token_hash,
      encrypted: row?.token_encrypted,
    }
  } finally {
    database.close()
  }
}

test('encrypts tokens at rest and returns them for authenticated Copy/Open', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'trace-encrypted-links-'))
  const databasePath = join(directory, 'auth.sqlite')
  const email = 'owner@example.com'
  const otherEmail = 'other@example.com'
  await createUser(email, PASSWORD, databasePath)
  await createUser(otherEmail, PASSWORD, databasePath)

  const authApi = createAuthApi({
    databasePath,
    isProduction: true,
    expectedOrigin: EXPECTED_ORIGIN,
  })
  const server = createServer((req, res) =>
    authApi.handle(req, res, () => {
      res.writeHead(404)
      res.end()
    }),
  )
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    authApi.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const origin = `http://127.0.0.1:${server.address().port}`
  const login = async (userEmail) => {
    const response = await fetch(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { Origin: EXPECTED_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: userEmail, password: PASSWORD }),
    })
    assert.equal(response.status, 200)
    return response.headers.get('set-cookie').split(';', 1)[0]
  }
  const call = (cookie, method, path, body) =>
    fetch(`${origin}${path}`, {
      method,
      headers: {
        Cookie: cookie,
        Origin: EXPECTED_ORIGIN,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })

  const cookie = await login(email)
  const otherCookie = await login(otherEmail)
  const hikeId = '11111111-1111-4111-8111-111111111111'
  const linkId = '22222222-2222-4222-8222-222222222222'
  assert.equal(
    (
      await call(cookie, 'POST', '/api/library/hikes', {
        id: hikeId,
        fileName: 'shared.geojson',
        color: '#218c55',
        geojson: GEOJSON,
      })
    ).status,
    201,
  )
  const created = await call(cookie, 'POST', '/api/library/magic-links', {
    id: linkId,
    name: 'Shared hike',
    hikeIds: [hikeId],
  })
  assert.equal(created.status, 201)
  const { token } = await created.json()

  const state = readTokenState(databasePath, linkId)
  assert.ok(state.columns.includes('token_hash'))
  assert.ok(state.columns.includes('token_encrypted'))
  assert.ok(!state.columns.includes('token'))
  assert.equal(state.hash, hashToken(token))
  assert.match(state.encrypted, /^v1\./)
  assert.notEqual(state.encrypted, token)
  assert.equal(decryptMagicLinkToken(state.encrypted, TEST_KEY, linkId), token)
  assert.equal((await fetch(`${origin}/api/shared/${token}`)).status, 200)

  assert.equal((await fetch(`${origin}/api/library/magic-links`)).status, 401)
  const otherListing = await (
    await call(otherCookie, 'GET', '/api/library/magic-links')
  ).json()
  assert.deepEqual(otherListing.magicLinks, [])

  const listing = await (await call(cookie, 'GET', '/api/library/magic-links')).json()
  assert.equal(listing.magicLinks.length, 1)
  assert.equal(listing.magicLinks[0].token, token)
  const browserListingResponse = await fetch(`${origin}/api/library/magic-links`, {
    headers: { Cookie: cookie },
  })
  assert.equal(browserListingResponse.status, 200)
  assert.equal((await browserListingResponse.json()).magicLinks[0].token, token)
  assert.equal(Object.hasOwn(listing.magicLinks[0], 'token_hash'), false)
  assert.equal(Object.hasOwn(listing.magicLinks[0], 'token_encrypted'), false)
  const library = await (await call(cookie, 'GET', '/api/library')).json()
  assert.equal(library.magicLinks[0].token, token)

  const removedRegeneration = await call(
    cookie,
    'POST',
    `/api/library/magic-links/${linkId}/regenerate`,
  )
  assert.equal(removedRegeneration.status, 404)
  assert.equal((await fetch(`${origin}/api/shared/${token}`)).status, 200)

  const folderId = '33333333-3333-4333-8333-333333333333'
  const folderLinkId = '44444444-4444-4444-8444-444444444444'
  assert.equal(
    (await call(cookie, 'POST', '/api/library/folders', { id: folderId, name: 'Folder' })).status,
    201,
  )
  assert.equal(
    (await call(cookie, 'PATCH', `/api/library/hikes/${hikeId}`, { folderId })).status,
    200,
  )
  const folderCreated = await call(cookie, 'POST', '/api/library/magic-links', {
    id: folderLinkId,
    name: 'Folder link',
    folderId,
  })
  assert.equal(folderCreated.status, 201)
  const { token: folderToken } = await folderCreated.json()
  const folderState = readTokenState(databasePath, folderLinkId)
  assert.equal(folderState.hash, hashToken(folderToken))
  assert.equal(
    decryptMagicLinkToken(folderState.encrypted, TEST_KEY, folderLinkId),
    folderToken,
  )
  assert.equal((await fetch(`${origin}/api/shared/${folderToken}`)).status, 200)
  const folderListing = await (
    await call(cookie, 'GET', '/api/library/magic-links')
  ).json()
  assert.equal(
    folderListing.magicLinks.find(({ id }) => id === folderLinkId).token,
    folderToken,
  )

  t.mock.method(console, 'warn', () => {})
  const inspection = new DatabaseSync(databasePath)
  inspection
    .prepare('UPDATE magic_links SET token_encrypted = ? WHERE id = ?')
    .run('corrupted-ciphertext', linkId)
  inspection.close()

  const corruptedLibraryResponse = await call(cookie, 'GET', '/api/library')
  assert.equal(corruptedLibraryResponse.status, 200)
  const corruptedLibrary = await corruptedLibraryResponse.json()
  assert.equal(corruptedLibrary.hikes.length, 1)
  assert.deepEqual(
    corruptedLibrary.magicLinks.map(({ id }) => id),
    [folderLinkId],
  )
  const corruptedLinksResponse = await call(
    cookie,
    'GET',
    '/api/library/magic-links',
  )
  assert.equal(corruptedLinksResponse.status, 200)
  assert.deepEqual(
    (await corruptedLinksResponse.json()).magicLinks.map(({ id }) => id),
    [folderLinkId],
  )
  assert.equal((await fetch(`${origin}/api/shared/${token}`)).status, 200)
})

test('migrates plaintext tokens without breaking URLs or Copy/Open', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'trace-encrypted-migration-'))
  const databasePath = join(directory, 'auth.sqlite')
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const email = 'legacy@example.com'
  const hikeId = '55555555-5555-4555-8555-555555555555'
  const linkIds = [
    '66666666-6666-4666-8666-666666666666',
    '77777777-7777-4777-8777-777777777777',
  ]
  const tokens = ['a'.repeat(43), 'b'.repeat(43)]
  const now = Date.now()

  let database = openAuthDatabase(databasePath)
  database.exec('PRAGMA foreign_keys = OFF')
  database.exec('ALTER TABLE magic_links DROP COLUMN token_encrypted')
  database.exec('ALTER TABLE magic_links DROP COLUMN folder_id')
  database.exec('ALTER TABLE magic_links RENAME COLUMN token_hash TO token')
  database.exec('PRAGMA foreign_keys = ON')
  database
    .prepare('INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?)')
    .run(email, 'unused', now)
  database
    .prepare(
      `INSERT INTO hikes
        (id, user_email, folder_id, file_name, display_name, color, position, geojson, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(hikeId, email, null, 'legacy.geojson', null, '#218c55', 0, JSON.stringify(GEOJSON), now)
  const insertLink = database.prepare(
    'INSERT INTO magic_links (id, user_email, token, name, created_at) VALUES (?, ?, ?, ?, ?)',
  )
  const insertLinkHike = database.prepare(
    'INSERT INTO magic_link_hikes (link_id, hike_id, position) VALUES (?, ?, ?)',
  )
  linkIds.forEach((linkId, index) => {
    insertLink.run(linkId, email, tokens[index], `Legacy ${index}`, now)
    insertLinkHike.run(linkId, hikeId, 0)
  })
  database.close()

  database = openAuthDatabase(databasePath)
  let encryptedBeforeReopen
  try {
    const columns = database
      .prepare('PRAGMA table_info(magic_links)')
      .all()
      .map(({ name }) => name)
    assert.ok(columns.includes('token_hash'))
    assert.ok(columns.includes('token_encrypted'))
    assert.ok(columns.includes('folder_id'))
    assert.ok(!columns.includes('token'))

    const respond = (res, status, body) => {
      res.status = status
      res.body = body
    }
    const handleShared = createSharedHandler({ database, respond })
    linkIds.forEach((linkId, index) => {
      const state = readTokenState(databasePath, linkId)
      assert.equal(state.hash, hashToken(tokens[index]))
      assert.equal(decryptMagicLinkToken(state.encrypted, TEST_KEY, linkId), tokens[index])
      const response = { setHeader() {} }
      handleShared({ method: 'GET' }, response, `/api/shared/${tokens[index]}`)
      assert.equal(response.status, 200)
      assert.deepEqual(response.body.hikes.map(({ id }) => id), [hikeId])
    })
    encryptedBeforeReopen = linkIds.map(
      (linkId) => readTokenState(databasePath, linkId).encrypted,
    )
  } finally {
    database.close()
  }

  database = openAuthDatabase(databasePath)
  try {
    linkIds.forEach((linkId, index) => {
      assert.equal(readTokenState(databasePath, linkId).encrypted, encryptedBeforeReopen[index])
    })
  } finally {
    database.close()
  }
})

test('rejects hash-only schemas because raw tokens are unrecoverable', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'trace-hash-only-'))
  const databasePath = join(directory, 'auth.sqlite')
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const linkId = '88888888-8888-4888-8888-888888888888'
  const token = 'c'.repeat(43)

  let database = openAuthDatabase(databasePath)
  database.exec('ALTER TABLE magic_links DROP COLUMN token_encrypted')
  database
    .prepare('INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?)')
    .run('hash-only@example.com', 'unused', Date.now())
  database
    .prepare(
      'INSERT INTO magic_links (id, user_email, token_hash, name, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(linkId, 'hash-only@example.com', hashToken(token), 'Hash only', Date.now())
  database.close()

  assert.throws(() => openAuthDatabase(databasePath), /uniquement hashés/)
  database = new DatabaseSync(databasePath, { readOnly: true })
  try {
    assert.equal(
      database.prepare('SELECT token_hash FROM magic_links WHERE id = ?').get(linkId)
        .token_hash,
      hashToken(token),
    )
  } finally {
    database.close()
  }
})

test('rejects ambiguous token schemas without changing them', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'trace-ambiguous-'))
  const databasePath = join(directory, 'auth.sqlite')
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const linkId = '99999999-9999-4999-8999-999999999999'
  const token = 'd'.repeat(43)

  const database = openAuthDatabase(databasePath)
  database
    .prepare('INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?)')
    .run('ambiguous@example.com', 'unused', Date.now())
  database
    .prepare(
      `INSERT INTO magic_links
        (id, user_email, token_hash, token_encrypted, name, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      linkId,
      'ambiguous@example.com',
      hashToken(token),
      encryptMagicLinkToken(token, TEST_KEY, linkId),
      'Ambiguous',
      Date.now(),
    )
  database.exec('ALTER TABLE magic_links ADD COLUMN token TEXT')
  database.prepare('UPDATE magic_links SET token = ? WHERE id = ?').run(token, linkId)
  database.close()

  assert.throws(() => openAuthDatabase(databasePath), /ambiguous token columns/)
  const inspection = new DatabaseSync(databasePath, { readOnly: true })
  try {
    assert.equal(
      inspection.prepare('SELECT token FROM magic_links WHERE id = ?').get(linkId).token,
      token,
    )
  } finally {
    inspection.close()
  }
})

test('rejects a different key when encrypted links already exist', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'trace-wrong-key-'))
  const databasePath = join(directory, 'auth.sqlite')
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const linkId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const token = 'e'.repeat(43)
  const email = 'wrong-key@example.com'

  let database = openAuthDatabase(databasePath, { magicLinkKey: TEST_KEY })
  database
    .prepare('INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?)')
    .run(email, 'unused', Date.now())
  database
    .prepare(
      `INSERT INTO magic_links
        (id, user_email, token_hash, token_encrypted, name, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      linkId,
      email,
      hashToken(token),
      encryptMagicLinkToken(token, TEST_KEY, linkId),
      'Encrypted',
      Date.now(),
    )
  database.close()

  assert.throws(
    () =>
      openAuthDatabase(databasePath, {
        magicLinkKey: Buffer.alloc(32, 22),
      }),
    /ne permet pas de déchiffrer/,
  )
  database = openAuthDatabase(databasePath, { magicLinkKey: TEST_KEY })
  database.close()

  const inspection = new DatabaseSync(databasePath)
  inspection
    .prepare('UPDATE magic_links SET token_encrypted = ? WHERE id = ?')
    .run('corrupted-ciphertext', linkId)
  inspection.close()
  database = openAuthDatabase(databasePath, { magicLinkKey: TEST_KEY })
  database.close()
})
