import { t } from '../packages/runner/locale.js'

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

  async function post(name, arg = null, before = stamp) {
    if (ended) throw Error(t('Сервер остановлен.'))
    const file = arg instanceof Blob
    const headers = {
      'Content-Type': file ? 'application/octet-stream' : 'application/json',
      'X-NP-Client': 'runner-v1', 'X-NP-Art': String(art),
    }
    if (token) headers['X-NP-Session'] = token
    if (page) headers['X-NP-Page'] = String(page)
    if (before) headers['X-NP-Before'] = before
    let response
    try {
      response = await fetch('/api/' + name, {
        method: 'POST', credentials: 'omit', headers, keepalive: name === 'detach',
        body: file ? arg : JSON.stringify(arg), signal: AbortSignal.timeout(file ? 90000 : 30000),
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
    if (name === 'save' || name === 'project' || name === 'generatorExport')
      return { file: await response.blob(), edition: response.headers.get('X-NP-Edition') }
    const packet = await response.json()
    if (packet.stopped && !ended) {
      ended = true
      try { sessionStorage.removeItem(key) } catch {}
      stopped()
    }
    return packet
  }

  function accept(packet) {
    if (!packet.status || packet.seq <= seq) return
    const next = packet.status
    if (!next.portraits) {
      if (packet.art !== art) throw Error(t('Обновите портреты повторной загрузкой стола.'))
      next.portraits = latest.portraits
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
        if (error.status === 410) return
        await new Promise(resolve => setTimeout(resolve, 2000))
      }
    }
  }

  async function invoke(method, arg, before) {
    const trip = method === 'dispatch' && arg?.options?.template && ['excursion', 'replaceTrip'].includes(arg.kind)
    const response = await post(trip ? 'detour' : method, arg, before)
    if (method === 'save' || method === 'project' || method === 'generatorExport') return response
    accept(response)
    if (method === 'dispatch') return { ...response.result, view: latest.view }
    if (['generators', 'generatorImport', 'check', 'sendChat', 'editionInfo', 'compareSample', 'comparePrevious', 'editionProject', 'editionJSON', 'editionScript']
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
