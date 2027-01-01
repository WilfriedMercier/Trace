import { randomBytes } from 'node:crypto'
import {
  assertMagicLinkKey,
  decryptMagicLinkToken,
  encryptMagicLinkToken,
  hashMagicLinkToken,
} from './magicLinkCrypto.js'

export const MAX_LIBRARY_BODY_BYTES = 25 * 1024 * 1024

// Folders and hikes are owned by a user. The composite foreign key on hikes
// guarantees that a hike can only live in a folder owned by the same user.
export const LIBRARY_SCHEMA = `
  CREATE TABLE IF NOT EXISTS folders (
    id TEXT PRIMARY KEY,
    user_email TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (id, user_email)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS folders_user ON folders(user_email, position);
  CREATE TABLE IF NOT EXISTS hikes (
    id TEXT PRIMARY KEY,
    user_email TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
    folder_id TEXT,
    file_name TEXT NOT NULL,
    display_name TEXT,
    color TEXT NOT NULL,
    position INTEGER NOT NULL,
    geojson TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (folder_id, user_email)
      REFERENCES folders(id, user_email) ON DELETE CASCADE
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS hikes_user ON hikes(user_email, position);
  CREATE INDEX IF NOT EXISTS hikes_folder ON hikes(folder_id);
  CREATE TABLE IF NOT EXISTS magic_links (
    id TEXT PRIMARY KEY,
    user_email TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    token_encrypted TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    folder_id TEXT REFERENCES folders(id) ON DELETE CASCADE
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS magic_links_user ON magic_links(user_email, created_at);
  CREATE TABLE IF NOT EXISTS magic_link_hikes (
    link_id TEXT NOT NULL REFERENCES magic_links(id) ON DELETE CASCADE,
    hike_id TEXT NOT NULL REFERENCES hikes(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    PRIMARY KEY (link_id, hike_id)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS magic_link_hikes_hike ON magic_link_hikes(hike_id);
  CREATE TABLE IF NOT EXISTS map_views (
    user_email TEXT PRIMARY KEY REFERENCES users(email) ON DELETE CASCADE,
    lng REAL NOT NULL,
    lat REAL NOT NULL,
    zoom REAL NOT NULL
  ) WITHOUT ROWID;
`

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/
const MAX_NAME_LENGTH = 255
const MAX_LAYOUT_ITEMS = 10_000
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

function badRequest(message = 'Requête invalide.') {
  const error = new Error(message)
  error.status = 400
  return error
}

