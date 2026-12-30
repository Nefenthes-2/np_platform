import { encodeImport, sourceType } from './import-media.js'
import { t } from '../packages/runner/locale.js'
import { mediaLimit, mediaRequest, mediaType, mediaVersion, sha256, encodeMedia, decodeMedia, viewerScope } from './media.js'
import { imageLoader, mediaBytes } from './media-client.js'

// Browser-side replacement for the desktop IPC bridge. The session key stays in this tab.
export async function connect({ change, network, notify, stopped }) {
  // A launch ticket is used once, never saved in history or copied to a room invitation.
  const ticket = /^#owner=([a-f0-9]{64})$/.exec(location.hash)?.[1]
  if (ticket) history.replaceState(null, '', location.pathname + location.search)
  const invite = new URL(location.href).searchParams.get('join')
  const joinPort = invite == null ? null : Number(invite)
  if (invite != null && (!/^\d+$/.test(invite) || joinPort < 1024 || joinPort > 65535))
    throw Error(t('Проверьте ссылку приглашения. Укажите номер порта комнаты.'))
  const key = 'np.runner.' + (joinPort || 'table')
  const nav = performance.getEntriesByType('navigation')[0]
  let token, page, latest, stamp, art = -1, seq = -1, ended = false, leaving = false
  if (!ticket && (nav?.type === 'reload' || nav?.type === 'back_forward')) {
    try { token = sessionStorage.getItem(key) } catch { /* Private browsing can disable storage. */ }
  }

  const images = imageLoader({
    read: (query, ref, signal) => post('image', query, stamp, { ref, signal }),
    update(version, portraits) {
      if (ended || leaving || art !== version) return
      latest = { ...latest, portraits }
      change(latest)
    },
    report(error) {
      if (!ended && !leaving && error.status !== 410) notify(t(error.message))
    },
  })

  function retire() {
    images.clear()
    if (!latest?.view) return
    latest = { connection: 'offline', view: null, members: [], chat: [], portraits: {} }
    change(latest)
  }

  async function post(name, arg = null, before = stamp, image) {
    if (ended) throw Error(t('Сервер остановлен.'))
    const metadata = name === 'blankFile' ? arg : null
    if (metadata) arg = metadata.file
    const file = arg instanceof Blob
    const media = mediaRequest(name)
    const template = ['generators', 'generatorImport', 'generatorExport'].includes(name)
    const exchange = name === 'exchange'
    const block = exchange && arg?.op === 'upload.chunk'
    const music = exchange && arg?.op === 'music.chunk'
    const download = name === 'save' || name === 'project'
    const material = exchange && ['copy.receive', 'changes.export'].includes(arg?.op)
    const viewer = template || material || download || music || block ? viewerScope(latest) : undefined
    const checkViewer = () => {
      if (ended || leaving || latest?.view?.role !== 'gm' || viewer !== viewerScope(latest))
        throw Error(t('Стол изменился. Откройте шаблоны заново.'))
    }
    const known = name === 'generators' && arg?.op === 'catalog' ? images.inventory() : undefined
    const headers = {
      'Content-Type': media ? mediaType : file ? 'application/octet-stream' : 'application/json',
      'X-NP-Client': 'runner-v1', 'X-NP-Art': String(image ? arg.art : art),
      'X-NP-Media': mediaVersion,
    }
    if (metadata) {
      headers['X-NP-Rules'] = arg.name.split('.').pop().toLowerCase()
      headers['X-NP-Blank'] = encodeURIComponent(JSON.stringify(metadata.options))
    }
    if (token) headers['X-NP-Session'] = token
    if (page) headers['X-NP-Page'] = String(page)
    if (before) headers['X-NP-Before'] = before
    let body
    if (block) {
      const { id, offset, data } = arg.payload
      if (!(data instanceof Uint8Array) || !data.length || data.length > 48 * 1024)
        throw Error(t('Неверные параметры передачи файла.'))
      headers['Content-Type'] = 'application/octet-stream'
      headers['X-NP-Upload'] = encodeURIComponent(JSON.stringify({ id, offset, sessionId: arg.sessionId }))
      body = data
    } else if (file) {
      if (arg.size > mediaLimit) throw Error(t('Выберите файл до 48 МиБ.'))
      const bytes = new Uint8Array(await arg.arrayBuffer())
      const packet = await encodeImport(bytes).catch(error => { throw Error(t(error.message)) })
      if (packet) headers['Content-Type'] = sourceType
      body = packet ?? bytes
    } else if (media) body = await encodeMedia(name, arg, known)
    if (media || file || block) {
      headers['X-NP-SHA256'] = await sha256(body)
      if (template || block) checkViewer()
    } else {
      if ((name === 'dispatch' || name === 'check') && arg?.assets !== undefined)
        throw Error(t('Нет такого действия с шаблонами.'))
      body = JSON.stringify(arg)
    }
    const timeout = AbortSignal.timeout(exchange ? 180000 : file || media ? 90000 : 30000)
    let response
    try {
      response = await fetch('/api/' + name, {
        method: 'POST', credentials: 'omit', headers, keepalive: name === 'detach',
        body, signal: image ? AbortSignal.any([image.signal, timeout]) : timeout,
      })
    } catch {
      throw Error(t('Нет ответа приложения. Перед повтором действия проверьте журнал.'))
    }
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}))
      // Only the HTTP error text goes through exact lookup. Keep all game packets intact.
      const error = Error(t(problem.error || 'Не удалось получить ответ от NP Runner.'))
      error.status = response.status
      throw error
    }
    if ((name === 'start' || image || template || media || exchange || download) && response.headers.get('X-NP-Media') !== mediaVersion) {
      await response.body?.cancel()
      throw Error(t('Обновите NP Runner Web для двоичной передачи изображений.'))
    }
    if (music) {
      const offset = Number(response.headers.get('X-NP-Offset'))
      const done = response.headers.get('X-NP-Done')
      if (!['0','1'].includes(done) || Number(response.headers.get('Content-Length')) > 48 * 1024) {
        await response.body?.cancel()
        throw Error(t('Неверные параметры передачи файла.'))
      }
      const data = await mediaBytes(response, 'application/octet-stream')
      if (offset !== arg.payload.offset + data.byteLength || ended || leaving || viewer !== viewerScope(latest))
        throw Error(t('Доступ к материалам изменился.'))
      return { result: { offset, done: done === '1', data } }
    }
    if (download) {
      const type = 'application/octet-stream'
      const bytes = await mediaBytes(response, type)
      if (ended || leaving || viewer !== viewerScope(latest)) throw Error(t('Доступ к материалам изменился.'))
      return { file: new Blob([bytes], { type }), edition: response.headers.get('X-NP-Edition') }
    }
    if (material && response.headers.get('Content-Type') === 'application/octet-stream') {
      const fileName = decodeURIComponent(response.headers.get('X-NP-Name') ?? '')
      if (!/^[\p{L}\p{N}_. -]{1,248}\.(?:npprj|npsave|nppack)$/u.test(fileName)) {
        await response.body?.cancel()
        throw Error(t('Неверное имя файла.'))
      }
      const bytes = await mediaBytes(response, 'application/octet-stream')
      if (ended || leaving || viewer !== viewerScope(latest)) throw Error(t('Доступ к материалам изменился.'))
      return { file: new Blob([bytes], { type: 'application/octet-stream' }), name: fileName }
    }
    if (image && !response.headers.get('Content-Type')?.startsWith('application/json'))
      return mediaBytes(response, image.ref.mime, image.ref)
    if (template && response.headers.get('Content-Type') === mediaType) {
      const bytes = await mediaBytes(response, mediaType)
      checkViewer()
      const exporting = name === 'generatorExport'
      const output = await decodeMedia(exporting ? 'npgen' : 'result', bytes, JSON.parse, known)
      checkViewer()
      if (known) images.commit(known)
      return exporting ? { file: new Blob([output], { type: 'application/octet-stream' }), edition: null } : output
    }
    const packet = await response.json()
    if (packet.stopped && !ended) {
      ended = true
      retire()
      try { sessionStorage.removeItem(key) } catch {}
      stopped()
    }
    if (!packet.stopped && (template || image || material)) throw Error(t('Неверные параметры передачи изображений.'))
    return packet
  }

  function accept(packet) {
    if (ended || leaving || !packet.status || packet.seq <= seq) return
    const next = packet.status
    try {
      if (packet.art === art && latest) next.portraits = latest.portraits
      else if (next.portraits) next.portraits = images.show(next, packet.art)
      else throw Error(t('Обновите портреты повторной загрузкой стола.'))
    } catch (error) {
      // Even a broken art index must not pin the previous GM's projection.
      images.clear()
      next.portraits = {}
      notify(t(error.message))
    }
    art = packet.art
    seq = packet.seq
    stamp = packet.marker
    latest = next
    change(latest)
  }

  let first
  try { first = await post('start', { joinPort, watch: true, ticket: joinPort ? undefined : ticket }) }
  catch (error) {
    if (error.status !== 410) throw error
    token = null
    first = await post('start', { joinPort, watch: true })
    notify(joinPort ? t('Прежний сеанс завершился. Попросите ведущего прислать новое приглашение.') :
      t('Прежний сеанс завершился. Для доступа к автосохранениям снова запустите NP Runner Web из той же папки.'))
  }
  token = first.token
  page = first.page
  if (first.resumed) notify(t('Вы снова за своим столом. Партия продолжалась на этом компьютере.'))
  try { sessionStorage.setItem(key, token) }
  catch { notify(t('Вкладка не может запомнить сеанс. Сохраняйте партию перед обновлением страницы.')) }
  accept(first)
  window.addEventListener('pagehide', () => {
    leaving = true
    images.clear()
    if (!ended) void post('detach', { page }).catch(() => {})
  })
  window.addEventListener('pageshow', event => {
    if (event.persisted && !ended) location.reload()
  })

  async function watch() {
    // At most one outstanding wait per document. Re-read state after a break; never resubmit a command.
    while (!ended && !leaving) {
      try {
        const update = await post('sync', { since: seq })
        if (ended || leaving) return
        accept(update)
        network(null)
      } catch (error) {
        if (ended || leaving) return
        network(error)
        if (error.status === 410) {
          leaving = true
          retire()
          return
        }
        await new Promise(resolve => setTimeout(resolve, 2000))
      }
    }
  }

  async function invoke(method, arg, before) {
    const trip = method === 'dispatch' && arg?.options?.template && ['excursion', 'replaceTrip'].includes(arg.kind)
    const response = await post(trip ? 'detour' : method, arg, before)
    if ((method === 'exchange' && response.file) || method === 'save' || method === 'project' || method === 'generatorExport') return response
    accept(response)
    if (method === 'dispatch') return { ...response.result, view: latest.view }
    if (['exchange', 'generators', 'generatorImport', 'check', 'sendChat', 'editionInfo', 'compareSample', 'comparePrevious', 'editionProject', 'editionJSON', 'editionScript']
      .includes(method)) return response.result
    return latest
  }

  const api = { web: { joinPort }, status: async () => latest }
  for (const method of ['dispatch', 'check', 'leave', 'host', 'join', 'reconnect'])
    api[method] = arg => invoke(method, arg)
  api.sendChat = async (message, sessionId = latest.view?.sessionId) => {
    if (!sessionId || sessionId !== latest.view?.sessionId)
      throw Error(t('Стол изменился. Проверьте адресата.'))
    return invoke('sendChat', message, stamp)
  }
  const manage = first.owner ? (method, options) => post(method, { ...options, page }) : null
  const recover = first.recovery ? (id, before) => invoke('backupRestore', { id, page }, before) : null
  function canReload() {
    try { return !!token && sessionStorage.getItem(key) === token }
    catch { return false }
  }
  return { api, invoke, manage, recover, marker: () => stamp, watch, canReload }
}
