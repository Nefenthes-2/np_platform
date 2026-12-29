import { createServer } from 'node:http'
import { lifecycle } from './lifecycle.js'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { limits, readJSON } from '../packages/project/index.js'
import { loopback } from './table.js'
import { library } from '../desktop/catalog.js'

const files = new Set([
  '/web/app.js', '/web/bridge.js', '/web/controls.js', '/web/recovery.js', '/web/recovery.css', '/web/style.css',
  '/desktop/mark.svg', '/desktop/theme.css', '/desktop/library.css', '/desktop/library.js', '/desktop/catalog.js',
  '/desktop/panels.css', '/desktop/question.js', '/desktop/sound.js', '/desktop/sound-set.js',
  '/packages/runner/view.js', '/packages/runner/style.css',
  '/packages/runner/locale.js', '/packages/shared/wording.js',
  ...['en', 'dialogs', 'play', 'palette', 'generator', 'web', 'preferences', 'library', 'table', 'files'].map(name => '/packages/runner/locales/' + name + '.js'),
  '/packages/runner/ui/preferences.js', '/packages/runner/ui/preferences.css',
  '/packages/runner/ui/world-strokes.js', '/packages/runner/ui/world-palette.js', '/packages/runner/ui/world-tools.js', '/packages/runner/ui/world-palette.css',
  '/packages/runner/ui/layout.js', '/packages/runner/ui/panels.js', '/packages/runner/ui/layout.css',
  '/packages/runner/ui/ink.js', '/packages/runner/ui/ink.css', '/packages/runner/ui/brush.js',
  '/packages/runner/ui/cell-labels.js', '/packages/runner/ui/terrain.js',
  '/packages/project/generators.js', '/packages/project/src/checks.js',
  '/packages/shared/generator-editor.js', '/packages/shared/generator-editor.css',
  '/packages/shared/generator-model.js', '/packages/shared/generator-preview.js', '/packages/shared/game-symbols.js',
  '/packages/engine/vision.js', '/packages/engine/grid.js', '/packages/engine/wilderness.js', '/packages/engine/generator-placement.js',
  '/packages/runner/ui/excursion.js', '/packages/runner/ui/excursion.css',
  '/packages/runner/src/sketches.js',
  ...['actions.js', 'bindings.js', 'board.js', 'camera.js', 'chart.svg', 'clock.js', 'context.js', 'descriptions.js', 'dialogs.js', 'editions.js', 'floating.js', 'journal.js', 'parameters.js', 'rulings.js', 'sheets.js', 'sidebar.js', 'turns.js', 'travel-log.js', 'widgets.js']
    .map(file => '/packages/runner/ui/' + file),
  ...library.map(story => '/examples/art/' + story.cover),
])
const content = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.html': 'text/html' }
const uploads = new Set(['generatorImport', 'npprj', 'json', 'npscript', 'restore', 'editionProject', 'editionJSON', 'editionScript'])
const json = 'application/json'
const binary = 'application/octet-stream'
const policies = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
}

function send(res, code, data, type = json) {
  if (res.destroyed || res.writableEnded) return
  const body = type === json ? Buffer.from(JSON.stringify(data)) : data
  const charset = type.startsWith('text/') || type === json ? '; charset=utf-8' : ''
  res.writeHead(code, { ...policies, 'Content-Type': type + charset, 'Content-Length': body.length })
  res.end(body)
}

