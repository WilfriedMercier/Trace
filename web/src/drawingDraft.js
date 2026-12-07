const DB_NAME = 'trace-drawing-draft'
const STORE = 'draft'
const KEY = 'current'

let databasePromise
let queue = Promise.resolve()

function openDatabase() {
  databasePromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return databasePromise
}

function run(mode, operation) {
  const task = queue.then(async () => {
    const database = await openDatabase()
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode)
      const request = operation(transaction.objectStore(STORE))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  })
  queue = task.catch(() => {})
  return task
}

export const loadDrawingDraft = () => run('readonly', (store) => store.get(KEY))
export const saveDrawingDraft = (draft) =>
  run('readwrite', (store) => store.put(draft, KEY))
export const clearDrawingDraft = () =>
  run('readwrite', (store) => store.delete(KEY))
