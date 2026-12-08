const TOKEN = /^[A-Za-z0-9_-]{43}$/

// Reads a magic link of the form <origin>/share/<token> (or the older ?share=<token>).
export function parseShareUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  const token =
    url.searchParams.get('share') ?? url.pathname.match(/^\/share\/([^/]+)\/?$/)?.[1]
  return token && TOKEN.test(token) ? { token, origin: url.origin } : null
}
