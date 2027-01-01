import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'

const require = createRequire(import.meta.url)
const React = require('react')
const { renderToString } = require('react-dom/server')
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href)
const react = (await import(pathToFileURL(require.resolve('@vitejs/plugin-react')).href)).default
const webRoot = fileURLToPath(new URL('../', import.meta.url))
const noop = () => {}

async function renderPanel(native) {
  globalThis.window = {
    location: { origin: 'https://maps.example.test' },
    ...(native ? { Capacitor: { isNativePlatform: () => true } } : {}),
  }
  globalThis.localStorage = {
    getItem: (key) =>
      native && key === 'trace-server-url' ? 'https://maps.example.test' : null,
    setItem() {},
    removeItem() {},
  }

  const vite = await createServer({
    root: webRoot,
    configFile: false,
    plugins: [react()],
    appType: 'custom',
    logLevel: 'silent',
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true },
  })
  try {
    const { default: MagicLinkPanel } = await vite.ssrLoadModule(
      '/src/MagicLinkPanel.jsx',
    )
    return renderToString(
      React.createElement(MagicLinkPanel, {
        isOpen: true,
        links: [
          { id: 'one', name: 'One', token: 'a'.repeat(43), hikeIds: [] },
          { id: 'two', name: 'Two', token: 'b'.repeat(43), hikeIds: [] },
        ],
        tracks: [],
        onClose: noop,
        onDelete: noop,
        onCenterHike: noop,
        onReorderHikes: noop,
        onOpenLink: noop,
        focus: null,
      }),
    )
  } finally {
    await vite.close()
  }
}

function assertCopyControls(html) {
  for (const name of ['One', 'Two']) {
    assert.match(html, new RegExp(`aria-label="Copier le lien ${name}"`))
    assert.match(html, new RegExp(`aria-label="Ouvrir le lien ${name}"`))
  }
  assert.doesNotMatch(html, /Régénérer/)
  assert.doesNotMatch(html, /jeton masqué/)
  assert.doesNotMatch(html, /à copier avant rechargement/)
  assert.doesNotMatch(html, /magic-link-token-notice/)
  assert.doesNotMatch(html, /undefined/)
}

test('renders Copy/Open for decrypted listings on web and native', async (t) => {
  await t.test('web', async () => {
    const html = await renderPanel(false)
    assertCopyControls(html)
    assert.ok(html.includes(`/share/${'a'.repeat(43)}`))
    assert.ok(html.includes(`/share/${'b'.repeat(43)}`))
  })

  await t.test('native', async () => {
    const html = await renderPanel(true)
    assertCopyControls(html)
    assert.doesNotMatch(html, /href="https:\/\/maps.example.test\/share\//)
  })
})
