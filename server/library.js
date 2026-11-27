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
`

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/
const MAX_NAME_LENGTH = 255
const MAX_LAYOUT_ITEMS = 10_000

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
  getSessionEmail,
  validateOrigin,
  readJsonBody,
  respond,
}) {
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
  })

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

    if (req.method === 'GET' && path === '/api/library') {
      respond(res, 200, loadLibrary(email))
      return
    }

    if (!validateOrigin(req)) {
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
