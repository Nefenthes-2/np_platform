import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { limits, readJSON } from '../packages/project/index.js'
import { browserTable, loopback } from './table.js'
import { library } from '../desktop/catalog.js'

const files = new Set([
  '/web/app.js', '/web/bridge.js', '/web/style.css',
  '/desktop/mark.svg', '/desktop/theme.css', '/desktop/library.css', '/desktop/library.js', '/desktop/catalog.js',
  '/desktop/panels.css', '/desktop/question.js', '/desktop/sound.js', '/desktop/sound-set.js',
  '/packages/runner/view.js', '/packages/runner/style.css',
  '/packages/runner/ui/layout.js', '/packages/runner/ui/panels.js', '/packages/runner/ui/layout.css',
  '/packages/runner/ui/ink.js', '/packages/runner/ui/ink.css', '/packages/runner/ui/brush.js',
  '/packages/runner/ui/cell-labels.js', '/packages/runner/ui/terrain.js',
  '/packages/project/generators.js', '/packages/project/src/checks.js',
  '/packages/maker/generator-editor.js', '/packages/maker/generator-editor.css',
  '/packages/maker/generator-model.js', '/packages/maker/generator-preview.js', '/packages/maker/game-symbols.js',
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
export async function serveRunner({ port = 0, desktopPort = 47821, returnWindowMs = 20000 } = {}) {
  const tabs = new Map()
  let origin, host
  let pendingPolls = 0, lastInput = 0
  const canJoin = number => number === desktopPort || [...tabs.values()].some(t => t.table.port === number)
  function release(id) {
    const tab = tabs.get(id)
    if (!tab) return
    clearTimeout(tab.expire)
    tabs.delete(id)
    tab.table.close()
  }
  function sweep() {
    const now = Date.now()
    for (const [id, tab] of tabs) {
      const idle = tab.table.active ? 2 * 60 * 60 * 1000 : 2 * 60 * 1000
      if (now - tab.seen >= idle) release(id)
    }
  }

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
    let token = req.headers['x-np-session']
    let tab = tabs.get(token)
    if (!tab && (token || method !== 'start'))
      return send(res, 410, { error: 'Сеанс вкладки завершён. Откройте библиотеку заново.' })
    const generator = ['generators', 'generatorImport', 'generatorExport', 'detour'].includes(method)
    if (generator && tab.joinPort) return send(res, 403, { error: 'Только для ведущего.' })
    const data = await bodyOf(req, upload || generator ? limits.fileBytes : 128 * 1024)
    const arg = upload ? data : readJSON(data.toString('utf8'))
    const art = Number(req.headers['x-np-art'])
    if (method === 'start') {
      const joinPort = arg?.joinPort ?? null
      if (joinPort !== null && (!Number.isInteger(joinPort) || joinPort < 1024 || joinPort > 65535))
        throw Error('Неверная ссылка для входа.')
      if (tab && tab.joinPort !== joinPort) throw Error('Приглашение относится к другой вкладке.')
      if (!tab) {
        sweep()
        if (tabs.size >= 32) throw Error('Слишком много открытых столов. Закройте лишние вкладки и подождите.')
        token = randomBytes(32).toString('hex')
        tab = { joinPort, page: 0, table: browserTable({ joinPort, canJoin }) }
        tabs.set(token, tab)
      }
      clearTimeout(tab.expire)
      tab.seen = Date.now()
      return send(res, 200, { token, page: ++tab.page, ...tab.table.snapshot() })
    }

    // A previous document's delayed pagehide must not close a reloaded table.
    if (method === 'detach') {
      if (arg?.page === tab.page && tabs.get(token) === tab) {
        clearTimeout(tab.expire)
        tab.expire = setTimeout(() => release(token), returnWindowMs)
        tab.expire.unref()
      }
      return send(res, 200, { ok: true })
    }
    tab.seen = Date.now()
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
      res.once('close', () => controller.abort())
      // One GM and five players in the same profile can occupy every HTTP/1.1
      // connection with long polls. Free a slot regularly for check/dispatch.
      // Keep ordinary tables quiet, and slow down the extra poll when idle.
      const regular = tabs.size > 3 ? 900 : 9000
      const ms = pendingPolls < 5 ? regular : tab.seen - lastInput < 1500 ? 32 : 150
      pendingPolls++
      try { await table.wait(arg?.since, controller.signal, ms) }
      finally { pendingPolls-- }
      if (!res.destroyed) send(res, 200, arg?.since === table.seq ? { seq: table.seq } : table.snapshot(art))
      return
    }
    if (method === 'status') return send(res, 200, table.snapshot(art))
    const result = await table.call(method, arg, before)
    if (method === 'generatorExport') return send(res, 200, result, binary)
    const packet = method === 'check' ? { result } : { result, ...table.snapshot(art) }
    return send(res, 200, packet)
  }

  const server = createServer({ headersTimeout: 10000, requestTimeout: 60000 }, (req, res) => {
    handle(req, res).catch(error => {
      if (res.headersSent || res.destroyed) return
      req.resume()
      send(res, 400, { error: error.message || 'Ошибка запроса.' })
    })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, loopback, () => {
      server.off('error', reject)
      host = loopback + ':' + server.address().port
      origin = 'http://' + host
      resolve()
    })
  })
  const interval = setInterval(sweep, 30000)
  interval.unref()
  return {
    url: origin + '/',
    close() {
      clearInterval(interval)
      const closing = new Promise(resolve => server.close(resolve))
      server.closeAllConnections()
      for (const id of tabs.keys()) release(id)
      return closing
    },
  }
}
