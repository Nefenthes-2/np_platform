import { t } from '../locale.js'
import { actionButton, actionReason, directAction, singleTarget } from './action-access.js'
import { box, button, el, note, portrait, readable, span } from './widgets.js'

// Each table has its own lifecycle. A modal may outlive one repaint of the
// sidebar, but never a change of seat, actor, connection or session.
const opened = new WeakMap()

export function sheetTabs(ctx) {
  const { actor, api } = ctx
  const existing = opened.get(api)
  if (existing) existing.refresh(ctx)
  if (!actor.panels?.length) return null
  const list = box('np-sheet-tabs')
  for (const panel of actor.panels) {
    const trigger = button(panel.label, '', () => {
      const root = list.closest('.np-runner')
      if (!root || opened.has(api)) return
      open(root, trigger, ctx, panel.id)
    }, 'rn-flat')
    trigger.dataset.panel = panel.id
    trigger.setAttribute('aria-haspopup', 'dialog')
    list.append(trigger)
  }
  return list
}

// Repeated rows can bind a single target to the concrete item shown. Any
// other signature is handled by the normal map picker and parameter editor.
export function rowArguments(action, item) {
  const names = Object.keys(action.params)
  if (names.length === 0) return {}
  if (names.length !== 1 || !item || action.input?.kind !== 'entity' ||
    action.input.param !== names[0]) return null
  return { [names[0]]: item }
}

