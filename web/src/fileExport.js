import { isNativeApp } from './apiBase.js'

// Returns false when the user dismissed the Android save dialog.
export async function saveTextFile(name, mimeType, contents) {
  if (isNativeApp) {
    const { saved } = await window.Capacitor.nativePromise('FileExport', 'save', {
      name,
      mimeType,
      data: contents,
    })
    return saved
  }

  const url = URL.createObjectURL(new Blob([contents], { type: mimeType }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  return true
}
