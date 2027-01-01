import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createAuthApi, createUser, openAuthDatabase } from './auth.js'

process.env.MAGIC_LINK_ENCRYPTION_KEY = Buffer.alloc(32, 11).toString('base64url')

test('stores Argon2id hashes and issues revocable same-origin sessions', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'trace-auth-'))
  const databasePath = join(directory, 'auth.sqlite')
  const email = 'hiker@example.com'
  const password = 'valid-test-password-23'
  await createUser(email, password, databasePath)

  const inspectionDatabase = openAuthDatabase(databasePath)
  const storedPasswordHash = inspectionDatabase
    .prepare('SELECT password_hash FROM users WHERE email = ?')
    .get(email).password_hash
  inspectionDatabase.close()

  assert.match(storedPasswordHash, /^\$argon2id\$/)
  assert.notEqual(storedPasswordHash, password)

  const expectedOrigin = 'https://maps.example.test'
  const authApi = createAuthApi({
    databasePath,
    isProduction: true,
    expectedOrigin,
  })
  const server = createServer((req, res) =>
    authApi.handle(req, res, () => {
      res.writeHead(404)
      res.end()
    }),
  )
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    authApi.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const invalidOrigin = await fetch(`${origin}/api/auth/login`, {
    method: 'POST',
    headers: {
      Origin: 'https://attacker.example',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password }),
  })
  assert.equal(invalidOrigin.status, 403)

  const invalidPassword = await fetch(`${origin}/api/auth/login`, {
    method: 'POST',
    headers: {
      Origin: expectedOrigin,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password: 'incorrect-password' }),
  })
  assert.equal(invalidPassword.status, 401)
  assert.deepEqual(await invalidPassword.json(), {
    error: 'Adresse e-mail ou mot de passe incorrect.',
  })

  const login = await fetch(`${origin}/api/auth/login`, {
    method: 'POST',
    headers: {
      Origin: expectedOrigin,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password }),
  })
  assert.equal(login.status, 200)
  assert.match(login.headers.get('set-cookie'), /HttpOnly/)
  assert.match(login.headers.get('set-cookie'), /SameSite=Strict/)
  assert.match(login.headers.get('set-cookie'), /Secure/)
  const sessionCookie = login.headers.get('set-cookie').split(';', 1)[0]
  const sessionToken = sessionCookie.split('=', 2)[1]
  const sessionDatabase = openAuthDatabase(databasePath)
  const storedSessionHash = sessionDatabase
    .prepare('SELECT token_hash FROM sessions')
    .get().token_hash
  sessionDatabase.close()
  assert.notEqual(storedSessionHash, sessionToken)
  assert.match(storedSessionHash, /^[a-f0-9]{64}$/)

  const session = await fetch(`${origin}/api/auth/session`, {
    headers: { Cookie: sessionCookie },
  })
  assert.deepEqual(await session.json(), { user: { email } })

  const logout = await fetch(`${origin}/api/auth/logout`, {
    method: 'POST',
    headers: {
      Cookie: sessionCookie,
      Origin: expectedOrigin,
    },
  })
  assert.equal(logout.status, 200)

  const expiredSession = await fetch(`${origin}/api/auth/session`, {
    headers: { Cookie: sessionCookie },
  })
  assert.deepEqual(await expiredSession.json(), { user: null })
})

test('production authentication requires an HTTPS origin', () => {
  const originalOrigin = process.env.APP_ORIGIN
  process.env.APP_ORIGIN = 'http://maps.example.test'
  try {
    assert.throws(
      () => createAuthApi({ databasePath: ':memory:', isProduction: true }),
      /APP_ORIGIN doit être une origine HTTPS/,
    )
  } finally {
    if (originalOrigin === undefined) delete process.env.APP_ORIGIN
    else process.env.APP_ORIGIN = originalOrigin
  }
})