function open(root, trigger, first, initial) {
  let ctx = first, pane = initial, epoch = 0, pending = false
  const { api } = first
  const session = ctx.status.view.sessionId
  const title = el('h2', '', ctx.actor.label)
  const tabs = box('np-sheet-strip')
  const body = box('np-sheet-content')
  const feedback = el('p', 'np-sheet-result')
  feedback.setAttribute('role', 'status')
  const closeButton = button(t('Закрыть'), 'close', close, 'rn-flat')
  const dialog = el('dialog', 'np-sheet-dialog',
    box('np-sheet-heading', portrait(ctx.status, ctx.actor), title, closeButton), tabs, body, feedback)
  dialog.dataset.characterPanel = first.actor.id
  dialog.setAttribute('aria-label', t('Лист персонажа {name}', { name: first.actor.label }))
  root.append(dialog)
  const watch = new MutationObserver(() => {
    if (!dialog.isConnected || !root.querySelector('[data-panel]') || root.querySelector('.rn-game')?.hidden) close()
  })
  watch.observe(root, { subtree: true, childList: true })
  dialog.addEventListener('cancel', e => { e.preventDefault(); close() })
  dialog.addEventListener('click', e => {
    if (e.target !== dialog) return
    const r = dialog.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close()
  })
  dialog.addEventListener('keydown', e => e.stopPropagation())
  const controller = { refresh(next) {
    if (next.status.view.sessionId !== session || next.actor.id !== first.actor.id ||
        next.status.me !== first.status.me || !next.actor.panels?.some(p => p.id === pane) ||
        next.status.connection !== first.status.connection) return close()
    ctx = next
    paint()
  } }
  opened.set(api, controller)
  paint()
  dialog.showModal()

  function close() {
    if (opened.get(api) !== controller) return
    opened.delete(api)
    epoch++
    watch.disconnect()
    dialog.close()
    dialog.remove()
    const focus = trigger.isConnected ? trigger :
      Array.from(root.querySelectorAll('[data-panel]')).find(el => el.dataset.panel === pane)
    focus?.focus({ preventScroll: true })
  }

  function say(message, error = false, label = '') {
    feedback.replaceChildren(...(label ? [el('strong', '', label)] : []), message)
    feedback.classList.toggle('np-warn', error)
  }

  function paint() {
    const { actor, status, blocked } = ctx
    const { view } = status
    const token = ++epoch
    const top = body.scrollTop
    const focus = document.activeElement?.dataset?.sheetKey
    const active = actor.panels.find(p => p.id === pane)
    const tasks = []
    tabs.replaceChildren()
    body.replaceChildren()
    dialog.dataset.currentPanel = pane
    for (const panel of actor.panels) {
      const tab = button(panel.label, '', () => {
        if (pane === panel.id) return
        pane = panel.id
        body.scrollTop = 0
        paint()
      }, 'rn-flat')
      tab.dataset.sheetKey = 'tab-' + panel.id
      tab.dataset.tab = panel.id
      tab.setAttribute('aria-pressed', String(panel.id === pane))
      tabs.append(tab)
    }
    for (const [i, row] of active.rows.entries()) {
      const target = row.item ? view.entities[row.item] : actor
      if (!target) continue
      const section = el('section', 'np-sheet-row')
      if (row.item) {
        section.dataset.item = row.item
        section.append(box('np-sheet-object', portrait(status, target), el('h3', '', target.label)))
      }
      if (row.title) section.append(el('h3', '', row.title))
      if (row.text) section.append(note(row.text))
      const stats = el('dl', 'np-sheet-stats')
      for (const key of row.fields) {
        if (!Object.hasOwn(target.fields, key)) continue
        const value = target.fields[key]
        const display = Array.isArray(value) && value.length > 50
          ? t('Значений {count}', { count: value.length }) : readable(view, value)
        const info = target.fieldInfo[key]
        const signed = info.signed && typeof value === 'number'
        const text = signed && value > 0 ? '+' + display : display
        const shade = signed && value !== 0 ? (value > 0 ? 'np-up' : 'np-down') : ''
        stats.append(box('', el('dt', '', info.label), el('dd', shade, text)))
      }
      if (stats.childElementCount) section.append(stats)
      const commands = box('np-sheet-commands')
      for (const name of row.actions) {
        const action = actor.actions.find(a => a.name === name)
        if (!action) continue
        const args = rowArguments(action, row.item)
        const command = {
          kind: 'action', sessionId: session, revision: view.revision, requestId: crypto.randomUUID(),
          actor: actor.id, action: action.name, args,
        }
        const b = button(action.label, '', run, '', null)
        b.setAttribute('aria-label', action.label)
        b.dataset.sheetAction = action.name
        b.dataset.sheetKey = JSON.stringify([pane, row.item || i, name])
        commands.append(b)
        const shared = ctx.access && (directAction(action) || singleTarget(action))
        let verified, refusal
        function describe() {
          if (pending) return
          const message = [refusal, action.hint].filter(Boolean).join(' ')
          say(message || (args === null ? t('Выберите цель или укажите параметры.') : t('Выполнить действие.')), !!refusal, action.label)
        }
        function availability(reason) {
          if (epoch !== token) return
          refusal = reason
          actionButton(b, reason, action.hint)
          if (reason) b.setAttribute('aria-disabled', 'true')
          else b.removeAttribute('aria-disabled')
          if (b.matches(':hover,:focus')) describe()
        }
        function retry() {
          if (epoch !== token) return false
          verified = null
          availability('')
          b.dataset.npHint = t('Не удалось проверить действие. Повторите попытку.')
          return false
        }
        function validate() {
          if (verified) return verified
          verified = Promise.resolve().then(() => shared ? ctx.access.check(view, actor, action, args) : api.check(command)).then(result => {
            if (epoch !== token) return false
            if (result.code === 'RETRY') return retry()
            availability(actionReason(result))
            if (!result.ok) return false
            const costs = (result.costs ?? []).filter(c => c.amount > 0).map(c =>
              c.amount + ' ' + (view.entities[c.id]?.fieldInfo?.[c.field]?.label ?? c.field))
            if (costs.length) b.append(span('np-sheet-cost', '−' + costs.join(', −')))
            return true
          }, retry)
          return verified
        }
        if (!blocked && args !== null) {
          availability(tasks.length < 12 ? t('Проверка…') : '')
          tasks.push(validate)
        } else if (!blocked && shared) {
          availability(ctx.access.reason(actor, action, availability, b.dataset.sheetKey))
        } else availability(blocked)
        const explain = () => {
          if (args !== null && !blocked) void validate()
          describe()
        }
        b.addEventListener('focus', explain)
        b.addEventListener('pointerenter', explain)
        async function run() {
          if (pending || epoch !== token || b.disabled) return
          if (args === null) {
            close()
            ctx.start(action)
            return
          }
          pending = true
          dialog.setAttribute('aria-busy', 'true')
          try {
            const ok = await validate()
            if (epoch !== token) return
            if (!ok) return say(refusal || t('Не удалось проверить действие. Повторите попытку.'), true, action.label)
            const result = await ctx.dispatch(command)
            if (opened.get(api) !== controller) return
            if (!result?.ok) return say(result ? actionReason(result) : t('Стол изменился. Проверьте действие ещё раз.'), true)
            say(t('Выполнено — {action}', { action: action.label }))
          } catch (error) {
            if (epoch === token) say(error.message, true)
          } finally {
            pending = false
            dialog.removeAttribute('aria-busy')
          }
        }
      }
      if (commands.childElementCount) section.append(commands)
      if (section.childElementCount) body.append(section)
    }
    if (!body.childElementCount) body.append(note(t('Нет записей.')))
    body.scrollTop = top
    say(blocked || (tasks.length ? t('Наведите на действие, чтобы узнать условия.') : actor.label + ' · ' + active.label))
    if (focus) Array.from(dialog.querySelectorAll('[data-sheet-key]'))
      .find(el => el.dataset.sheetKey === focus)?.focus({ preventScroll: true })
    // Avoid a burst of simultaneous checks on a connected table. Very long
    // lists are checked on demand after the first visible actions.
    queueMicrotask(async () => {
      for (const check of tasks.slice(0, 12)) {
        if (epoch !== token) return
        await check()
      }
    })
  }
}
