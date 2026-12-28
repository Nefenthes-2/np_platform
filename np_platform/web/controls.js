// Server controls are deliberately separate from the Runner room menu.
// A host can close a room, keep playing locally and leave other tables alone.
export function serverControls({ bridge, ask, download, show, status, notify }) {
  const panel = document.getElementById('server-panel')
  const field = name => document.getElementById('server-' + name)
  const background = field('background'), message = field('notice')
  let current, busy = false, downloaded

  function note(text, error = false) {
    message.hidden = !text
    message.textContent = text
    message.toggleAttribute('data-error', error)
  }
  function display(info) {
    current = info
    field('tabs').textContent = info.otherTabs
    field('tables').textContent = info.otherTables
    field('rooms').textContent = info.rooms
    background.checked = info.background
    field('mode').textContent = info.background
      ? 'Сервер продолжит работу без вкладок. Если ведущий не вернётся за 20 секунд, его комната закроется.'
      : 'Без активных партий сервер остановится через ' + info.idleSeconds + ' с после закрытия последней вкладки.'
    panel.querySelector('.server-current').hidden = !info.playing
    field('game').textContent = status().view?.name || 'Текущая партия'
    field('advice').textContent = info.canSave
      ? (bridge.recover ? 'После закрытия вкладки есть 20 с на возврат. Затем Runner сохранит партию и закроет стол. ' : '') +
        'Для отдельной копии скачайте файл.'
      : 'Тренировку нельзя сохранить. При завершении прогресс будет потерян.'
    field('save').hidden = !info.canSave
    field('end').textContent = info.canSave ? 'Завершить партию' : 'Завершить тренировку'
    field('impact').textContent = info.otherTables || info.rooms || info.otherTabs
      ? 'Остановка затронет все вкладки, комнаты и партии на этом сервере.'
      : info.playing ? 'Остановка завершит текущую партию и отключит сервер.' : 'Сервер работает только на этом компьютере.'
  }
  async function refresh() { display(await bridge.manage('serverInfo')) }

  async function run(work) {
    if (busy) return
    busy = true
    note('')
    try { await work() }
    catch (error) {
      if (panel.open) {
        if (error.status === 409) await refresh().catch(() => {})
        if (current) background.checked = current.background
        note(error.message, true)
      } else notify(error)
    } finally { busy = false }
  }
  panel.addEventListener('keydown', event => {
    event.stopPropagation()
    if (event.isComposing || (event.repeat && ['Enter',' ','Escape'].includes(event.key)) ||
        (event.ctrlKey || event.metaKey) && event.code === 'KeyS') event.preventDefault()
  })
  field('close').onclick = () => panel.close()
  background.onchange = () => {
    if (busy) { background.checked = current.background; return }
    void run(async () => {
      display(await bridge.manage('serverBackground', { background: background.checked }))
      note('Настройка сохранена для этой установки.')
    })
  }
  field('save').onclick = () => run(async () => {
    const before = bridge.marker()
    const { path } = await download()
    downloaded = before
    note('Проверьте файл в загрузках браузера — ' + path)
  })
  function warning() {
    if (!current.playing) return ''
    if (!current.canSave) return 'Прогресс тренировки будет потерян. '
    if (downloaded === bridge.marker()) return 'Проверьте скачанный файл .npsave перед выходом. '
    return (bridge.recover ? 'Runner сохранит партию на этом компьютере. ' : 'Несохранённый прогресс будет потерян. ') +
      'Чтобы скачать .npsave, нажмите «Отмена». '
  }
  field('end').onclick = () => run(async () => {
    const before = bridge.marker()
    const room = status().connection === 'host'
    const ok = await ask({
      section: 'Текущий стол', message: field('end').textContent + '?', action: 'Завершить',
      detail: (room ? 'Игроки этой комнаты отключатся. ' : '') + warning() + 'Сервер и остальные столы продолжат работу.',
    })
    if (!ok) return
    await bridge.invoke('endGame', null, before)
    panel.close()
    show('library')
  })
  field('stop').onclick = () => run(async () => {
    // Refresh counts *before* asking. Any subsequent change invalidates this exact confirmation.
    await refresh()
    if (!panel.open) return
    const { otherTables, otherTabs, rooms, nonce } = current
    const others = otherTables ? 'Других активных партий — ' + otherTables + '. Попросите ведущих сохранить их. ' : ''
    const impact = otherTabs || rooms ? 'Отключатся другие вкладки (' + otherTabs + ') и комнаты (' + rooms + '). ' : ''
    const ok = await ask({
      section: 'Локальный сервер', message: 'Остановить сервер?', action: 'Остановить',
      detail: others + impact + warning() + 'Для нового запуска откройте NP Runner Web ещё раз.',
    })
    if (ok) await bridge.manage('serverStop', { nonce, confirm: true })
  })
  return () => run(async () => {
    await refresh()
    downloaded = undefined
    panel.showModal()
  })
}
