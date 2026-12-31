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
  /^\/packages\/project\/(?:generators|blank-type|src\/checks)\.js$/,
  /^\/packages\/engine\/(?:vision|grid|wilderness|generator-placement)\.js$/,
  /^\/desktop\/(?:shell\.js|top-bar\.(?:css|js)|blank-dialog\.(?:css|js)|launch-icons\.js|escape\.js|hints\.js|question\.js|library\.js|catalog\.js|panels\.css|theme\.css|library\.css|mark\.svg)$/,
  /^\/packages\/shared\/(?:(?:game-symbols|zone-layers|map-fit|number-edit|npc-names|inline-name|portal-network|blank-en|library-en|generator-en|appearance)\.js|entity-(?:group|access)\.js|wording\.js|generator-(?:editor\.css|(?:editor|model|preview)\.js))$/,
]
const makerScreens = [
  /^\/desktop\/(?:maker\.html|maker-app\.js|maker-layout\.(?:css|js)|maker-docks\.js|maker-profile\.(?:css|js)|maker-preferences\.js|maker-english(?:-guide)?\.js)$/,
  /^\/packages\/maker\/(?:[\w-]+\.js|(?:style|resources|packs|inspector|fragments|calibration|entity-library|portal-graph|access|structured-value|trial-details|quick-test|(?:status|formula|effect|function)-dialog)\.css)$/,
]
const runnerScreens = [
  /^\/web\/(?:import-media|media)\.js$/,
  /^\/desktop\/(?:index\.html|app\.js|sound(?:-set)?\.js|sound\.css|music-transfer\.js)$/,
  /^\/packages\/runner\/(?:(?:view|locale|locales\/[\w-]+)\.js|style\.css|ui\/[\w-]+\.(?:js|svg))$/,
  /^\/packages\/runner\/(?:ui\/(?:ink|layout|turn-feedback|player-view|map-notes|focus-mode|command-search|modifiers|table-status|map-layers|excursion|preferences|world-palette|room-files|room-hub|paper|portal-vote|workshop|imports|session-dialogs|pack-dialogs)\.css|src\/(?:sketches|music-format|picture-ids)\.js)$/,
]

export const platformHome = 'np://desktop/desktop/platform.html'
const platformScreens = [
  /^\/desktop\/(?:platform\.(?:html|css|js)|shore\.svg|platform-maker\.js)$/,
  ...makerScreens, ...runnerScreens,
]
// The integrated desktop can load the three public renderer trees. Only
// a verified frame of the matching component gets that component's IPC.
export const platformPage = request => resource(request, platformScreens)

export const makerHome = 'np://desktop/desktop/maker.html'
export const makerPage = request => resource(request, makerScreens)
export const page = request => resource(request, runnerScreens)

async function resource(request, component) {
  const url = new URL(request.url)
  if (url.protocol !== 'np:' || url.host !== 'desktop' || request.method !== 'GET' ||
      url.username || url.password || !(covers.has(url.pathname) || screens.some(route => route.test(url.pathname)) ||
      component.some(route => route.test(url.pathname))))
    return new Response('Not found', { status: 404 })
  const file = new URL('..' + url.pathname, import.meta.url)
  try {
    // The two products share the same markup, with separate entry modules.
    const bytes = await readFile(file)
    const body = component === platformScreens && url.href === makerHome
      ? bytes.toString('utf8').replace('src="./maker-app.js"', 'src="./platform-maker.js"')
      : bytes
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