test('persists per-user folders and hikes identified by UUIDs', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'trace-library-'))
  const databasePath = join(directory, 'auth.sqlite')
  const password = 'valid-test-password-23'
  await createUser('a@example.com', password, databasePath)
  await createUser('b@example.com', password, databasePath)

  const expectedOrigin = 'https://maps.example.test'
  const authApi = createAuthApi({
    databasePath,
    isProduction: true,
    expectedOrigin,
  })
  const server = createServer((req, res) =>
    authApi.handle(req, res, () => {
      res.writeHead(404)
      res.end()
    }),
  )
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    authApi.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const login = async (email) => {
    const response = await fetch(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { Origin: expectedOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
    return response.headers.get('set-cookie').split(';', 1)[0]
  }
  const call = (cookie, method, path, body) =>
    fetch(`${origin}${path}`, {
      method,
      headers: {
        Cookie: cookie,
        Origin: expectedOrigin,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })

  assert.equal((await fetch(`${origin}/api/library`)).status, 401)

  const cookieA = await login('a@example.com')
  const cookieB = await login('b@example.com')
  const geojson = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: [[1, 2, 3], [4, 5, 6]] },
      },
    ],
  }
  const folderId = '11111111-1111-4111-8111-111111111111'
  const hikeA = '22222222-2222-4222-8222-222222222222'
  const hikeB = '33333333-3333-4333-8333-333333333333'

  assert.equal(
    (await call(cookieA, 'POST', '/api/library/folders', { id: folderId, name: 'Alpes' })).status,
    201,
  )
  for (const id of [hikeA, hikeB]) {
    const created = await call(cookieA, 'POST', '/api/library/hikes', {
      id,
      fileName: 'same.geojson',
      color: '#218c55',
      geojson,
    })
    assert.equal(created.status, 201)
  }

  await call(cookieA, 'PATCH', `/api/library/hikes/${hikeA}`, {
    displayName: 'Boucle',
    color: '#ff0000',
  })
  await call(cookieA, 'PUT', '/api/library/layout', {
    folders: [folderId],
    hikes: [
      { id: hikeB, folderId },
      { id: hikeA, folderId: null },
    ],
  })

  let library = await (await call(cookieA, 'GET', '/api/library')).json()
  assert.deepEqual(library.folders, [{ id: folderId, name: 'Alpes' }])
  assert.deepEqual(
    library.hikes.map(({ id, folderId: folder, displayName, color }) => ({
      id,
      folder,
      displayName,
      color,
    })),
    [
      { id: hikeB, folder: folderId, displayName: null, color: '#218c55' },
      { id: hikeA, folder: null, displayName: 'Boucle', color: '#ff0000' },
    ],
  )

  assert.equal(library.lastView, null)
  assert.equal(
    (await call(cookieA, 'PUT', '/api/library/view', { center: [4.8, 45.7], zoom: 99 }))
      .status,
    400,
  )
  assert.equal(
    (await call(cookieA, 'PUT', '/api/library/view', { center: [4.8, 45.7], zoom: 11.5 }))
      .status,
    200,
  )
  library = await (await call(cookieA, 'GET', '/api/library')).json()
  assert.deepEqual(library.lastView, { center: [4.8, 45.7], zoom: 11.5 })

  const otherLibrary = await (await call(cookieB, 'GET', '/api/library')).json()
  assert.deepEqual(otherLibrary, {
    folders: [],
    hikes: [],
    magicLinks: [],
    lastView: null,
  })

  const linkOne = '44444444-4444-4444-8444-444444444444'
  const linkTwo = '55555555-5555-4555-8555-555555555555'
  assert.equal(
    (await call(cookieB, 'POST', '/api/library/magic-links', {
      id: linkOne,
      name: 'Stolen',
      hikeIds: [hikeA],
    })).status,
    400,
  )
  const tokens = []
  for (const [id, name, hikeIds] of [
    [linkOne, 'Sortie', [hikeA, hikeB]],
    [linkTwo, 'Boucle seule', [hikeA]],
  ]) {
    const created = await call(cookieA, 'POST', '/api/library/magic-links', {
      id,
      name,
      hikeIds,
    })
    assert.equal(created.status, 201)
    const { token } = await created.json()
    assert.match(token, /^[A-Za-z0-9_-]{43}$/)
    tokens.push(token)
  }
  assert.notEqual(tokens[0], tokens[1])

  assert.equal(
    (
      await call(
        cookieA,
        'PATCH',
        `/api/library/magic-links/${linkOne}`,
        { hikeIds: [hikeB, hikeA] },
      )
    ).status,
    200,
  )
  const shared = await (await fetch(`${origin}/api/shared/${tokens[0]}`)).json()
  assert.equal(shared.name, 'Sortie')
  assert.deepEqual(shared.hikes.map(({ id }) => id), [hikeB, hikeA])
  await call(cookieA, 'PATCH', `/api/library/hikes/${hikeB}`, {
    displayName: 'Renommée',
    color: '#0000ff',
  })
  await call(cookieA, 'PUT', '/api/library/layout', {
    folders: [folderId],
    hikes: [
      { id: hikeB, folderId: null },
      { id: hikeA, folderId },
    ],
  })
  const updated = await (await fetch(`${origin}/api/shared/${tokens[0]}`)).json()
  assert.deepEqual(
    updated.hikes.map(({ id, displayName, color }) => ({ id, displayName, color })),
    [
      { id: hikeB, displayName: 'Renommée', color: '#0000ff' },
      { id: hikeA, displayName: 'Boucle', color: '#ff0000' },
    ],
  )
  assert.deepEqual(
    (await (await call(cookieA, 'GET', '/api/library/magic-links')).json()).magicLinks[0]
      .hikeIds,
    [hikeB, hikeA],
  )
  await call(cookieA, 'PUT', '/api/library/layout', {
    folders: [folderId],
    hikes: [
      { id: hikeB, folderId },
      { id: hikeA, folderId: null },
    ],
  })
  assert.equal((await fetch(`${origin}/api/shared/${'x'.repeat(43)}`)).status, 404)

  const folderLink = '66666666-6666-4666-8666-666666666666'
  const created = await call(cookieA, 'POST', '/api/library/magic-links', {
    id: folderLink,
    name: 'ignored',
    folderId,
  })
  const folderToken = (await created.json()).token
  const readFolderLink = async () =>
    (await fetch(`${origin}/api/shared/${folderToken}`)).json()
  let followed = await readFolderLink()
  assert.equal(followed.name, 'Alpes')
  assert.deepEqual(followed.hikes.map(({ id }) => id), [hikeB])
  await call(cookieA, 'PUT', '/api/library/layout', {
    folders: [folderId],
    hikes: [
      { id: hikeB, folderId },
      { id: hikeA, folderId },
    ],
  })
  followed = await readFolderLink()
  assert.deepEqual(followed.hikes.map(({ id }) => id), [hikeB, hikeA])
  await call(cookieA, 'PATCH', `/api/library/folders/${folderId}`, { name: 'Renommé' })
  const listedLinks = (await (await call(cookieA, 'GET', '/api/library/magic-links')).json())
    .magicLinks
  const listedFolderLink = listedLinks.find(({ id }) => id === folderLink)
  assert.equal(listedFolderLink.name, 'Renommé')
  assert.deepEqual(listedFolderLink.hikeIds, [hikeB, hikeA])
  assert.equal(
    (await call(cookieA, 'PATCH', `/api/library/magic-links/${folderLink}`, {
      hikeIds: [hikeA, hikeB],
    })).status,
    400,
  )
  await call(cookieA, 'PUT', '/api/library/layout', {
    folders: [folderId],
    hikes: [
      { id: hikeB, folderId },
      { id: hikeA, folderId: null },
    ],
  })
  await call(cookieA, 'PUT', '/api/library/layout', {
    folders: [folderId],
    hikes: [
      { id: hikeB, folderId: null },
      { id: hikeA, folderId: null },
    ],
  })
  assert.equal((await fetch(`${origin}/api/shared/${folderToken}`)).status, 404)
  await call(cookieA, 'PUT', '/api/library/layout', {
    folders: [folderId],
    hikes: [
      { id: hikeB, folderId },
      { id: hikeA, folderId: null },
    ],
  })
  await call(cookieA, 'DELETE', `/api/library/magic-links/${folderLink}`)
  assert.equal((await call(cookieB, 'DELETE', `/api/library/magic-links/${linkTwo}`)).status, 200)
  assert.equal((await fetch(`${origin}/api/shared/${tokens[1]}`)).status, 200)

  await call(cookieB, 'DELETE', `/api/library/hikes/${hikeA}`)
  library = await (await call(cookieA, 'GET', '/api/library')).json()
  assert.equal(library.hikes.length, 2)

  await call(cookieA, 'DELETE', `/api/library/folders/${folderId}`)
  library = await (await call(cookieA, 'GET', '/api/library')).json()
  assert.deepEqual(library.hikes.map(({ id }) => id), [hikeA])
  assert.deepEqual(
    library.magicLinks.map(({ id, hikeIds }) => ({ id, hikeIds })),
    [
      { id: linkOne, hikeIds: [hikeA] },
      { id: linkTwo, hikeIds: [hikeA] },
    ],
  )

  const listed = await (await call(cookieA, 'GET', '/api/library/magic-links')).json()
  assert.deepEqual(listed.magicLinks, library.magicLinks)

  await call(cookieA, 'DELETE', `/api/library/magic-links/${linkOne}`)
  assert.equal((await fetch(`${origin}/api/shared/${tokens[0]}`)).status, 404)
})

