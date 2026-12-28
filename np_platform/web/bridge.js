// Browser-side replacement for the desktop IPC bridge. The session key stays in this tab.
export async function connect({ change, network, notify }) {
  const invite = new URL(location.href).searchParams.get('join')
  const joinPort = invite == null ? null : Number(invite)
  if (invite != null && (!/^\d+$/.test(invite) || joinPort < 1024 || joinPort > 65535))
    throw Error('Проверьте ссылку приглашения. Укажите номер порта комнаты.')
  const key = 'np.runner.' + (joinPort || 'table')
  const nav = performance.getEntriesByType('navigation')[0]
  let token, latest, stamp, art = -1, seq = -1
  if (nav?.type === 'reload' || nav?.type === 'back_forward') {
    try { token = sessionStorage.getItem(key) } catch { /* Private browsing can disable storage. */ }
  }

  async function post(name, arg = null, before = stamp) {
    const file = arg instanceof Blob
    const headers = {
      'Content-Type': file ? 'application/octet-stream' : 'application/json',
      'X-NP-Client': 'runner-v1', 'X-NP-Art': String(art),
    }
    if (token) headers['X-NP-Session'] = token
    if (before) headers['X-NP-Before'] = before
    let response
    try {
      response = await fetch('/api/' + name, {
        method: 'POST', credentials: 'omit', headers, keepalive: name === 'detach',
        body: file ? arg : JSON.stringify(arg), signal: AbortSignal.timeout(file ? 90000 : 30000),
      })
    } catch {
      throw Error('Нет ответа приложения. Перед повтором действия проверьте журнал.')
    }
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}))
      const error = Error(problem.error || 'Не удалось получить ответ от NP Runner.')
      error.status = response.status
      throw error
    }
    if (name === 'save' || name === 'project' || name === 'generatorExport')
      return { file: await response.blob(), edition: response.headers.get('X-NP-Edition') }
    return response.json()
  }

  function accept(packet) {
    if (!packet.status || packet.seq <= seq) return
    const next = packet.status
    if (!next.portraits) {
      if (packet.art !== art) throw Error('Обновите портреты повторной загрузкой стола.')
      next.portraits = latest.portraits
    }
    art = packet.art
    seq = packet.seq
    stamp = packet.marker
    latest = next
    change(latest)
  }

  let first
  try { first = await post('start', { joinPort }) }
  catch (error) {
    if (error.status !== 410) throw error
    token = null
    first = await post('start', { joinPort })
    notify('Прежний сеанс завершился. Чтобы продолжить игру, откройте её и загрузите сохранение.')
  }
  token = first.token
  try { sessionStorage.setItem(key, token) }
  catch { notify('Вкладка не может запомнить сеанс. Сохраняйте партию перед обновлением страницы.') }
  accept(first)
  window.addEventListener('pagehide', event => {
    if (!event.persisted) void post('detach', { page: first.page }).catch(() => {})
  })

  async function watch() {
    // At most one outstanding wait per document. Re-read state after a break; never resubmit a command.
    for (;;) {
      try {
        const update = await post('sync', { since: seq })
        accept(update)
        network(null)
      } catch (error) {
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
  for (const method of ['dispatch', 'check', 'sendChat', 'leave', 'host', 'join', 'reconnect'])
    api[method] = arg => invoke(method, arg)
  return { api, invoke, marker: () => stamp, watch }
}
