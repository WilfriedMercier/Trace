import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createAuthApi, createUser, openAuthDatabase } from './auth.js'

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
