import { t } from '../locale.js'
import { creationMenu } from './context-create.js'
import { actionIcon, box, button, head, icon, note, span } from './widgets.js'
import { canShare, costText, freeMovement, refusal } from './actions.js'
import { actionButton, actionReason, directAction, singleTarget } from './action-access.js'

const matches = (entity, type) => {
  const name = type?.replace(/\?$/, '')
  return !!entity && !!name && (entity.type === name || entity.ancestors?.includes(name))
}

// Only offer a shortcut if the complete command can be checked without
// inventing parameter values. The full form remains available on the side.
export function contextOffers(view, actor, target) {
  const who = target?.entity
  if (!actor || !target || (who && !Object.hasOwn(view.entities, who.id))) return []
  return actor.actions.flatMap(action => {
    if (action.panelOnly) return []
    const { input, params } = action
    let args, pick = false, group = false
    const keys = Object.keys(params)
    if (input?.kind === 'cell') {
      if (!view.map || target.x == null || target.y == null || target.cost == null || keys.length !== 2) return []
      if (input.movement && (!target.cost || (who && !canShare(view, actor.id, action, target)))) return []
      args = { [input.x]: target.x, [input.y]: target.y }
      pick = true
    } else if (input?.kind === 'entity') {
      if (keys.length !== 1 || (!who?.anonymous && !matches(who, params[input.param]))) return []
      args = { [input.param]: who.id }
      pick = true
    } else if (!input && who && keys.length === 1) {
      const field = keys[0], type = params[field]
      const element = /^Set<([^<>?]+)>\??$/u.exec(type)?.[1]
      group = !!element && action.groupParams?.includes(field) === true
      if (who.anonymous ? !group && !action.referenceParams?.includes(field) : !matches(who, group ? element : type)) return []
      args = { [field]: group ? [who.id] : who.id }
      pick = group
    } else if (!input && who?.id === actor.id && !keys.length) {
      args = {}
    } else return []
    return [{ action, args, pick, group }]
  })
}

export async function inspectOffer(api, view, actor, offer, valid, access) {
  const { action, args } = offer
  if (access && (directAction(action) || singleTarget(action))) return access.check(view, actor, action, args)
  const command = { sessionId: view.sessionId, revision: view.revision, requestId: crypto.randomUUID(),
    kind: 'action', actor: actor.id, action: action.name, args }
  let answer = await api.check(command)
  if (valid() && action.input?.movement && !answer.ok &&
      ['WHEN', 'RULE', 'COST', 'CELL'].includes(answer.code)) {
    answer = await api.check({ ...command, kind: 'route', requestId: crypto.randomUUID() })
  }
  return answer
}

