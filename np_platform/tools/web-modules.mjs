// Check the static module graph over HTTP, including the server's allowlist.
// The application uses local, statically declared ES modules with no bundler.
export async function checkWebModules(address) {
  const root = new URL(address)
  const pending = new Set(['/web/app.js'])
  for (const path of pending) {
    const url = new URL(path, root)
    const response = await fetch(url, { redirect: 'error' })
    if (!response.ok || !response.headers.get('content-type')?.includes('javascript'))
      throw Error('Cannot load Runner module ' + path + ' · HTTP ' + response.status)
    const source = await response.text()
    const imports = /^\s*(?:import|export)\s+(?:[^'";]*?\bfrom\s*)?['"]([^'"]+)['"]/gm
    for (const [, specifier] of source.matchAll(imports)) {
      const file = new URL(specifier, url)
      if (file.origin !== root.origin || !specifier.startsWith('.') && !specifier.startsWith('/'))
        throw Error('Expected local browser module in ' + path)
      pending.add(file.pathname)
    }
  }
  return pending
}
