import { uploadFile } from '../../../desktop/music-transfer.js'
import { t } from '../locale.js'
import { box, button, el, icon, input, matchesTerms, searchTerms, select, span } from './widgets.js'
import { workshopSeat, workshopVersion, checkedPayload } from './workshop-model.js'
import { importFields, marked, action } from './import-fields.js'

const project = '.npprj,.nppack'
const formats = {
  actor: ['Персонаж', 'group', '.npent,' + project],
  item: ['Предмет', 'bag', '.npent,' + project],
  map: ['Карта', 'map', '.json,' + project],
  image: ['Изображение', 'picture', '.png,.jpg,.jpeg,.webp,' + project],
  pack: ['Пакет расширений', 'layers', '.nppack'],
}
const typeOf = item => item.kind === 'entity' ? item.ownerField ? 'item' : 'actor' : item.kind
const files = event => event.dataTransfer?.types.includes('Files')
const count = bytes => Math.round(bytes / 1024).toLocaleString()
const interrupted = 'Партия изменилась. Выберите файл заново.'

export function importWindow({ screen, api, status, stage, palette, at, ready, begin, report, apply }) {
  let active
  const events = new AbortController()
  let hover
  function leave() {
    hover?.node.classList.remove('rn-import-over')
    hover?.mark.remove()
    hover = null
  }
  function over(event) {
    if (!files(event)) return
    event.preventDefault()
    const node = [active?.dialog, palette, stage].find(n => n?.contains(event.target))
    if (!node || !workshopSeat(status()) || (active ? active.busy || node !== active.dialog : !ready())) {
      leave()
      event.dataTransfer.dropEffect = 'none'
      return
    }
    event.dataTransfer.dropEffect = 'copy'
    if (hover?.node === node) return
    leave()
    const mark = box('rn-import-drop', icon('import', 26), span('', t(node === palette ? 'Добавить в библиотеку' : 'Импорт')))
    node.classList.add('rn-import-over')
    node.append(mark)
    hover = { node, mark }
  }

  function drop(event) {
    if (!files(event)) return
    over(event)
    const node = hover?.node
    leave()
    if (!node) return
    const list = event.dataTransfer.files
    if (list.length !== 1) {
      const error = t('Перенесите один файл за раз.')
      if (active) active.error(error)
      else report(error, true)
      return
    }
    if (active) active.load(list[0])
    else open(undefined, node === stage ? at(event) : undefined, list[0], node === palette)
  }
  const opts = { signal: events.signal }
  screen.addEventListener('dragover', over, opts)
  screen.addEventListener('dragleave', e => {
    if (hover && !hover.node.contains(e.relatedTarget)) leave()
  }, opts)
  screen.addEventListener('drop', drop, opts)
  window.addEventListener('dragend', leave, opts)
  window.addEventListener('blur', leave, opts)

  function open(kind, cell, file, library = false) {
    const start = status(), seat = workshopSeat(start)
    if (!seat || active || !ready()) return false
    const opener = document.activeElement
    begin()
    const key = workshopVersion(start), { sessionId } = start.view
    const send = (name, body) => api.exchange('workshop.' + name, body, sessionId)
    const abort = new AbortController()
    const hide = button('', 'close', close, 'rn-flat', t('Закрыть'))
    const header = box('rn-import-head', icon('import', 23), el('h2', '', t('Импорт')), hide)
    const body = el('fieldset', 'rn-import-body')
    const footer = box('rn-import-foot')
    const message = box('rn-import-feedback')
    message.setAttribute('role', 'status')
    const fileInput = marked(input('', 'file'), 'file')
    fileInput.hidden = true
    fileInput.onchange = () => fileInput.files.length && load(fileInput.files[0])
    const dialog = marked(el('dialog', 'rn-import', header, body, message, footer, fileInput), 'window')
    dialog.setAttribute('aria-label', t('Импорт'))
    const here = () => active?.dialog === dialog && workshopSeat(status()) === seat
    function error(text) {
      const field = /^selection\.(id|position|owner|label|links)(?:\.|:)/.exec(text)?.[1]
      const detail = field && text.includes(': ') ? text.slice(text.indexOf(': ') + 2) : text
      const occupied = field === 'id' && text.includes('уже занят')
      const headline = occupied ? t('Этот ID уже занят. Укажите другой.')
        : field === 'position' ? t('Выберите свободную проходимую клетку.') : t(detail)
      message.replaceChildren(span('rn-negative', headline))
      if (headline !== t(text)) message.append(el('details', '', el('summary', '', t('Подробности проверки')), span('', text)))
      message.scrollTop = 0
      if (field) {
        const name = field === 'position' ? 'x' : field === 'links' ? 'link' : field
        const input = body.querySelector('[data-import="' + name + '"]')
        if (input) {
          input.setAttribute('aria-invalid', 'true')
          input.focus()
        }
      }
    }
    body.addEventListener('input', event => {
      event.target.removeAttribute('aria-invalid')
      if (message.querySelector('.rn-negative')) message.replaceChildren()
    })
    dialog.addEventListener('keydown', event => {
      if (event.repeat && event.key === 'Enter' && event.target.matches('button')) event.preventDefault()
    })
    let catalog, busy = false, applying = false
    function release() {
      const material = catalog?.material
      catalog = null
      if (material) send('cancel', { material }).catch(() => {})
    }
    function close() {
      if (active?.dialog !== dialog || applying) return
      leave()
      active = null
      abort.abort()
      if (workshopSeat(status()) === seat && status()?.view.sessionId === sessionId) release()
      dialog.close()
      dialog.remove()
      if (opener?.isConnected && opener !== document.body && opener.getClientRects().length) opener.focus({ preventScroll: true })
      else if (workshopSeat(status()) === seat) screen.querySelector('[data-runner="import"]')?.focus({ preventScroll: true })
    }
    function lock(value) {
      busy = value
      body.disabled = busy
      hide.disabled = applying
      for (const b of footer.children) {
        b.disabled = b.hasAttribute('data-unavailable') || (busy && (applying || b.dataset.import !== 'cancel'))
      }
    }
    function set(...buttons) {
      footer.replaceChildren(action('cancel', 'Отмена', 'close', close, 'rn-flat'), ...buttons)
      lock(busy)
      body.scrollTop = 0
      message.replaceChildren()
    }
    function pick(name) {
      if (busy) return
      kind = name
      fileInput.accept = formats[kind][2]
      fileInput.value = ''
      fileInput.click()
    }
    function home() {
      release()
      kind = undefined
      set()
      const choices = box('rn-import-types')
      for (const [id, [title, glyph, extensions]] of Object.entries(formats)) {
        const card = action(id, title, glyph, () => pick(id))
        card.append(el('small', '', extensions.split(',').join('  ')))
        choices.append(card)
      }
      body.replaceChildren(el('strong', 'rn-import-lead', t('Что добавить за стол?')), choices,
        box('rn-import-tip', icon('place', 20), span('', t('Перетащите файл сюда, на клетку карты или в библиотеку слева.'))))
      if (start.view.map?.background) body.append(action('remove-background', 'Убрать фон карты', 'minus',
        () => preview({ kind: 'removeBackground' }, home), 'rn-flat'))
    }
    function progress(offset, total) {
      const bar = el('progress')
      bar.max = total
      bar.value = offset
      message.replaceChildren(bar, span('', t('{read} из {total} КиБ', { read: count(offset), total: count(total) })))
    }
    async function load(file) {
      if (!here() || busy || !file) return
      release()
      homeOfFile(file.name)
      lock(true)
      try {
        const id = await uploadFile(api.exchange, file, 'import', sessionId,
          { signal: abort.signal, onProgress: progress })
        if (!here()) {
          await api.exchange('upload.cancel', { id }, sessionId)
          return
        }
        message.replaceChildren(t('Проверяем файл…'))
        const result = await send('import', { id })
        if (!here()) {
          await send('cancel', { material: result.material })
          return
        }
        catalog = result
        if (result.stamp !== start.extras.workshop.stamp) throw Error(t(interrupted))
        const options = result.items.filter(row => row.kind === kind || row.kind === 'entity' && ['actor','item'].includes(kind))
        if (!options.length && kind) {
          const detail = t('Для раздела «{section}» в файле ничего нет.', { section: t(formats[kind][0]) })
          home()
          error(detail)
          return
        }
        const items = options.length ? options : result.items
        if (!items.length) throw Error(t('В файле нет доступных материалов.'))
        display(items)
        lock(false)
        body.querySelector('input[type=search], [data-import="entry"]')?.focus({ preventScroll: true })
      } catch (reason) {
        if (here()) { home(); error(reason.message) }
      } finally { lock(false) }
    }
    function homeOfFile(name) {
      body.replaceChildren(box('rn-import-file', icon('open'), span('', name)))
      set()
    }
    function display(items) {
      const form = box('rn-import-fields')
      const first = items.find(row => !row.error && typeOf(row) === kind) ?? items.find(row => !row.error) ?? items[0]
      const entry = marked(select(items.map(row => [row.key,
        t(formats[typeOf(row)][0]) + ' · ' + row.label + (row.type ? ' · ' + row.type : '')]), first.key), 'entry')
      entry.setAttribute('aria-label', t('Материал из файла'))
      const search = marked(input('', 'search', t('Название, тип или ID')), 'query')
      search.setAttribute('aria-label', search.placeholder)
      const matches = marked(span('rn-muted'), 'matches')
      matches.setAttribute('role', 'status')
      const picker = items.length >= 8 && box('rn-finder', search, matches)
      const boxOfItems = box('rn-import-fields', picker, entry, form)
      const drafts = new Map()
      let current, preferred = first.key
      search.oninput = () => {
        const terms = searchTerms(search.value)
        let firstMatch, count = 0
        for (const option of entry.options) {
          option.hidden = !matchesTerms(terms, option.text, option.value)
          if (option.hidden) continue
          count++
          firstMatch ??= option.value
          if (option.value === preferred) firstMatch = preferred
        }
        matches.textContent = t('Найдено · {n}', { n: count })
        entry.disabled = !count
        entry.value = firstMatch ?? ''
        draw()
      }
      search.onkeydown = event => {
        if (event.isComposing) return
        if (event.key === 'Escape' && search.value) {
          event.stopPropagation()
          event.preventDefault()
          search.value = ''
          search.oninput()
        } else if (event.key === 'Enter' || event.key === 'ArrowDown') {
          event.preventDefault()
          if (!entry.disabled) entry.focus()
        }
      }
      function draw() {
        const row = items.find(item => item.key === entry.value)
        if (row === current) return
        current = row
        form.replaceChildren()
        if (row && !drafts.has(row.key)) drafts.set(row.key, new Map())
        const read = row && importFields(form, row, { cell, kind, library, view: start.view, draft: drafts.get(row.key) })
        if (!row) form.append(t('Ничего не найдено.'))
        let scroll = 0
        const forward = action('preview', 'Предпросмотр', 'eye', event => {
          if (event.detail > 1 || busy || !here()) return
          scroll = body.scrollTop
          try {
            const selection = { key: row.key, ...read() }
            preview({ kind: 'import', material: catalog.material, selection }, back)
          } catch (reason) { error(reason.message) }
        }, 'rn-primary')
        function back() {
          const returning = !boxOfItems.isConnected
          if (returning) {
            homeOfFile(catalog.name)
            body.append(boxOfItems)
          }
          set(action('back', 'Другой файл', 'back', home), forward)
          if (returning && read) {
            body.scrollTop = scroll
            forward.focus({ preventScroll: true })
          }
          if (!read) {
            forward.dataset.unavailable = ''
            forward.disabled = true
            forward.dataset.npHint = row?.error || t('Выберите доступный материал.')
          }
        }
        back()
      }
      entry.onchange = () => {
        preferred = entry.value
        draw()
      }
      search.oninput()
    }
    async function preview(edit, back) {
      if (!here() || busy) return
      lock(true)
      message.replaceChildren(t('Проверяем изменения…'))
      try {
        const plan = await send('preview', checkedPayload({ stamp: start.extras.workshop.stamp, edit }))
        if (!here()) return
        const approval = plan.kind === 'pack' && start.connection === 'client'
        const lines = el('ul', 'rn-import-summary', ...plan.lines.map(s => el('li', '', t(s))))
        const title = el('h3', '', t(plan.title))
        title.tabIndex = -1
        body.replaceChildren(title, lines, box('rn-import-tip', icon('info', 20),
          span('', t(approval ? 'Для подключения пакета нужно согласие владельца комнаты.'
            : 'Изменения войдут в сохранение партии. Исходный проект останется прежним.'))))
        set(action('back', 'Назад', 'back', back),
          action('apply', approval ? 'Предложить владельцу' : 'Применить', 'check', event => {
            if (event.detail <= 1) commit(plan, back)
          }, 'rn-primary'))
        lock(false)
        title.focus({ preventScroll: true })
      } catch (reason) {
        if (here()) {
          lock(false)
          error(reason.message)
          if (!dialog.contains(document.activeElement)) footer.querySelector('[data-import=preview]')?.focus()
        }
      }
    }
    async function commit(plan, back) {
      if (busy || !here()) return
      applying = true
      lock(true)
      message.replaceChildren(t('Применяем изменения…'))
      try {
        const result = await apply(plan)
        if (!here()) return
        applying = false
        catalog = null
        close()
        if (result?.pending) report(t('Предложение отправлено. Решение принимает владелец комнаты.'))
      } catch (reason) {
        if (!here()) return
        applying = false
        lock(false)
        if (status().view.sessionId !== sessionId || workshopVersion(status()) !== key) {
          close()
          report(t(interrupted), true)
          return
        }
        // The confirmation token is single-use. A failed apply must go through
        // a fresh host preview, with the original input still available.
        back()
        error(reason.message)
      }
    }
    active = { dialog, error, load, get busy() { return busy }, close() { applying = false; close() },
      update(next) {
        if (workshopSeat(next) !== seat) this.close()
        else if (!applying && workshopVersion(next) !== key) { close(); report(t(interrupted), true) }
      } }
    dialog.oncancel = e => { e.preventDefault(); close() }
    dialog.onclose = () => { if (dialog.isConnected) close() }
    screen.append(dialog)
    const initial = kind
    home()
    dialog.showModal()
    if (file) void load(file)
    else if (initial) pick(initial)
    return true
  }
  return { open, update(next) { active?.update(next); if (!workshopSeat(next)) leave() },
    destroy() { active?.close(); leave(); events.abort() } }
}
