import assert from 'node:assert/strict'
import test from 'node:test'
import { parseShareUrl } from './shareUrl.js'

const token = 'a'.repeat(43)

test('parses path and query magic links', () => {
  assert.deepEqual(parseShareUrl(`https://trace.example/share/${token}`), {
    token,
    origin: 'https://trace.example',
  })
  assert.deepEqual(parseShareUrl(`http://10.0.0.2:3000/?share=${token}`), {
    token,
    origin: 'http://10.0.0.2:3000',
  })
})

test('rejects other urls', () => {
  assert.equal(parseShareUrl('https://trace.example/'), null)
  assert.equal(parseShareUrl('https://trace.example/share/short'), null)
  assert.equal(parseShareUrl('not a url'), null)
})
