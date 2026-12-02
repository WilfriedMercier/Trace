import { createServer } from 'node:http'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname, relative, resolve, sep } from 'node:path'
import { createAuthApi } from './auth.js'

const port = Number(process.env.PORT || 3000)
const host = process.env.HOST || '127.0.0.1'
const distDirectory = resolve('dist')
const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
}

if (process.env.NODE_ENV && process.env.NODE_ENV !== 'production') {
  throw new Error('Set NODE_ENV=production before starting the production server.')
}

const authApi = createAuthApi({ isProduction: true })

function setStaticSecurityHeaders(res) {
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
}

function serveStatic(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' })
    res.end()
    return
  }

  let pathname
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
  } catch {
    res.writeHead(400)
    res.end()
    return
  }

  const requestedFile = resolve(distDirectory, `.${pathname}`)
  const pathFromDist = relative(distDirectory, requestedFile)
  if (
    pathFromDist === '..' ||
    pathFromDist.startsWith(`..${sep}`) ||
    pathFromDist.startsWith(sep)
  ) {
    res.writeHead(403)
    res.end()
    return
  }

  const filePath =
    existsSync(requestedFile) && statSync(requestedFile).isFile()
      ? requestedFile
      : resolve(distDirectory, 'index.html')
  if (!existsSync(filePath)) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Build the frontend with npm run build before starting the server.')
    return
  }

  setStaticSecurityHeaders(res)
  res.setHeader(
    'Cache-Control',
    filePath.includes(`${sep}assets${sep}`)
      ? 'public, max-age=31536000, immutable'
      : 'no-store',
  )
  res.setHeader(
    'Content-Type',
    mimeTypes[extname(filePath)] || 'application/octet-stream',
  )
  if (req.method === 'HEAD') {
    res.writeHead(200)
    res.end()
    return
  }

  const stream = createReadStream(filePath)
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500)
    res.end()
  })
  stream.pipe(res)
}

const server = createServer((req, res) => {
  setStaticSecurityHeaders(res)
  authApi.handle(req, res, () => serveStatic(req, res))
})

server.listen(port, host, () => {
  console.log(`Trace app listening on ${host}:${port}`)
})

const shutdown = () => {
  server.close(() => {
    authApi.close()
    process.exit(0)
  })
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
