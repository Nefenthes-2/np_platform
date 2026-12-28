// Check the static module graph over HTTP, including the server's allowlist.
// Includes the shared editor loaded on demand when opening a GM template.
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
    const dynamic = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g
    for (const [, specifier] of [...source.matchAll(imports), ...source.matchAll(dynamic)]) {
      const file = new URL(specifier, url)
      if (file.origin !== root.origin || !specifier.startsWith('.') && !specifier.startsWith('/'))
        throw Error('Expected local browser module in ' + path)
      pending.add(file.pathname)
    }
  }
  return pending
}
