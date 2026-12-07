import assert from 'node:assert/strict'
import { test } from 'node:test'
import 'fake-indexeddb/auto'
import { clearDrawingDraft, loadDrawingDraft, saveDrawingDraft } from './drawingDraft.js'

test('preserves a pending drawing and orders writes and discard', async () => {
  const draft = {
    points: [[2, 48], [3, 49]],
    route: [],
    modes: ['road', 'road'],
    mode: 'road',
    undo: [{ points: [[2, 48]], route: [[2, 48]], modes: ['road'] }],
    redo: [],
    pending: true,
    error: '',
  }
  await saveDrawingDraft(draft)
  assert.deepEqual(await loadDrawingDraft(), draft)
  await Promise.all([
    saveDrawingDraft({ ...draft, pending: false }),
    clearDrawingDraft(),
  ])
  assert.equal(await loadDrawingDraft(), undefined)
})
