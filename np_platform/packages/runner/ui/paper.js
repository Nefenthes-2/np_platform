import { t } from '../locale.js'
import { box, button, el, head, icon, input, note, span } from './widgets.js'
import { paperBoard, sizePaper } from './paper-board.js'

const colors = ['#293637', '#b53831', '#176754', '#2352ab', '#814997', '#b77712']
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])
const scope = s => JSON.stringify([s.paper?.id, s.connectionId, s.connection, s.view?.sessionId, s.me, s.view?.role])
const tag = (node, id) => { node.dataset.paper = id; return node }
const control = (id, text, glyph, click, help = text) => tag(button(text, glyph, click, '', help), id)

export function paperWindow({ screen, api, status }) {
  // The tool belongs to this window. Never persist recipients or drawings.
  const pen = { color: colors[0], size: 5 }
  let active
  function open() {
    const current = status()
    if (active || !current?.view || !current.paper) return
    active = openPaper(screen, api, current, pen, () => { active = null })
  }
  return { open, update(next) { active?.update(next) }, destroy() { active?.close() } }
}

function openPaper(screen, api, state, pen, release) {
  const identity = scope(state)
  const me = state.me
  const dialog = tag(el('dialog', 'rn-paper'), 'window')
  dialog.setAttribute('aria-label', t('Листочек'))
  const grip = tag(box('rn-paper-grip', icon('grip'), head(t('Листочек'))), 'grip')
  grip.dataset.npHint = t('Перетащите окно за заголовок. Двойной щелчок меняет размер.')
  const title = full => full ? t('Вернуть размер') : t('Развернуть лист')
  const fit = control('fit', '', 'fit', null, title(false))
  const quit = control('close', '', 'close', close, t('Закрыть (Esc)'))
  const header = box('rn-paper-header', grip, fit, quit)
  const subtitle = tag(span('rn-paper-scope'), 'audience')
  const tabs = box('rn-paper-tabs')
  const privacy = box('rn-paper-privacy', tabs, subtitle)
  const canvas = tag(el('canvas'), 'canvas')
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', t('Холст. Стрелки перемещают кисть, Enter начинает и завершает штрих.'))
  const stage = box('rn-paper-stage', canvas)
  const feedback = tag(span('rn-paper-message'), 'message')
  feedback.setAttribute('role', 'status')
  const count = tag(span('rn-type'), 'count')
  const retry = control('retry', t('Обновить'), 'load', () => load(true))
  retry.hidden = true
  const author = tag(span('rn-paper-author'), 'author')
  author.hidden = true
  const footer = box('rn-paper-footer', feedback, author, retry, count)
  const overlay = box('rn-paper-overlay')
  overlay.hidden = true

  let current, writing = false, drawing = false, erase = false, closed = false, returnFocus
  const brush = control('brush', t('Кисть'), 'edit', () => tool(false))
  const rubber = control('erase', t('Ластик'), '', () => tool(true), t('Стирать только свои штрихи'))
  const color = tag(input(pen.color, 'color'), 'color')
  color.dataset.npHint = t('Цвет кисти')
  color.setAttribute('aria-label', color.dataset.npHint)
  color.addEventListener('input', () => { pen.color = color.value; tool(false) })
  const palette = box('rn-paper-palette')
  for (const value of colors) {
    const swatch = button('', '', () => { pen.color = color.value = value; tool(false) },
      'rn-paper-swatch', t('Цвет {value}', { value }))
    swatch.dataset.color = value
    swatch.style.setProperty('--swatch', value)
    palette.append(swatch)
  }
  const size = tag(input(pen.size, 'range'), 'size')
  size.min = 1
  size.max = 40
  size.value = pen.size
  size.setAttribute('aria-label', t('Размер кисти'))
  const thickness = el('output', '', String(pen.size))
  size.addEventListener('input', () => { pen.size = size.valueAsNumber; thickness.value = String(pen.size) })
  const undo = control('undo', t('Отменить'), 'back', () => action('undo'), t('Отменить своё действие (Ctrl+Z)'))
  const clear = control('clear', t('Стереть свои'), '', () => confirmClear(false))
  const clearAll = control('clearAll', t('Очистить общий'), '', () => confirmClear(true))
  const tools = box('rn-paper-tools', box('rn-paper-pens', brush, rubber, palette, color,
    el('label', 'rn-paper-weight', size, thickness)), box('rn-paper-actions', undo, clear, clearAll))
  const panel = box('rn-paper-panel', header, privacy, tools, stage, footer)
  dialog.append(panel, overlay)
  screen.append(dialog)
  for (const [page, label] of [['common', t('Общий')], ['personal', t('Личный')], ['group', t('Беседа')]]) {
    const b = button(label, '', () => page === 'group' ? choose(b) : select(page))
    b.dataset.paperPage = page
    tabs.append(b)
  }

  function tool(next) {
    erase = next
    brush.setAttribute('aria-pressed', String(!erase))
    rubber.setAttribute('aria-pressed', String(erase))
    for (const item of palette.children)
      item.setAttribute('aria-pressed', String(item.dataset.color === pen.color && !erase))
    canvas.classList.toggle('rn-erasing', erase)
    if (current) tell()
  }

  function hover(id) {
    const visible = id && !writing && !drawing && !feedback.classList.contains('rn-negative')
    if (visible) {
      const contributor = state.members.find(m => m.id === id)
      const label = id === me ? t('Ваш штрих') : contributor
        ? t('Автор штриха · {name}', { name: contributor.name }) : t('Автор вышел из комнаты')
      if (author.textContent !== label) author.textContent = label
    }
    if (author.hidden !== !visible) {
      author.hidden = !visible
      feedback.hidden = !!visible
    }
  }

  function tell(message, danger = false) {
    hover()
    feedback.textContent = message || (erase ? t('Ластик стирает ваши штрихи целиком.') :
      t('Стрелки и Enter · Esc отменяет штрих · Ctrl+Z отменяет своё действие'))
    feedback.classList.toggle('rn-negative', danger)
  }

  function envelope() {
    const { sessionId, revision } = state.view
    return { kind: 'paper', paperId: state.paper.id, sessionId, revision,
      requestId: crypto.randomUUID(), page: current.page, members: current.members }
  }

  const board = paperBoard(canvas, {
    start() {
      if (!ready() || !overlay.hidden) return
      tell()
      return { erase, me, ...pen, command: { ...envelope(), version: current.version } }
    },
    submit, hover, busy(value) { drawing = value; refresh() },
    miss() { tell(t('Здесь нет ваших штрихов.')) },
  })

  function info() {
    return state.paper.pages.find(p => p.page === current.page && same(p.members, current.members))
  }
  const ready = () => current && current.version >= 0 && !writing && !drawing && !closed
  const name = id => state.members.find(m => m.id === id)?.name ?? t('Участник')
  const names = members => members.filter(id => id !== me).map(name).join(', ')

  function refresh() {
    if (!current || closed) return
    const sheet = info()
    const { page, members } = current
    const blocked = !ready()
    for (const b of tabs.children) {
      b.setAttribute('aria-pressed', String(b.dataset.paperPage === page))
      b.disabled = writing || drawing
    }
    subtitle.textContent = page === 'common' ? t('Видят все участники комнаты') :
      page === 'personal' ? t('Видите только вы') : t('Только вы и {names}', { names: names(members) })
    subtitle.dataset.npHint = subtitle.textContent
    count.textContent = t('Штрихов · {count}', { count: sheet?.count ?? 0 })
    undo.disabled = blocked || !sheet?.canUndo
    clear.disabled = blocked || !sheet?.mine
    clearAll.hidden = page !== 'common' || state.view.role !== 'gm'
    clearAll.disabled = blocked || !sheet?.count
    dialog.dataset.page = page
    canvas.dataset.ready = String(current.version >= 0 && !writing)
    canvas.setAttribute('aria-busy', String(current.loading || writing))
  }

  function select(page, members = []) {
    if (closed || drawing || writing) return
    dismiss()
    current = { page, members: [...members].sort(), version: -1, lines: [], loading: false }
    board.set([])
    tool(false)
    load()
  }

  // Fetch only the open page. An unrelated world update must neither fetch
  // a sheet again nor replace the canvas under a pointer in motion.
  async function load(force = false) {
    const target = current
    if (closed || !target || target.loading || (!force && target.version >= (info()?.version ?? 0))) return
    target.loading = true
    retry.hidden = true
    if (target.version < 0) tell(t('Открываем лист…'))
    refresh()
    try {
      const result = await api.check(envelope())
      if (closed || target !== current) return
      if (!result.ok || !result.sheet) throw Error(result.message || t('Не удалось открыть лист.'))
      const { lines, version } = result.sheet
      const first = target.version < 0
      target.version = version
      target.lines = lines
      board.set(lines)
      if (first) tell()
    } catch (error) {
      if (closed || target !== current) return
      retry.hidden = false
      tell(t(error.message), true)
    } finally {
      target.loading = false
      if (!closed && current === target) {
        refresh()
        if (retry.hidden && (info()?.version ?? 0) > target.version) load()
      }
    }
  }

  function action(op) {
    if (!ready()) return
    submit({ ...envelope(), version: current.version, op })
  }

  async function submit(command) {
    if (closed || writing) return
    writing = true
    tell(t('Отправляем…'))
    if (command.op === 'add') board.set([...current.lines, command.line])
    if (command.op === 'remove') board.set(current.lines.filter(l => !command.ids.includes(l.id)))
    refresh()
    try {
      const result = await api.dispatch(command)
      if (closed) return
      if (!result.ok) throw Error(result.message || t('Команда отклонена.'))
      tell()
    } catch (error) {
      if (!closed) {
        board.set(current.lines)
        tell(t(error.message), true)
      }
    } finally {
      if (!closed) {
        writing = false
        refresh()
        load()
      }
    }
  }

  function dismiss() {
    if (overlay.hidden) return
    overlay.hidden = true
    overlay.replaceChildren()
    panel.inert = false
    returnFocus?.focus({ preventScroll: true })
    returnFocus = null
  }

  function ask(trigger, title, body, ok) {
    returnFocus = trigger
    const back = control('cancel', t('Отмена'), '', dismiss)
    const buttons = box('rn-paper-prompt-actions', back, ok)
    const card = box('rn-paper-prompt', head(title), body, buttons)
    card.setAttribute('role', 'dialog')
    card.setAttribute('aria-label', title)
    overlay.replaceChildren(card)
    overlay.hidden = false
    panel.inert = true
    back.focus()
  }

  function confirmClear(all) {
    if (!ready()) return
    const command = { ...envelope(), op: all ? 'clearAll' : 'clear', version: current.version }
    const ok = control('confirm', t('Стереть'), 'check', () => { dismiss(); submit(command) })
    const hint = all ? t('Исчезнут штрихи всех участников и история отмены. Вернуть их нельзя.') :
      t('Чужие штрихи останутся. Свою очистку можно отменить.')
    ask(all ? clearAll : clear, all ? t('Очистить общий лист?') : t('Стереть свои штрихи?'), note(hint), ok)
  }

  function choose(trigger) {
    if (drawing || writing) return
    const options = state.members.filter(m => m.id !== me && state.paper.members.includes(m.id))
    const list = box('rn-paper-people')
    const selected = new Set(current.members.filter(id => id !== me))
    const ok = control('applyMembers', t('Открыть беседу'), 'check', () => {
      if (selected.size) select('group', [me, ...selected])
    })
    ok.disabled = !selected.size
    const groups = state.paper.pages.filter(p => p.page === 'group')
    if (groups.length) {
      list.append(head(t('Ваши беседы')))
      for (const p of groups) {
        const b = button(names(p.members), 'group', () => select('group', p.members))
        b.dataset.paper = 'conversation'
        list.append(b)
      }
    }
    if (options.length) list.append(note(t('Выберите одного или нескольких участников. Каждый состав открывает свой лист.')))
    else list.append(note(t('Для беседы нужен ещё один участник с поддержкой листочка.')))
    for (const m of options) {
      const check = tag(input('', 'checkbox'), 'member')
      check.dataset.paperMember = m.id
      check.checked = selected.has(m.id)
      check.addEventListener('change', () => {
        if (check.checked) selected.add(m.id)
        else selected.delete(m.id)
        ok.disabled = !selected.size
      })
      list.append(el('label', '', check, span('', m.name), !m.online && span('rn-muted', t('Нет связи'))))
    }
    ask(trigger, t('Беседа'), list, ok)
  }

  function update(next) {
    if (closed) return
    if (!next?.view || !next.paper || scope(next) !== identity) return close()
    const changed = !same(state.paper.members, next.paper.members)
    state = next
    if (changed && !overlay.hidden) dismiss()
    if (current.members.some(id => !next.paper.members.includes(id))) {
      board.cancel()
      if (writing) return close()
      select('personal')
      tell(t('Состав беседы изменился. Открыт личный лист.'))
      return
    }
    refresh()
    if (retry.hidden) load()
  }

  function close() {
    if (closed) return
    closed = true
    disposeSize()
    board.destroy()
    dialog.close()
    dialog.remove()
    current = null
    release()
  }

  dialog.addEventListener('close', close)
  dialog.addEventListener('cancel', e => { e.preventDefault(); escape() })
  function escape() {
    if (!overlay.hidden) return dismiss()
    if (!board.cancel()) close()
  }
  dialog.addEventListener('keydown', e => {
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      if (!e.repeat) escape()
    } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
      e.preventDefault()
      if (!e.repeat && overlay.hidden && !undo.disabled) action('undo')
    } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') e.preventDefault()
  })
  dialog.showModal()
  const disposeSize = sizePaper(dialog, grip, stage, canvas, fit, title)
  select('common')
  return { update, close }
}