function isUuid(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

function validateName(value, { optional = false } = {}) {
  if (value === null || value === undefined) {
    if (optional) return null
    throw badRequest()
  }
  if (typeof value !== 'string') throw badRequest()
  const name = value.trim()
  if ((!name && !optional) || name.length > MAX_NAME_LENGTH) throw badRequest()
  return name || null
}

function validateGeoJson(geojson) {
  const features = geojson?.features
  if (
    geojson?.type !== 'FeatureCollection' ||
    !Array.isArray(features) ||
    features.length === 0
  ) {
    throw badRequest('Tracé invalide.')
  }
  return JSON.stringify(geojson)
}

export function createLibraryHandler({
  database,
  magicLinkKey,
  getSessionEmail,
  validateOrigin,
  readJsonBody,
  respond,
}) {
  assertMagicLinkKey(magicLinkKey)

  const transaction = (callback) => {
    database.exec('BEGIN IMMEDIATE')
    try {
      const result = callback()
      database.exec('COMMIT')
      return result
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
  }

  const loadLibrary = (email) => ({
    folders: database
      .prepare(
        'SELECT id, name FROM folders WHERE user_email = ? ORDER BY position',
      )
      .all(email),
    hikes: database
      .prepare(
        `SELECT id, folder_id, file_name, display_name, color, geojson
         FROM hikes WHERE user_email = ? ORDER BY position`,
      )
      .all(email)
      .map((hike) => ({
        id: hike.id,
        folderId: hike.folder_id,
        fileName: hike.file_name,
        displayName: hike.display_name,
        color: hike.color,
        geojson: JSON.parse(hike.geojson),
      })),
    magicLinks: loadMagicLinks(email),
    lastView: loadLastView(email),
  })

  const loadLastView = (email) => {
    const view = database
      .prepare('SELECT lng, lat, zoom FROM map_views WHERE user_email = ?')
      .get(email)
    return view ? { center: [view.lng, view.lat], zoom: view.zoom } : null
  }

  const saveLastView = (email, body) => {
    const [lng, lat] = Array.isArray(body?.center) ? body.center : []
    const { zoom } = body ?? {}
    if (
      !Number.isFinite(lng) ||
      !Number.isFinite(lat) ||
      !Number.isFinite(zoom) ||
      Math.abs(lng) > 180 ||
      Math.abs(lat) > 90 ||
      zoom < 0 ||
      zoom > 25
    ) {
      throw badRequest()
    }
    database
      .prepare(
        `INSERT INTO map_views (user_email, lng, lat, zoom) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_email) DO UPDATE SET lng = ?, lat = ?, zoom = ?`,
      )
      .run(email, lng, lat, zoom, lng, lat, zoom)
  }

  // A folder link has no stored hikes: it follows the folder's name and content.
  const loadMagicLinks = (email) => {
    const hikeRows = database
      .prepare(
        `SELECT link_id, hike_id FROM magic_link_hikes
         WHERE link_id IN (SELECT id FROM magic_links WHERE user_email = ?)
         ORDER BY position`,
      )
      .all(email)
    const folderHikes = database
      .prepare(
        'SELECT id FROM hikes WHERE folder_id = ? AND user_email = ? ORDER BY position',
      )
    return database
      .prepare(
        `SELECT magic_links.id, COALESCE(folders.name, magic_links.name) AS name,
                magic_links.token_encrypted, magic_links.created_at, magic_links.folder_id
         FROM magic_links LEFT JOIN folders ON folders.id = magic_links.folder_id
         WHERE magic_links.user_email = ? ORDER BY magic_links.created_at`,
      )
      .all(email)
      .map((link) => {
        let token
        try {
          token = decryptMagicLinkToken(
            link.token_encrypted,
            magicLinkKey,
            link.id,
          )
        } catch {
          console.warn(`Lien magique ${link.id} ignoré: jeton illisible.`)
          return null
        }
        return {
          id: link.id,
          name: link.name,
          token,
          createdAt: link.created_at,
          ...(link.folder_id ? { folderId: link.folder_id } : {}),
          hikeIds: link.folder_id
            ? folderHikes.all(link.folder_id, email).map((row) => row.id)
            : hikeRows
                .filter((row) => row.link_id === link.id)
                .map((row) => row.hike_id),
        }
      })
      .filter(Boolean)
  }

  const createMagicLink = (email, body) => {
    if (!isUuid(body?.id)) throw badRequest()
    const name = validateName(body.name)
    if (body.folderId !== undefined) {
      if (!isUuid(body.folderId)) throw badRequest()
      const folder = database
        .prepare('SELECT name FROM folders WHERE id = ? AND user_email = ?')
        .get(body.folderId, email)
      if (!folder) throw badRequest()
      const token = randomBytes(32).toString('base64url')
      database
        .prepare(
          `INSERT INTO magic_links
            (id, user_email, token_hash, token_encrypted, name, created_at, folder_id)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          body.id,
          email,
          hashMagicLinkToken(token),
          encryptMagicLinkToken(token, magicLinkKey, body.id),
          folder.name,
          Date.now(),
          body.folderId,
        )
      return token
    }

    const hikeIds = body.hikeIds
    if (
      !Array.isArray(hikeIds) ||
      hikeIds.length === 0 ||
      hikeIds.length > MAX_LAYOUT_ITEMS ||
      !hikeIds.every(isUuid)
    ) {
      throw badRequest()
    }

    const uniqueIds = [...new Set(hikeIds)]
    const owned = database.prepare(
      'SELECT 1 FROM hikes WHERE id = ? AND user_email = ?',
    )
    if (!uniqueIds.every((id) => owned.get(id, email))) throw badRequest()

    const token = randomBytes(32).toString('base64url')
    database
      .prepare(
        `INSERT INTO magic_links
          (id, user_email, token_hash, token_encrypted, name, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        body.id,
        email,
        hashMagicLinkToken(token),
        encryptMagicLinkToken(token, magicLinkKey, body.id),
        name,
        Date.now(),
      )
    const insertHike = database.prepare(
      'INSERT INTO magic_link_hikes (link_id, hike_id, position) VALUES (?, ?, ?)',
    )
    uniqueIds.forEach((hikeId, index) => insertHike.run(body.id, hikeId, index))
    return token
  }

  const updateMagicLinkOrder = (email, id, body) => {
    const hikeIds = body?.hikeIds
    if (
      !Array.isArray(hikeIds) ||
      hikeIds.length === 0 ||
      hikeIds.length > MAX_LAYOUT_ITEMS ||
      !hikeIds.every(isUuid) ||
      new Set(hikeIds).size !== hikeIds.length
    ) {
      throw badRequest()
    }

    const belongsToUser = database
      .prepare(
        'SELECT 1 FROM magic_links WHERE id = ? AND user_email = ? AND folder_id IS NULL',
      )
      .get(id, email)
    if (!belongsToUser) throw badRequest()

    const currentIds = database
      .prepare(
        'SELECT hike_id FROM magic_link_hikes WHERE link_id = ? ORDER BY position',
      )
      .all(id)
      .map(({ hike_id }) => hike_id)
    if (
      currentIds.length !== hikeIds.length ||
      !hikeIds.every((hikeId) => currentIds.includes(hikeId))
    ) {
      throw badRequest()
    }

    const updatePosition = database.prepare(
      'UPDATE magic_link_hikes SET position = ? WHERE link_id = ? AND hike_id = ?',
    )
    hikeIds.forEach((hikeId, index) =>
      updatePosition.run(index, id, hikeId),
    )
  }

  const nextPosition = (table, email) =>
    database
      .prepare(
        `SELECT COALESCE(MAX(position), -1) + 1 AS position
         FROM ${table} WHERE user_email = ?`,
      )
      .get(email).position

  const createFolder = (email, body) => {
    if (!isUuid(body?.id)) throw badRequest()
    const name = validateName(body.name)
    database
      .prepare(
        `INSERT OR IGNORE INTO folders (id, user_email, name, position, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(body.id, email, name, nextPosition('folders', email), Date.now())
  }

  const createHike = (email, body) => {
    if (!isUuid(body?.id)) throw badRequest()
    if (body.folderId != null && !isUuid(body.folderId)) throw badRequest()
    if (typeof body.color !== 'string' || !COLOR_PATTERN.test(body.color)) {
      throw badRequest()
    }
    const fileName = validateName(body.fileName)
    const displayName = validateName(body.displayName, { optional: true })
    const geojson = validateGeoJson(body.geojson)
    database
      .prepare(
        `INSERT OR IGNORE INTO hikes
           (id, user_email, folder_id, file_name, display_name, color, position, geojson, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        body.id,
        email,
        body.folderId ?? null,
        fileName,
        displayName,
        body.color,
        nextPosition('hikes', email),
        geojson,
        Date.now(),
      )
  }

  const updateHike = (email, id, body) => {
    if (!isUuid(id)) throw badRequest()
    if ('displayName' in (body ?? {})) {
      database
        .prepare(
          'UPDATE hikes SET display_name = ? WHERE id = ? AND user_email = ?',
        )
        .run(validateName(body.displayName, { optional: true }), id, email)
    }
    if ('folderId' in (body ?? {})) {
      if (body.folderId !== null && !isUuid(body.folderId)) throw badRequest()
      if (
        body.folderId !== null &&
        !database
          .prepare('SELECT 1 FROM folders WHERE id = ? AND user_email = ?')
          .get(body.folderId, email)
      ) {
        throw badRequest()
      }
      database
        .prepare('UPDATE hikes SET folder_id = ? WHERE id = ? AND user_email = ?')
        .run(body.folderId, id, email)
    }
    if ('color' in (body ?? {})) {
      if (typeof body.color !== 'string' || !COLOR_PATTERN.test(body.color)) {
        throw badRequest()
      }
      database
        .prepare('UPDATE hikes SET color = ? WHERE id = ? AND user_email = ?')
        .run(body.color, id, email)
    }
  }

  const updateLayout = (email, body) => {
    const folderIds = body?.folders
    const hikes = body?.hikes
    if (
      !Array.isArray(folderIds) ||
      !Array.isArray(hikes) ||
      folderIds.length > MAX_LAYOUT_ITEMS ||
      hikes.length > MAX_LAYOUT_ITEMS ||
      !folderIds.every(isUuid) ||
      !hikes.every(
        (hike) =>
          isUuid(hike?.id) && (hike.folderId === null || isUuid(hike.folderId)),
      )
    ) {
      throw badRequest()
    }

    const updateFolder = database.prepare(
      'UPDATE folders SET position = ? WHERE id = ? AND user_email = ?',
    )
    const updateHikePosition = database.prepare(
      `UPDATE hikes SET position = ?,
         folder_id = CASE
           WHEN ? IS NULL THEN NULL
           WHEN EXISTS (SELECT 1 FROM folders WHERE id = ? AND user_email = ?) THEN ?
           ELSE folder_id
         END
       WHERE id = ? AND user_email = ?`,
    )
    folderIds.forEach((id, index) => updateFolder.run(index, id, email))
    hikes.forEach(({ id, folderId }, index) =>
      updateHikePosition.run(index, folderId, folderId, email, folderId, id, email),
    )
  }

  return async function handleLibrary(req, res, path) {
    const email = getSessionEmail(req)
    if (!email) {
      respond(res, 401, { error: 'Connexion requise.' })
      return
    }

    // Lightweight listing (no geometry) used by the app to plan a sync.
    if (req.method === 'GET' && path === '/api/library/summary') {
      respond(res, 200, {
        folders: database
          .prepare('SELECT id, name FROM folders WHERE user_email = ? ORDER BY position')
          .all(email),
        hikes: database
          .prepare(
            `SELECT id, folder_id, file_name, display_name, color
             FROM hikes WHERE user_email = ? ORDER BY position`,
          )
          .all(email)
          .map((hike) => ({
            id: hike.id,
            folderId: hike.folder_id,
            fileName: hike.file_name,
            displayName: hike.display_name,
            color: hike.color,
          })),
      })
      return
    }

    if (req.method === 'GET' && path === '/api/library') {
      respond(res, 200, loadLibrary(email))
      return
    }

    if (req.method !== 'GET' && !validateOrigin(req)) {
      respond(res, 403, { error: 'Origine de requête non autorisée.' })
      return
    }

    const segments = path.split('/').filter(Boolean)
    const [, , collection, id] = segments
    const readBody = () =>
      readJsonBody(req, { maxBytes: MAX_LIBRARY_BODY_BYTES })

    if (req.method === 'PUT' && path === '/api/library/layout') {
      const body = await readBody()
      transaction(() => updateLayout(email, body))
      respond(res, 200, { ok: true })
      return
    }

    if (req.method === 'PUT' && path === '/api/library/view') {
      saveLastView(email, await readBody())
      respond(res, 200, { ok: true })
      return
    }

    if (collection === 'magic-links') {
      if (req.method === 'GET' && !id) {
        respond(res, 200, { magicLinks: loadMagicLinks(email) })
        return
      }

      if (req.method === 'POST' && !id) {
        const body = await readBody()
        const token = transaction(() => createMagicLink(email, body))
        respond(res, 201, { token })
        return
      }

      if (req.method === 'DELETE' && id && segments.length === 4) {
        if (!isUuid(id)) throw badRequest()
        database
          .prepare('DELETE FROM magic_links WHERE id = ? AND user_email = ?')
          .run(id, email)
        respond(res, 200, { ok: true })
        return
      }

      if (req.method === 'PATCH' && id && segments.length === 4) {
        if (!isUuid(id)) throw badRequest()
        const body = await readBody()
        transaction(() => updateMagicLinkOrder(email, id, body))
        respond(res, 200, { ok: true })
        return
      }
    }

    if (collection === 'folders' || collection === 'hikes') {
      if (req.method === 'POST' && !id) {
        const body = await readBody()
        transaction(() =>
          collection === 'folders'
            ? createFolder(email, body)
            : createHike(email, body),
        )
        respond(res, 201, { ok: true })
        return
      }

      if (id && segments.length === 4) {
        if (!isUuid(id)) throw badRequest()

        if (req.method === 'PATCH') {
          const body = await readBody()
          transaction(() => {
            if (collection === 'hikes') {
              updateHike(email, id, body)
              return
            }
            database
              .prepare(
                'UPDATE folders SET name = ? WHERE id = ? AND user_email = ?',
              )
              .run(validateName(body?.name), id, email)
          })
          respond(res, 200, { ok: true })
          return
        }

        if (req.method === 'DELETE') {
          database
            .prepare(`DELETE FROM ${collection} WHERE id = ? AND user_email = ?`)
            .run(id, email)
          respond(res, 200, { ok: true })
          return
        }
      }
    }

    respond(res, 404, { error: 'Route introuvable.' })
  }
}

// Public, read-only access to the hikes of a magic link. The unguessable
// token is the only credential.
export function createSharedHandler({ database, respond }) {
  return function handleShared(req, res, path) {
    const token = path.split('/').filter(Boolean)[2]
    if (req.method !== 'GET' || !token || !TOKEN_PATTERN.test(token)) {
      respond(res, 404, { error: 'Lien introuvable.' })
      return
    }

    const link = database
      .prepare(
        `SELECT magic_links.id, COALESCE(folders.name, magic_links.name) AS name,
                magic_links.folder_id
         FROM magic_links LEFT JOIN folders ON folders.id = magic_links.folder_id
         WHERE magic_links.token_hash = ?`,
      )
      .get(hashMagicLinkToken(token))
    if (!link) {
      respond(res, 404, { error: 'Lien introuvable.' })
      return
    }

    const hikes = database
      .prepare(
        link.folder_id
          ? `SELECT id, file_name, display_name, color, geojson
             FROM hikes WHERE folder_id = ? ORDER BY position`
          : `SELECT hikes.id, hikes.file_name, hikes.display_name, hikes.color, hikes.geojson
             FROM magic_link_hikes JOIN hikes ON hikes.id = magic_link_hikes.hike_id
             WHERE magic_link_hikes.link_id = ?
             ORDER BY magic_link_hikes.position`,
      )
      .all(link.folder_id ?? link.id)
      .map((hike) => ({
        id: hike.id,
        fileName: hike.file_name,
        displayName: hike.display_name,
        color: hike.color,
        geojson: JSON.parse(hike.geojson),
      }))
    if (hikes.length === 0) {
      respond(res, 404, { error: 'Lien introuvable.' })
      return
    }
    res.setHeader('Cache-Control', 'no-store')
    respond(res, 200, { name: link.name, hikes })
  }
}