// Gameplay shortcuts open the usual preview and recheck the selected target.
// GM visibility toggles apply immediately after a separate live-role check.
export function targetMenu(screen, api, access) {
  let active
  function close(restore = false) {
    const old = active
    if (!old) return
    active = null
    old.events.abort()
    old.menu.remove()
    if (restore && old.anchor.isConnected) old.anchor.focus({ preventScroll: true })
  }

  function show({ view, actor, target, anchor, event, blocked, choose, use, mark, note: personalNote, ping, existing, creation, importFile, visibility, edit }) {
    close()
    const menu = box('rn-target-menu')
    menu.setAttribute('role', 'menu')
    menu.tabIndex = -1
    const events = new AbortController()
    const current = active = { menu, events, anchor }
    const valid = () => active === current
    const rect = anchor.getBoundingClientRect()
    const click = event.clientX || event.clientY
    const x = click ? event.clientX : rect.right
    const y = click ? event.clientY : rect.top
    screen.append(menu)

    function locate() {
      const bounds = screen.getBoundingClientRect()
      const left = x + 7 + menu.offsetWidth > bounds.right - 6 ? x - menu.offsetWidth - 7 : x + 7
      menu.style.left = Math.max(6, Math.min(left - bounds.left, bounds.width - menu.offsetWidth - 6)) + 'px'
      menu.style.top = Math.max(6, Math.min(y - bounds.top - 10, bounds.height - menu.offsetHeight - 6)) + 'px'
    }
    const run = fn => () => {
      if (!valid()) return
      close()
      fn()
    }
    const item = (label, glyph, fn) => {
      const b = button(label, glyph, run(fn), 'rn-context-item', '')
      b.setAttribute('role', 'menuitem')
      b.tabIndex = -1
      return b
    }
    const title = text => {
      menu.setAttribute('aria-label', text)
      menu.replaceChildren(box('rn-line', head(text), button('', 'close', () => close(true), 'rn-flat rn-push', t('Закрыть меню'))))
      menu.focus({ preventScroll: true })
    }
    let branch
    function addEntry() {
      if (!creation) return
      branch?.hide()
      branch = creationMenu({ screen, parent: menu, target, ...creation, run, valid, signal: events.signal })
      menu.append(branch.trigger)
    }
    function controls(entity) {
      if (view.role !== 'gm' || !visibility) return false
      const group = box('rn-context-visibility')
      if (entity && !entity.anonymous) {
        const label = entity.hidden ? t('Открыть игрокам') : t('Скрыть от игроков')
        const toggle = item(label, entity.hidden ? 'eye' : 'blind', () =>
          visibility({ kind: 'hide', actor: entity.id, hidden: !entity.hidden }))
        toggle.dataset.contextVisibility = entity.id
        toggle.dataset.npHint = label + ' · ' + entity.label
        group.append(toggle)
      }
      for (const zone of target.zones ?? []) {
        const name = zone.label || zone.id
        const title = zone.portal
          ? zone.hidden ? t('Открыть портал «{name}»', { name }) : t('Скрыть портал «{name}»', { name })
          : zone.hidden ? t('Открыть зону «{name}»', { name }) : t('Скрыть зону «{name}»', { name })
        const toggle = item(title, zone.hidden ? 'eye' : 'blind', () =>
          visibility({ kind: 'zoneVisibility', id: zone.id, hidden: !zone.hidden }))
        toggle.dataset.contextZone = zone.id
        const hint = zone.portal ? t('Скрытый портал не предлагает переход.') :
          t('Скрытие убирает рисунок у игроков. Правила зоны сохраняются.')
        toggle.dataset.npHint = title + ' · ' + zone.id + ' · ' + hint
        toggle.setAttribute('aria-description', hint)
        group.append(toggle)
      }
      if (!group.childElementCount) return false
      menu.append(group)
      return true
    }
    function options(entity) {
      const selected = { ...target, entity }
      title(entity?.anonymous ? t('Неизвестная фигура') : entity?.label ?? t('Клетка {x}, {y}', { x: target.x, y: target.y }))
      addEntry()
      const managing = controls(entity)
      const toggle = existing && entity && existing.matches(entity)
      const offers = contextOffers(view, actor, selected)
        .filter(o => !toggle || o.action.name !== existing.name)
      if (blocked) menu.append(note(blocked))
      else if (offers.length) menu.append(box('rn-context-by', t('Действует') + ' · ', span('', actor.label)))
      if (toggle) {
        menu.append(item(existing.label(entity), 'check', () => existing.use(entity)))
      }
      const tasks = []
      for (const offer of offers) {
        const { action, group } = offer
        const b = item(action.label, actionIcon(action, actor.actions.indexOf(action)), () => use(offer, selected))
        b.dataset.contextAction = action.name
        b.setAttribute('aria-label', action.label)
        const reason = blocked || (!directAction(action) && !singleTarget(action) && access?.reason(actor, action))
        actionButton(b, reason || t('Проверка…'))
        const cost = span('rn-context-cost', reason ? t('Недоступно') : t('Проверка…'))
        b.append(cost)
        menu.append(b)
        if (reason) continue
        tasks.push(async () => {
          try {
            const answer = await inspectOffer(api, view, actor, offer, valid, access)
            if (!valid()) return
            actionButton(b, answer.ok ? '' : directAction(action) ? actionReason(answer)
              : refusal(answer, action.input?.movement, group && { available: true }))
            const free = freeMovement(view, action)
            cost.classList.toggle('rn-path-price', free)
            const text = answer.costs?.length ? costText(view, answer.costs, free) : ''
            const tag = group ? t('Группа') : answer.path ? t('Шагов {count}', { count: answer.path.length }) : ''
            cost.textContent = answer.ok ? [tag, text].filter(Boolean).join(' · ') || t('Доступно') : t('Недоступно')
          } catch {
            if (valid()) {
              actionButton(b, t('Не удалось проверить действие. Повторите попытку.'))
              cost.textContent = t('Нет ответа')
            }
          }
          if (valid()) locate()
        })
      }
      if (!managing && !creation && !blocked && !offers.length && !toggle) menu.append(note(t('Для этой цели нет быстрых действий.')))
      const footer = box('rn-context-footer')
      if (entity && !entity.anonymous) {
        const sheet = item(t('Открыть лист'), 'list', () => choose(entity))
        sheet.dataset.contextSheet = entity.id
        footer.append(sheet)
        if (view.role === 'gm' && edit) {
          const change = item(t('Изменить'), 'edit', () => edit(entity))
          change.dataset.contextEdit = entity.id
          change.dataset.npHint = t('Изменить в Мастерской') + ' · ' + entity.label
          footer.append(change)
        }
      }
      if (mark) {
        const pin = item(t('Отметка'), 'eye', mark)
        pin.dataset.contextMark = ''
        footer.append(pin)
      }
      if (ping) {
        const signal = item(t('Показать клетку'), 'aim', ping)
        signal.dataset.contextPing = ''
        signal.dataset.npHint = t('Показать клетку') + ' · Alt + ' + t('ЛКМ')
        footer.append(signal)
      }
      if (personalNote) {
        const personal = item(personalNote.label, 'book', personalNote.open)
        personal.dataset.contextNote = ''
        footer.append(personal)
      }
      if (importFile) {
        const load = item(t('Импорт'), 'import', importFile)
        load.dataset.contextImport = ''
        footer.append(load)
      }
      if (footer.childElementCount) menu.append(footer)
      locate()
      async function worker() {
        while (valid() && tasks.length) await tasks.shift()()
      }
      for (let n = 0; n < 3; n++) void worker()
    }

    if (target.stack?.length > 1) {
      title(t('Выберите фигуру'))
      addEntry()
      controls()
      for (const entity of target.stack.slice().reverse()) {
        const b = button(entity.anonymous ? t('Неизвестная фигура') : entity.label, 'group', () => options(entity), 'rn-context-item', '')
        b.setAttribute('role', 'menuitem')
        b.tabIndex = -1
        b.dataset.contextEntity = entity.id
        menu.append(b)
      }
      locate()
    } else options(target.entity)

    const outside = e => { if (!menu.contains(e.target) && !branch?.contains(e.target)) close() }
    const listen = (on, type, fn) => on.addEventListener(type, fn, { capture: true, signal: events.signal })
    listen(document, 'pointerdown', outside)
    listen(document, 'focusin', outside)
    const scroller = anchor.closest('.rn-scroll')
    if (scroller) {
      // A frame of camera follow may have scrolled before the click, but
      // its scroll event can arrive after this menu has already opened.
      const { scrollLeft, scrollTop } = scroller
      listen(scroller, 'scroll', () => {
        if (scrollLeft !== scroller.scrollLeft || scrollTop !== scroller.scrollTop) close()
      })
    }
    listen(window, 'resize', () => close())
    window.addEventListener('blur', () => close(), { signal: events.signal })
    menu.addEventListener('contextmenu', e => e.preventDefault())
    menu.addEventListener('keydown', e => {
      e.stopPropagation()
      if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault()
        return close(true)
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
      e.preventDefault()
      const rows = [...menu.querySelectorAll('[role=menuitem]:enabled')]
      const i = rows.indexOf(document.activeElement)
      const index = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1
        : e.key === 'ArrowDown' ? i + 1 : i < 0 ? rows.length - 1 : i - 1
      rows[(index + rows.length) % rows.length]?.focus()
    })
  }
  return { show, close }
}
