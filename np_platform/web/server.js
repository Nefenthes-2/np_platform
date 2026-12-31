import { createServer } from 'node:http'
import { lifecycle } from './lifecycle.js'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { limits, readJSON } from '../packages/project/index.js'
import { loopback } from './table.js'
import { mediaRequest, mediaType, mediaVersion, sha256, encodeMedia, decodeMedia } from './media.js'
import { sourceType, sourceLimit, decodeImport, verifyPlainImport } from './import-media.js'
import { library } from '../desktop/catalog.js'

const files = new Set([
  '/web/app.js', '/web/bridge.js', '/web/controls.js', '/web/recovery.js', '/web/recovery.css', '/web/style.css',
  '/web/media.js', '/web/media-client.js', '/web/import-media.js',
  '/desktop/blank-dialog.js', '/desktop/blank-dialog.css', '/desktop/launch-icons.js', '/desktop/escape.js', '/desktop/hints.js',
  '/desktop/mark.svg', '/desktop/theme.css', '/desktop/library.css', '/desktop/library.js', '/desktop/catalog.js',
  '/desktop/panels.css', '/desktop/question.js', '/desktop/sound.js', '/desktop/sound-set.js',
  '/desktop/music-transfer.js', '/desktop/sound.css', '/packages/runner/src/music-format.js',
  '/packages/runner/src/picture-ids.js',
  ...['preferences', 'catalog', 'terrain'].map(part => '/packages/runner/ui/palette-' + part + '.js'),
  '/packages/runner/view.js', '/packages/runner/style.css',
  '/packages/runner/locale.js', '/packages/shared/wording.js', '/packages/shared/zone-layers.js', '/packages/shared/map-fit.js',
  '/packages/shared/blank-en.js', '/packages/shared/library-en.js', '/packages/shared/appearance.js',
  '/packages/shared/generator-en.js',
  ...['number-edit', 'npc-names', 'inline-name'].map(name => '/packages/shared/' + name + '.js'),
  ...['editor-speed', 'personal-map', 'quick-access', 'modifiers', 'table-status'].map(name => '/packages/runner/locales/' + name + '.js'),
  ...['map-notes', 'focus-mode', 'command-search', 'modifiers', 'table-status'].flatMap(name => [
    '/packages/runner/ui/' + name + '.js', '/packages/runner/ui/' + name + '.css',
  ]),
  ...['favorites', 'map-notes-store', 'next-turn', 'table-ping'].map(name => '/packages/runner/ui/' + name + '.js'),
  ...['en', 'portal', 'action-access', 'platform', 'blank', 'dialogs', 'play', 'sound', 'palette', 'generator', 'web', 'preferences', 'library', 'table', 'files'].map(name => '/packages/runner/locales/' + name + '.js'),
  '/packages/runner/ui/paper-board.js', '/packages/runner/ui/import-fields.js',
  ...['forms','model','catalog','access','number','names','rename'].map(part => '/packages/runner/ui/workshop-' + part + '.js'),
  ...['room-files', 'pack-dialogs', 'session-dialogs', 'room-hub', 'paper', 'portal-vote', 'turn-feedback', 'player-view', 'map-layers', 'workshop', 'imports'].flatMap(name => [
    '/packages/runner/ui/' + name + '.js', '/packages/runner/ui/' + name + '.css',
    '/packages/runner/locales/' + name + '.js',
  ]),
  '/packages/runner/ui/preferences.js', '/packages/runner/ui/preferences.css',
  '/packages/runner/ui/context-create.js', '/packages/runner/ui/world-strokes.js', '/packages/runner/ui/world-palette.js', '/packages/runner/ui/world-tools.js', '/packages/runner/ui/world-palette.css',
  '/packages/runner/ui/layout.js', '/packages/runner/ui/panels.js', '/packages/runner/ui/layout.css',
  '/packages/runner/ui/ink.js', '/packages/runner/ui/ink.css', '/packages/runner/ui/brush.js',
  '/packages/runner/ui/cell-labels.js', '/packages/runner/ui/terrain.js',
  '/packages/project/generators.js', '/packages/project/src/checks.js',
  '/packages/shared/generator-editor.js', '/packages/shared/generator-editor.css',
  '/packages/shared/generator-model.js', '/packages/shared/generator-preview.js', '/packages/shared/game-symbols.js',
  '/packages/engine/vision.js', '/packages/engine/grid.js', '/packages/engine/wilderness.js', '/packages/engine/generator-placement.js',
  '/packages/runner/ui/excursion.js', '/packages/runner/ui/excursion.css',
  '/packages/runner/src/sketches.js',
  ...['action-access.js', 'entity-preview.js', 'actions.js', 'bindings.js', 'board.js', 'camera.js', 'chart.svg', 'clock.js', 'context.js', 'descriptions.js', 'dialogs.js', 'editions.js', 'floating.js', 'journal.js', 'parameters.js', 'rulings.js', 'sheets.js', 'sidebar.js', 'turns.js', 'travel-log.js', 'widgets.js']
    .map(file => '/packages/runner/ui/' + file),
  ...library.map(story => '/examples/art/' + story.cover),
])
const content = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.html': 'text/html' }
const uploads = new Set(['blankFile', 'generatorImport', 'npprj', 'json', 'npscript', 'restore', 'editionProject', 'editionJSON', 'editionScript'])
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