async function bodyOf(req, limit) {
  if (Number(req.headers['content-length']) > limit) throw Error('Размер запроса превышает лимит.')
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    if (length > limit) throw Error('Размер запроса превышает лимит.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, length)
}

async function staticPage(path, res) {
  const name = path === '/' ? '/web/index.html' : path
  if (path !== '/' && !files.has(path)) return send(res, 404, { error: 'Нет такой страницы.' })
  try {
    const data = await readFile(new URL('..' + name, import.meta.url))
    send(res, 200, data, content[extname(name)])
  } catch { send(res, 404, { error: 'Файл приложения не найден.' }) }
}

// All browser traffic stays on this computer. There is deliberately no "listen on all" option.
export async function serveRunner({
  port = 0, desktopPort = 47821, returnWindowMs = 20000,
  idleMs = 30000, heartbeatMs = 25000, background = false, saveBackground = () => {}, backups,
} = {}) {
  let origin, host, stopping = false, complete
  const finished = new Promise(resolve => { complete = resolve })
  let pendingPolls = 0, lastInput = 0
  const life = lifecycle({ desktopPort, returnWindowMs, idleMs, heartbeatMs, background, backups, saveBackground, stop: close })
  const { tabs } = life

  async function handle(req, res) {
    if (!host || req.headers.host !== host || !req.url?.startsWith('/') || req.url.startsWith('//'))
      return send(res, 403, { error: 'Нужен локальный адрес NP Runner.' })
    const path = req.url.split('?', 1)[0]
    if (req.method === 'GET') return staticPage(path, res)
    if (req.method !== 'POST' || req.headers.origin !== origin || req.headers['x-np-client'] !== 'runner-v1')
      return send(res, 403, { error: 'Откройте NP Runner через локальную ссылку.' })
    const method = /^\/api\/([a-zA-Z]+)$/.exec(path)?.[1]
    if (!method) return send(res, 404, { error: 'Неизвестный адрес.' })
    const upload = uploads.has(method)
    if (req.headers['content-type'] !== (upload ? binary : json))
      return send(res, 415, { error: 'Неверный формат запроса.' })
    if (stopping) return send(res, 200, { stopped: true })
    const token = req.headers['x-np-session']
    const tab = tabs.get(token)
    const page = tab?.page
    if (!tab && (token || method !== 'start'))
      return send(res, 410, { error: 'Сеанс вкладки завершён. Откройте библиотеку заново.' })
    const generator = ['generators', 'generatorImport', 'generatorExport', 'detour'].includes(method)
    if (generator && tab.joinPort) return send(res, 403, { error: 'Только для ведущего.' })
    const data = await bodyOf(req, upload || generator ? limits.fileBytes : 128 * 1024)
    const arg = upload ? data : readJSON(data.toString('utf8'))
    const art = Number(req.headers['x-np-art'])
    if (stopping) return send(res, 200, { stopped: true })
    if (method === 'start') return send(res, 200, life.start(token, arg))

    // A previous document's delayed pagehide must not close a reloaded table.
    if (method === 'detach') {
      if (arg?.page === tab.page) life.detach(token, tab)
      return send(res, 200, { ok: true })
    }
    const document = req.headers['x-np-page']
    if (document && document !== String(page) || !life.touch(token, tab, page))
      return send(res, 410, { error: 'Сеанс вкладки завершён. Откройте библиотеку заново.' })
    if (method === 'backupRestore') life.authorize(tab, arg)
    if (['serverInfo', 'serverBackground', 'serverStop', 'backupList', 'backupPolicy'].includes(method)) {
      const result = await life.manage(tab, method, arg)
      send(res, 200, result)
      if (result.stopped) close(true)
      return
    }
    if (method !== 'sync') lastInput = tab.seen
    const { table } = tab
    const before = req.headers['x-np-before']
    if (method === 'save' || method === 'project') {
      const bytes = method === 'save' ? table.download(before) : table.project(before)
      res.setHeader('X-NP-Edition', table.editionId)
      res.setHeader('Content-Disposition', 'attachment; filename="NP-' + table.editionId +
        (method === 'save' ? '.npsave"' : '.npprj"'))
      return send(res, 200, bytes, binary)
    }
    if (method === 'sync') {
      const controller = new AbortController()
      res.once('close', () => {
        controller.abort()
        // A killed browser may not send pagehide. A new authenticated poll or
        // reload can still cancel the grace period after a broken connection.
        if (tab.watching && !res.writableFinished && page === tab.page && !stopping) life.detach(token, tab, true)
      })
      // One GM and five players in the same profile can occupy every HTTP/1.1
      // connection with long polls. Free a slot regularly for check/dispatch.
      // Keep ordinary tables quiet, and slow down the extra poll when idle.
      const regular = Math.min(tabs.size > 3 ? 900 : 9000, Math.ceil(heartbeatMs / 3))
      const ms = pendingPolls < 5 ? regular : tab.seen - lastInput < 1500 ? 32 : 150
      pendingPolls++
      try { await table.wait(arg?.since, controller.signal, ms) }
      finally { pendingPolls-- }
      if (stopping) return send(res, 200, { stopped: true })
      if (tabs.get(token) !== tab || tab.page !== page || tab.detached)
        return send(res, 410, { error: 'Сеанс документа завершён.' })
      if (!res.destroyed) send(res, 200, arg?.since === table.seq ? { seq: table.seq } : table.snapshot(art))
      return
    }
    if (method === 'status') return send(res, 200, table.snapshot(art))
    let result
    tab.pending++
    try { result = await table.call(method, arg, before) }
    finally {
      tab.pending--
      if (tab.detached) life.reconsider()
    }
    if (method === 'generatorExport') return send(res, 200, result, binary)
    const packet = method === 'check' ? { result } : { result, ...table.snapshot(art) }
    return send(res, 200, packet)
  }

  const server = createServer({ headersTimeout: 10000, requestTimeout: 60000 }, (req, res) => {
    handle(req, res).catch(error => {
      if (res.headersSent || res.destroyed) return
      req.resume()
      send(res, [403, 409, 410].includes(error.status) ? error.status : 400, { error: error.message || 'Ошибка запроса.' })
    })
  })
  function close(archived) {
    if (stopping) return finished
    stopping = true
    const saved = life.close(archived === true).catch(error => console.error(error.message))
    // Resolve outstanding syncs with an explicit end message and let the stop reply
    // drain. An abandoned upload must not keep the local process alive.
    const force = setTimeout(() => server.closeAllConnections(), 1200)
    force.unref()
    server.close(() => {
      clearTimeout(force)
      saved.then(complete)
    })
    return finished
  }
  await new Promise((resolve, reject) => {
    function fail(error) { life.close(); reject(error) }
    server.once('error', fail)
    server.listen(port, loopback, () => {
      server.off('error', fail)
      host = loopback + ':' + server.address().port
      origin = 'http://' + host
      resolve()
    })
  })
  return {
    url: origin + '/',
    ownerURL: () => origin + '/#owner=' + life.issue(),
    close: () => close(), finished,
  }
}