test('serves a health check and bearer sessions to the native app', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'trace-native-'))
  const databasePath = join(directory, 'auth.sqlite')
  const email = 'hiker@example.com'
  const password = 'valid-test-password-23'
  await createUser(email, password, databasePath)
  const authApi = createAuthApi({
    databasePath,
    isProduction: true,
    expectedOrigin: 'https://maps.example.test',
  })
  const server = createServer((req, res) =>
    authApi.handle(req, res, () => {
      res.writeHead(404)
      res.end()
    }),
  )
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    authApi.close()
    rmSync(directory, { recursive: true, force: true })
  })

  assert.deepEqual(await (await fetch(`${origin}/api/health`)).json(), {
    app: 'trace',
    ok: true,
  })

  const login = (headers) =>
    fetch(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ email, password }),
    })
  assert.equal((await login({})).status, 403)

  const result = await (await login({ 'X-Trace-Client': 'native' })).json()
  assert.equal(typeof result.token, 'string')

  const session = (token) =>
    fetch(`${origin}/api/auth/session`, {
      headers: { Authorization: `Bearer ${token}` },
    }).then((response) => response.json())
  assert.deepEqual((await session(result.token)).user, { email })

  const logout = await fetch(`${origin}/api/auth/logout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${result.token}` },
  })
  assert.equal(logout.status, 200)
  assert.equal((await session(result.token)).user, null)
})
