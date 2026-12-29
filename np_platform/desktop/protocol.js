import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { library } from './catalog.js'

export const home = 'np://desktop/desktop/index.html'
const types = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'], ['.svg', 'image/svg+xml'], ['.png', 'image/png'],
])
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src blob:; font-src 'self'; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'"
const covers = new Set(library.map(({ cover }) => '/examples/art/' + cover))
const screens = [
  /^\/packages\/project\/(?:generators|src\/checks)\.js$/,
  /^\/packages\/engine\/(?:vision|grid|wilderness|generator-placement)\.js$/,
  /^\/desktop\/(?:index\.html|app\.js|question\.js|sound(?:-set)?\.js|library\.js|catalog\.js|panels\.css|theme\.css|library\.css|mark\.svg)$/,
  /^\/packages\/shared\/(?:game-symbols\.js|generator-(?:editor\.css|(?:editor|model|preview)\.js))$/,
  /^\/packages\/maker\/(?:[\w-]+\.js|(?:style|structured-value|trial-details|(?:status|formula|effect|function)-dialog)\.css)$/,
  /^\/packages\/runner\/(?:view\.js|style\.css|ui\/[\w-]+\.(?:js|svg))$/,
  /^\/packages\/runner\/(?:ui\/(?:ink|layout|excursion)\.css|src\/sketches\.js)$/,
]

export async function page(request) {
  const url = new URL(request.url)
  if (url.protocol !== 'np:' || url.host !== 'desktop' || request.method !== 'GET' ||
      url.username || url.password || !(covers.has(url.pathname) || screens.some(route => route.test(url.pathname))))
    return new Response('Not found', { status: 404 })
  const file = new URL('..' + url.pathname, import.meta.url)
  try {
    const body = await readFile(file)
    return new Response(body, {
      headers: {
        'Content-Type': types.get(extname(url.pathname)),
        'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch {
    return new Response('Not found', { status: 404 })
  }
}