// Never queue the whole file on a slow connection. Recheck grants between
// writes, including the first one after backpressure or a new document.
function sendMedia(res, bytes, mime, hash, allowed) {
  if (res.destroyed || res.writableEnded) return
  if (!allowed()) return send(res, 403, { error: 'Доступ к изображению изменился.' })
  res.writeHead(200, { ...policies, 'Content-Type': mime, 'Content-Length': bytes.length, 'X-NP-SHA256': hash })
  let offset = 0
  function write() {
    if (res.destroyed || res.writableEnded) return
    if (!allowed()) return res.destroy()
    const part = bytes.subarray(offset, offset + 64 * 1024)
    offset += part.length
    if (offset === bytes.length) return res.end(part)
    if (res.write(part)) setImmediate(write)
    else res.once('drain', () => setImmediate(write))
  }
  write()
}

async function bodyOf(req, limit, allowed) {
  if (Number(req.headers['content-length']) > limit) throw Error('Размер запроса превышает лимит.')
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    if (allowed && !allowed()) throw Object.assign(Error('Доступ к шаблонам изменился.'), { status: 403 })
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
  idleMs = 30000, heartbeatMs = 25000, background = false, saveBackground = () => {}, backups, storageRoot,
} = {}) {
  let origin, host, stopping = false, complete
  const finished = new Promise(resolve => { complete = resolve })
  let pendingPolls = 0, lastInput = 0
  const life = lifecycle({ desktopPort, returnWindowMs, idleMs, heartbeatMs, background, backups, storageRoot, saveBackground, stop: close })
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
    res.setHeader('X-NP-Media', mediaVersion)
    const framed = mediaRequest(method)
    const generator = framed || method === 'generatorImport'
    const exchange = method === 'exchange'
    const block = exchange && req.headers['content-type'] === binary
    const upload = uploads.has(method)
    const source = upload && req.headers['content-type'] === sourceType
    const media = generator || method === 'image' || exchange || source
    if ((media || req.headers['x-np-media'] !== undefined) && req.headers['x-np-media'] !== mediaVersion)
      return send(res, 415, { error: 'Обновите NP Runner Web для двоичной передачи изображений.' })
    if ((!source && req.headers['content-type'] !== (framed ? mediaType : upload || block ? binary : json)) ||
        (media || upload) && req.headers['content-encoding'])
      return send(res, 415, { error: 'Неверный формат запроса.' })
    if (stopping) return send(res, 200, { stopped: true })
    const token = req.headers['x-np-session']
    const tab = tabs.get(token)
    const page = tab?.page
    if (!tab && (token || method !== 'start'))
      return send(res, 410, { error: 'Сеанс вкладки завершён. Откройте библиотеку заново.' })
    const document = req.headers['x-np-page']
    const before = req.headers['x-np-before']
    const currentPage = () => !stopping && tabs.get(token) === tab && !tab.detached && !tab.finalizing &&
      tab.page === page && document === String(page)
    const generatorAccess = () => currentPage() && tab.table.canReadGenerators(before)
    if (media && !currentPage()) return send(res, 410, { error: 'Сеанс документа завершён.' })
    if (generator && !generatorAccess()) return send(res, 403, { error: 'Только для ведущего.' })
    const limit = block ? 48 * 1024 : source ? sourceLimit : upload || generator ? limits.fileBytes : 128 * 1024
    const data = await bodyOf(req, limit, generator && generatorAccess)
    if ((generator || source || block || upload && req.headers['x-np-sha256'] !== undefined) &&
        (Number(req.headers['content-length']) !== data.length || req.headers['x-np-sha256'] !== await sha256(data)))
      return send(res, 400, { error: generator ? 'Данные шаблона изменились при передаче.' : 'Файл изменился при передаче.' })
    const known = method === 'generators' ? new Set() : undefined
    let arg = block ? null : framed ? await decodeMedia(method, data, readJSON, known)
      : source ? Buffer.from(await decodeImport(data, readJSON))
      : upload ? verifyPlainImport(data) : readJSON(data.toString('utf8'))
    if (generator && !generatorAccess()) return send(res, 403, { error: 'Только для ведущего.' })
    if (block) {
      // Only a fixed metadata envelope crosses in headers. The body is a
      // single contiguous byte range, checked against its announced digest.
      const fields = readJSON(decodeURIComponent(req.headers['x-np-upload'] ?? ''))
      const { id, offset, sessionId } = fields ?? {}
      if (!data.length || typeof sessionId !== 'string' || typeof id !== 'string' ||
          !Number.isSafeInteger(offset) || offset < 0 || Object.keys(fields).length !== 3)
        return send(res, 400, { error: 'Неверные параметры передачи файла.' })
      arg = { op: 'upload.chunk', sessionId, payload: { id, offset, data } }
    } else if (exchange && arg?.op === 'upload.chunk') {
      return send(res, 415, { error: 'Файл нужно передавать двоичными блоками.' })
    }
    if (method === 'blankFile') {
      const ext = req.headers['x-np-rules']
      if (!['npprj', 'npscript', 'json'].includes(ext) || !req.headers['x-np-sha256'])
        return send(res, 400, { error: 'Выберите файл проекта или правил.' })
      const options = readJSON(decodeURIComponent(req.headers['x-np-blank'] ?? ''))
      arg = { ext, bytes: arg, options }
    }
    if ((method === 'dispatch' || method === 'check') && arg?.assets !== undefined)
      return send(res, 415, { error: 'Изображения вылазки передаются отдельно от игровых команд.' })
    const art = Number(req.headers['x-np-art'])
    if (stopping) return send(res, 200, { stopped: true })
    if (method === 'start') {
      const start = life.start(token, arg)
      if (arg?.watch && !req.headers['x-np-media'])
        start.status.message = 'Для показа изображений обновите NP Runner Web.'
      return send(res, 200, start)
    }

    // A previous document's delayed pagehide must not close a reloaded table.
    if (method === 'detach') {
      if (arg?.page === tab.page) life.detach(token, tab)
      return send(res, 200, { ok: true })
    }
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
    if (method === 'image') {
      // The next TLS picture set may arrive before the browser sees its
      // notification. Retire that request without showing a permissions
      // error or testing whether its ID is still visible to the new seat.
      if (Number.isSafeInteger(arg?.art) && arg.art >= 0 && arg.art < table.art)
        return send(res, 410, { error: 'Список изображений уже обновлён.' })
      const image = table.readImage(arg)
      if (!image || req.headers['x-np-art'] !== undefined && arg.art !== art)
        return send(res, 403, { error: 'Изображение недоступно.' })
      return sendMedia(res, image.data, image.mime, arg.sha256, () => currentPage() && table.art === arg.art)
    }
    if (method === 'save' || method === 'project') {
      const bytes = method === 'save' ? table.download(before) : table.project(before)
      const { editionId, viewer } = table
      // An accepted command can advance the table during a large download.
      // Keep that coherent snapshot, but never finish it for a new document
      // or a different session, owner or role.
      const permitted = () => !stopping && tabs.get(token) === tab && tab.page === page &&
        !tab.detached && !tab.finalizing && table.canSave && viewer === table.viewer
      const hash = await sha256(bytes)
      if (!permitted()) return send(res, 403, { error: 'Доступ к материалам изменился.' })
      res.setHeader('X-NP-Edition', editionId)
      res.setHeader('Content-Disposition', 'attachment; filename="NP-' + editionId +
        (method === 'save' ? '.npsave"' : '.npprj"'))
      return sendMedia(res, bytes, binary, hash, permitted)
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
    const viewer = exchange ? table.viewer : undefined
    const allowed = () => currentPage() && viewer === table.viewer
    if (exchange && !allowed()) return send(res, 410, { error: 'Сеанс документа завершён.' })
    let result
    tab.pending++
    try { result = await table.call(method, arg, before) }
    finally {
      tab.pending--
      if (tab.detached) life.reconsider()
    }
    if (exchange) {
      // A confirmed change of session returns just an acknowledgement.
      const replaced = ['move.receive', 'packs.confirm', 'packs.answer', 'workshop.apply'].includes(arg?.op)
      if (!currentPage() || (!replaced && !allowed()))
        return send(res, 410, { error: 'Сеанс документа завершён.' })
      if (block) return send(res, 200, { result })
      if (arg?.op === 'music.chunk') {
        const { data: bytes, offset, done } = result ?? {}
        if (!(bytes instanceof Uint8Array) || bytes.length < 1 || bytes.length > 48 * 1024 ||
            offset !== arg.payload?.offset + bytes.length || typeof done !== 'boolean')
          throw Error('Неверные параметры передачи файла.')
        const hash = await sha256(bytes)
        if (!allowed()) return send(res, 403, { error: 'Доступ к материалам изменился.' })
        res.setHeader('X-NP-Offset', String(offset))
        res.setHeader('X-NP-Done', done ? '1' : '0')
        return sendMedia(res, bytes, binary, hash, allowed)
      }
      if (arg?.op === 'copy.receive' || arg?.op === 'changes.export') {
        if (!Buffer.isBuffer(result?.bytes)) throw Error('Нет файла для передачи.')
        const hash = await sha256(result.bytes)
        if (!allowed()) return send(res, 403, { error: 'Доступ к материалам изменился.' })
        res.setHeader('X-NP-Name', encodeURIComponent(result.name))
        return sendMedia(res, result.bytes, binary, hash, allowed)
      }
    }
    if (generator && method !== 'detour') {
      if (!generatorAccess()) return send(res, 403, { error: 'Только для ведущего.' })
      const bytes = method === 'generatorExport' ? await encodeMedia('npgen', result) :
        await encodeMedia('result', { result, ...table.snapshot(art) }, known)
      return sendMedia(res, bytes, mediaType, await sha256(bytes), generatorAccess)
    }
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
