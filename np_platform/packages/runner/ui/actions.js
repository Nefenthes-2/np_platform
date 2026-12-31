import { t } from '../locale.js'
import { modifierText } from './modifiers.js'
import { actionButton, actionReason, directAction, singleTarget } from './action-access.js'
import { actionIcon, box, button, editor, el, head, icon, label, note, targets } from './widgets.js'
import { actionArea, distance, sight } from './camera.js'
import { isHex } from '../../engine/grid.js'

const cellKey = ({ x, y }) => x + ',' + y
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

// Только явно помеченное движком перемещение. Соседняя клетка сама
// по себе не превращает действие по площади или расстановку в ходьбу.
export function travelAction(view, id, name) {
  const actor = view?.entities[id], origin = actor?.position
  if (view?.mode?.flow !== 'free' || view.turns.mode !== 'free' || view.paused ||
      !view.map || !actor?.controlled || !origin || sight(view.map, origin.x, origin.y) !== 2) return
  return actor.actions.find(a => a.name === name && a.input?.kind === 'cell' && a.input.movement === true)
}

// Сохранять ввод можно до решения хоста. По клиентскому представлению
// нельзя судить, повлияли ли чужие команды на формулы или скрытую карту.
export function sameTravel(before, after, id, name) {
  const action = travelAction(before, id, name)
  if (!action || !after || before.sessionId !== after.sessionId || before.role !== after.role ||
      before.scene !== after.scene || before.map.board?.id !== after.map?.board?.id ||
      isHex(before.map) !== isHex(after.map) ||
      before.mode.id !== after.mode?.id || after.revision < before.revision) return false
  const next = travelAction(after, id, name)
  const a = before.entities[id].position, b = after.entities[id]?.position
  return !!next && a.x === b.x && a.y === b.y && JSON.stringify(action) === JSON.stringify(next)
}

export function occupants(target) {
  return target?.stack?.map(e => e.id) ?? (target?.entity ? [target.entity.id] : [])
}

export function canShare(view, id, action, target) {
  if (!target?.entity || !action?.input?.stackable || view.turns.mode !== 'free' || view.paused) return false
  const ids = occupants(target)
  return ids.length > 0 && ids.every(other => other !== id && view.roster?.includes(other))
}

// Сначала пытаемся остановиться на видимом участнике. Если места нет,
// отдельный запрос может проверить старый прямой путь до свободной клетки.
export function directionPath(origin, [dx, dy], at, passThrough, share, map) {
  // У стрелок вверх/вниз сохраняется столбец. Диагонали идут по прямой
  // через оба смещения odd-r, включая проход через занятую клетку.
  const diagonal = isHex(map) && Math.abs(dx) === 1 && Math.abs(dy) === 1
  if (!diagonal && Math.abs(dx) + Math.abs(dy) !== 1) return { message: t('Выберите направление.') }
  const path = []
  let { x, y } = origin
  do {
    x += diagonal ? (y & 1) + (dx < 0 ? -1 : 0) : dx
    y += dy
    const target = at(x, y)
    if (!target) return { message: t('Край карты. Выберите другое направление.') }
    if (target.light !== 2) return { message: t('Клетка вне поля зрения. Выберите видимую клетку.') }
    if (!target.cost) return { message: t('Непроходимая клетка.') }
    path.push({ x, y })
    if (!target.entity || (path.length === 1 && share?.(target))) return { path, target }
    if (passThrough !== true) return { message: refusal({ code: 'OCCUPIED' }, true) }
  } while (true)
}

export function samePath(a, b) {
  return !!a?.length && a.length === b?.length && a.every(({ x, y }, i) => x === b[i].x && y === b[i].y)
}

// На входе только положительная проверка выбранного шага или маршрута.
// Цепочка с участком в памяти карты не даёт права двигать по ней портрет.
export function predictedPath(view, cmd, path) {
  const action = travelAction(view, cmd.actor, cmd.action)
  if (!action || !cmd.args || cmd.sessionId !== view.sessionId ||
      !Number.isSafeInteger(cmd.revision) || cmd.revision < 0 || cmd.revision > view.revision) return
  const { x, y } = action.input
  const steps = cmd.kind === 'action' ? [{ x: cmd.args[x], y: cmd.args[y] }] : cmd.kind === 'route' && path
  if (!Array.isArray(steps) || !steps.length) return
  const busy = new Map()
  for (const e of Object.values(view.entities)) if (e.position) {
    const key = cellKey(e.position)
    if (!busy.has(key)) busy.set(key, [])
    busy.get(key).push(e)
  }
  let last = view.entities[cmd.actor].position
  for (const [i, step] of steps.entries()) {
    const through = action.input.passThrough === true && i < steps.length - 1
    const group = busy.get(cellKey(step))
    const share = group && cmd.revision === view.revision && i === steps.length - 1 &&
      canShare(view, cmd.actor, action, { entity: group[0], stack: group })
    if (!Number.isInteger(step.x) || !Number.isInteger(step.y) ||
        distance(view.map, last, step) !== 1 ||
        sight(view.map, step.x, step.y) !== 2 || !(view.map.tiles[step.y][step.x] > 0) ||
        (!through && group && !share)) return
    last = step
  }
  return steps
}

// Цена проверки суммирует траты до возможных пополнений. По ней
// нельзя вывести остаток на листе или наличие в правилах восстановления.
export function freeMovement(view, action) {
  return action?.input?.kind === 'cell' && action.input.movement === true &&
    (view.mode?.flow ?? view.turns?.mode) === 'free'
}

export function costText(view, costs, travel = false) {
  if (!costs?.length) return t('Без видимых затрат')
  const text = costs.map(({ id, field, amount }) => {
    const name = view.entities[id]?.fieldInfo?.[field]?.label ?? field
    return name + (travel ? ' ' : ' −') + amount
  }).join(' · ')
  return travel ? t('Цена пути · {cost}', { cost: text }) : text
}

export function refusal(answer, movement, group) {
  if (answer.code === 'OCCUPIED') return t('Клетка занята. Проверьте карту и выберите цель заново.')
  if (answer.code === 'STALE') return t('Состояние изменилось. Выберите цель заново.')
  if (['PAUSED', 'TURN', 'CONTROL', 'WHEN', 'COST', 'ACTION', 'FORBIDDEN', 'SESSION', 'RETRY'].includes(answer.code))
    return actionReason(answer)
  if (answer.code === 'CELL') return t('Клетка закрыта. Выберите другую.')
  // Уточняем только то, что видно на карте. Причины, скрытые ведущим,
  // не восстанавливаем из полей или имён правил конкретной игры.
  if (!answer.message || answer.message === 'Проверьте цель, параметры и доступные ресурсы') {
    if (group) return group.available
      ? t('Проверьте состав группы и доступные ресурсы.')
      : t('Сейчас действие недоступно. Список целей обновится автоматически.')
    return movement ? t('Пройти не удалось. Выберите ближнюю клетку или проверьте запас ресурсов.')
      : t('Цель недоступна. Проверьте расстояние и ресурсы или выберите другую цель.')
  }
  return answer.message
}

// A set contains no duplicates. NP Script processes members in the order
// selected. The rules decide which combinations, including an empty set, pass.
function targetGroup(name, type, view, change, declared) {
  const match = /^Set<([^<>?]+)>(\?)?$/u.exec(type)
  if (!match || (!declared && !targets(view, match[1]).length)) return
  const values = new Set(), options = new Map()
  // An empty collection and an omitted optional value can trigger different rules.
  let absent = !!match[2]
  const none = absent && button(t('Нет значения'), '', () => {
    absent = !absent
    changed = false
    values.clear()
    paint()
    change()
  }, 'rn-target-option')
  if (none) none.dataset.nullGroup = name
  const summary = note('')
  const list = box('rn-targets', none)
  const reset = button(t('Сбросить'), '', () => {
    changed = false
    absent = false
    values.clear()
    paint()
    change()
  }, 'rn-flat rn-push')
  reset.dataset.clearGroup = name
  const row = box('rn-target-group', box('rn-line', summary, reset), list)
  row.dataset.targetGroup = name
  row.setAttribute('role', 'group')
  row.setAttribute('aria-label', name)
  summary.setAttribute('aria-live', 'polite')
  let changed = false

  function paint() {
    summary.textContent = name + ' · ' + (!options.size ? t('Нет видимых целей') : absent ? t('Без значения')
      : t('Выбрано {count}', { count: values.size }))
    if (none) {
      none.setAttribute('aria-pressed', String(absent))
      none.classList.toggle('rn-target', absent)
    }
    reset.hidden = !changed && !values.size
    const position = new Map([...values].map((id, i) => [id, i + 1]))
    for (const [id, b] of options) {
      b.setAttribute('aria-pressed', String(values.has(id)))
      b.classList.toggle('rn-target', values.has(id))
      if (values.has(id)) b.dataset.targetOrder = position.get(id)
      else delete b.dataset.targetOrder
    }
  }

  function toggle(id) {
    if (!options.has(id)) return false
    absent = false
    if (values.has(id)) values.delete(id)
    else values.add(id)
    changed = false
    paint()
    change()
    return true
  }

  function update(next) {
    const choices = targets(next, match[1], declared)
    const visible = new Set(choices.map(e => e.id))
    for (const [id, b] of options) {
      if (visible.has(id)) continue
      b.remove()
      options.delete(id)
      if (values.delete(id)) changed = true
    }
    for (const { id, label } of choices) {
      if (options.has(id)) {
        const b = options.get(id)
        if (b.textContent !== label) b.querySelector('.rn-caption').textContent = b.dataset.npHint = label
        continue
      }
      const b = button(label, '', () => toggle(id), 'rn-target-option')
      b.dataset.targetMember = id
      options.set(id, b)
      list.append(b)
    }
    paint()
  }

  function read() {
    if (changed) throw Error(t('Одна из целей больше недоступна. Выберите состав заново или отмените действие.'))
    return absent ? null : [...values]
  }

  function hint(id) {
    if (!options.has(id)) return null
    return { chosen: values.has(id), text: values.has(id) ? t('Убрать из группы') : t('Добавить в группу') }
  }

  update(view)
  return { name, row, read, toggle, update, hint,
    readable: () => [...values].map(id => options.get(id)?.textContent).filter(Boolean).join(', '),
    get available() { return options.size > 0 } }
}

// Подсказки относятся к текущей версии мира. Уже выбранный свободный шаг
// живёт отдельно от фоновой проверки соседей до ответа или смены цели.
export function actionPicker({ panel, board, api, access, dispatch, cancel, report, inspect, canWalk }) {
  let current

  function clear() {
    current?.stop()
    current = null
    panel.replaceChildren()
    panel.hidden = true
    board.refresh()
  }

  function begin(view, entity, action, { focusInput = true, prefill } = {}) {
    clear()
    panel.hidden = false
    const input = action.input
    const destination = input?.kind === 'cell' && !!view.map
    const movement = destination && input.movement === true
    const travel = !!travelAction(view, entity.id, action.name)
    const area = destination && actionArea(input)
    const reference = input?.kind === 'entity'
    const selector = destination || reference
    const keyOf = target => destination ? (target?.x != null ? cellKey(target) : null)
      : reference ? target?.entity?.id : ''
    const bound = new Set(destination ? [input.x, input.y] : reference ? [input.param] : [])
    const fields = [], groups = []
    const form = el('form', 'rn-picker')
    form.append(box('rn-line', icon(actionIcon(action, entity.actions.indexOf(action))), head(action.label),
      button('', 'close', cancel, 'rn-flat rn-push', t('Отмена (Esc)'))))
    for (const [name, type] of Object.entries(action.params)) {
      if (bound.has(name)) continue
      const group = targetGroup(name, type, view, () => {
        if (current === active && !submitted) prepare()
      }, action.groupParams?.includes(name))
      if (group) {
        groups.push(group)
        form.append(group.row)
        continue
      }
      const control = editor(view, type, prefill && Object.hasOwn(prefill, name) ? prefill[name] : undefined,
        action.referenceParams?.includes(name))
      const row = label(name + ' · ' + type, control.field)
      fields.push({ ...control, row, name, type })
      form.append(row)
    }
    const mapGroup = !selector && groups.length === 1 ? groups[0] : null
    const instructions = mapGroup && note(t('Выберите цели на карте или в списке. Повторный выбор снимает отметку.'))
    if (mapGroup) form.append(instructions)
    const results = new Map(), buttons = new Map(), tasks = []
    const info = box('rn-preview')
    info.setAttribute('aria-live', 'polite')
    const confirm = button(t('Выполнить'), 'check', null, 'rn-primary', null)
    confirm.dataset.runner = 'confirm'
    confirm.type = 'submit'
    confirm.disabled = true
    if (movement) confirm.setAttribute('aria-keyshortcuts', 'Enter')
    const list = box('rn-targets')
    if (reference) form.append(list)
    if (area) form.append(note(t('Область · {area}. Цели определяют правила.', { area: area.label })))
    form.append(info, confirm)
    const moveHint = freeMovement(view, action) && action.hint
    if (moveHint) {
      if (!fields.length && !groups.length) form.classList.add('rn-simple-path')
      const hint = el('p', 'rn-move-hint', action.hint)
      form.append(hint)
    }
    panel.append(form)
    let generation = 0, choice, args, checking = false, submitted = false, dragging = false
    let frame, timer, dragTimer, routeTimer, requestId, immediate, intent, path = new Set()
    let firstPress, confirmed
    const resultFor = key => intent && intent.key === key ? intent.result : results.get(key)
    const active = current = { select, hint, confirm, mapGroup, rebase, stop, chosen: () => !!choice,
      area: () => area && { area, choice },
      stopAuto: keepPress => {
        if (!keepPress) firstPress = null
        confirmed = null
        if (!immediate) return
        immediate = null
        queueMicrotask(pump)
      } }
    const placeholder = reference ? t('Выберите цель на карте или в списке.') : movement
      ? t('Выберите клетку. Бирюзой отмечен один шаг.') : t('Выберите клетку на карте.')

    function updateTargets() {
      if (!reference) return
      const choices = targets(view, action.params[input.param], true)
      const ids = new Set(choices.map(item => item.id))
      for (const [id, b] of buttons) if (!ids.has(id)) { b.remove(); buttons.delete(id) }
      if (!ids.size) return list.replaceChildren(note(t('Нет видимых объектов нужного типа.')))
      list.querySelector('.rn-note')?.remove()
      for (const { id, label } of choices) {
        if (buttons.has(id)) {
          const b = buttons.get(id)
          if (b.textContent !== label) b.querySelector('.rn-caption').textContent = label
          continue
        }
        const b = button(label, '', () => select({ entity: view.entities[id] }), 'rn-target-option', null)
        b.dataset.target = id
        buttons.set(id, b)
        list.append(b)
      }
    }

    function envelope(kind) {
      const chosen = kind !== 'cells' && intent
      return { kind, sessionId: view.sessionId, revision: chosen ? intent.revision : view.revision,
        requestId: chosen ? intent.requestId : requestId, actor: entity.id, action: action.name }
    }

    function command(target, kind = 'action') {
      const boundArgs = destination ? { [input.x]: target.x, [input.y]: target.y }
        : reference ? { [input.param]: target.entity.id } : {}
      return { ...envelope(kind), args: { ...args, ...boundArgs } }
    }

    function refresh() {
      if (current !== active) return
      if (mapGroup) instructions.hidden = !mapGroup.available
      const chosen = !selector || !!choice
      const result = chosen && resultFor(keyOf(choice))
      const steps = result?.path
      path = new Set(steps?.map(cellKey))
      board.refresh()
      for (const [id, b] of buttons) {
        const answer = results.get(id)
        b.classList.toggle('rn-allowed', !!answer?.ok)
        b.classList.toggle('rn-target', id === keyOf(choice))
        b.setAttribute('aria-pressed', String(id === keyOf(choice)))
        b.disabled = submitted || !answer?.ok
        b.setAttribute('aria-label', b.textContent)
        b.dataset.npHint = submitted ? t('Выполняется…') : !args ? t('Укажите параметры действия.')
          : answer?.text ?? t('Проверка цели')
        b.setAttribute('aria-description', b.dataset.npHint)
      }
      for (const group of groups)
        for (const button of group.row.querySelectorAll('button')) button.disabled = submitted
      const caption = submitted ? t('Выполняется…') : steps
        ? t('Пройти маршрут') : movement ? t('Сделать шаг') : t('Выполнить')
      confirm.querySelector('.rn-caption').textContent = caption
      confirm.setAttribute('aria-label', caption)
      const title = choice ? (destination ? '(' + choice.x + ', ' + choice.y + ')' :
        buttons.get(choice.entity.id)?.textContent ?? choice.entity.label) : ''
      const waiting = !args ? t('Укажите параметры действия.') : confirmed
        ? t('Проверяем путь перед движением. Esc для отмены.') : t('Проверка…')
      const any = [...results.values()].some(entry => entry.ok)
      const none = !any && !checking && !tasks.length && results.size
      const fallback = none ? movement ? t('Нет доступных шагов. Проверьте ресурсы.')
        : reference ? actionReason({ code: 'NO_TARGET' }) : t('Нет доступных целей. Выберите вариант для проверки.') : placeholder
      // Подсказка соседней клетки могла прийти ещё до выбора цели.
      const together = result?.ok && movement && choice && canShare(view, entity.id, action, choice) &&
        (!steps || cellKey(steps.at(-1)) === keyOf(choice))
      const text = chosen ? (together ? t('Вместе') + ' · ' : '') + (result?.text || waiting) : args ? fallback : waiting
      actionButton(confirm, submitted ? t('Выполняется…') : dragging ? t('Дождитесь окончания перетаскивания.')
        : result?.ok ? '' : text, moveHint)
      if (movement && !confirm.disabled) confirm.dataset.npHint = t('Подтвердить движение (Enter или двойной щелчок по клетке)')
      info.classList.toggle('rn-negative', result?.ok === false || (!chosen && !!none))
      const prefix = title && title + ' · '
      if (info.textContent !== prefix + text) info.replaceChildren(prefix && el('strong', '', prefix), text)
      active.summary = {
        label: caption, ready: !confirm.disabled, reason: confirm.disabled ? confirm.dataset.npHint : '',
        text: [action.label, mapGroup && mapGroup.readable(), prefix + text].filter(Boolean).join(' · ')
      }
      inspect()
      // Второй щелчок подтверждает уже начатую проверку. Для очереди,
      // отрицательного ответа и повторного входа в refresh команды нет.
      if (confirmed && result?.ok != null && confirmed === keyOf(choice)) {
        confirmed = null
        if (result.ok && !confirm.disabled && sameArgs() && canWalk(entity.id)) confirm.click()
        return
      }
      // Одиночный щелчок выполняет только бесплатный соседний шаг.
      if (immediate && result && immediate === keyOf(choice)) {
        immediate = null
        if (result.ok && result.free && !confirm.disabled && canWalk(entity.id)) confirm.click()
        else queueMicrotask(pump)
      }
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(() => { frame = null; refresh() })
    }

    async function check(cmd) {
      try {
        if (access && (directAction(action) || singleTarget(action))) return await access.check(view, entity, action, cmd.args)
        return await api.check(cmd)
      } catch { return { ok: false, code: 'RETRY' } }
    }

    function describe(key, answer, kind = 'action') {
      const { ok, costs } = answer
      const path = ok && kind === 'route' ? answer.path : undefined
      const end = path?.at(-1)
      const stop = end && key !== cellKey(end) ? t('Остановка в ({x}, {y})', { x: end.x, y: end.y }) + ' · ' : ''
      const text = ok ? stop + (path ? t('Шагов {count}', { count: path.length }) + ' · ' : '') +
        costText(view, costs, freeMovement(view, action)) : directAction(action) ? actionReason(answer)
          : refusal(answer, movement, mapGroup)
      const free = kind === 'action' && Array.isArray(costs) && !costs.length
      const adjustment = ok && modifierText(answer.modifier)
      return { ok, text: adjustment ? text + ' · ' + adjustment : text, path, kind, free }
    }

    function save(key, answer) {
      results.set(key, describe(key, answer))
    }

    function blocked(target) {
      if (destination && target.cost == null) return t('Клетка ещё не разведана.')
      if (!movement) return
      if (target.entity && !canShare(view, entity.id, action, target)) return t('Клетка занята. Выберите свободную клетку.')
      if (!target.cost) return t('Клетка закрыта. Выберите другую.')
    }

    // Не даём запоздалому пакету подсказок подменить выбранную цель.
    // Держим исходные revision и requestId даже при новом состоянии стола.
    function aim(target, delay) {
      const key = keyOf(target)
      const pending = intent = { key, light: target.light, occupants: occupants(target), revision: view.revision, requestId: crypto.randomUUID() }
      const reason = blocked(target)
      if (reason) return pending.result = { ok: false, text: reason, blocked: true }
      const hint = results.get(key)
      if (hint?.ok) return pending.result = hint
      const run = async () => {
        if (intent !== pending) return
        let kind = 'action', answer
        const far = distance(view.map, entity.position, target) > 1
        if (!hint?.directMiss && target.light === 2 && (!far || (!isHex(view.map) && pending.revision === view.revision))) {
          answer = await check(command(target))
          if (intent !== pending) return
        }
        // Только проверка обхода. У пути всегда отдельное подтверждение.
        if (!answer || (!answer.ok && (['WHEN', 'RULE', 'COST', 'CELL'].includes(answer.code) ||
            (far && answer.code === 'STALE')))) {
          kind = 'route'
          answer = await check(command(target, kind))
          if (intent !== pending) return
        }
        pending.result = describe(key, answer, kind)
        refresh()
      }
      if (delay) dragTimer = setTimeout(run, 80)
      else run()
    }

    // Прямые цели проверяем пачкой. Прокладка пути выполняется только
    // для выбранной клетки, без отправки маршрута от клиента ведущему.
    function resolveChoice() {
      if (travel || !choice || !args || !destination) return
      const key = keyOf(choice)
      const result = results.get(key)
      if (!result?.directMiss || result.pending) return
      const version = generation
      const kind = movement ? 'route' : 'action'
      const run = async () => {
        if (current !== active || version !== generation || keyOf(choice) !== key) return
        result.pending = true
        const answer = await check(command(choice, kind))
        if (current !== active || version !== generation) return
        results.set(key, describe(key, answer, kind))
        if (keyOf(choice) === key) refresh()
      }
      clearTimeout(routeTimer)
      if (dragging) routeTimer = setTimeout(run, 65)
      else run()
    }

    async function pump() {
      if (checking || current !== active || immediate || submitted) return
      checking = true
      while (current === active && tasks.length) {
        const version = generation
        const batch = destination && !!view.mode
        const chunk = tasks.splice(0, batch ? 128 : 6)
        if (batch) {
          const cells = chunk.map(({ x, y }) => ({ x, y }))
          const reply = await check({ ...envelope('cells'), args, cells })
          if (current !== active) return
          if (version !== generation) continue
          const allowed = new Map(reply.cells?.map(cell => [cellKey(cell), cell]))
          for (const cell of cells) {
            const key = cellKey(cell)
            if (!reply.ok) save(key, reply)
            else if (allowed.has(key)) save(key, { ok: true, costs: allowed.get(key).costs })
            else results.set(key, { directMiss: true })
          }
          resolveChoice()
        } else {
          await Promise.all(chunk.map(async target => {
            const answer = await check(command(target))
            if (current !== active || version !== generation) return
            save(keyOf(target), answer)
          }))
        }
        if (current !== active) return
        schedule()
        if (tasks.length) await pause(batch ? 210 : 23)
      }
      checking = false
    }

    function enqueue(target, priority = false) {
      const key = keyOf(target)
      if (!args || key == null || (reference && !buttons.has(key)) || key === intent?.key) return
      if (results.has(key)) {
        if (priority && results.get(key).queued) {
          const i = tasks.findIndex(item => keyOf(item) === key)
          if (i > 0) tasks.unshift(...tasks.splice(i, 1))
        }
        return
      }
      const text = blocked(target)
      if (text) return results.set(key, { ok: false, text })
      results.set(key, { queued: true })
      priority ? tasks.unshift(target) : tasks.push(target)
      if (tasks.length === 1) queueMicrotask(pump)
    }

    function hint(target) {
      if (mapGroup) return mapGroup.hint(target.entity?.id)
      if (!selector) return null
      if (destination && target.cost != null && (!movement || (target.cost && (!target.entity || canShare(view, entity.id, action, target))))) {
        // Большая карта не превращается в список сетевых запросов. Дальнюю
        // цель проверяем отдельно при выборе. Эффекты на клетках сохраняют
        // свою область применения, в том числе занятые фигурами клетки.
        const near = !entity.position || distance(view.map, entity.position, target) <= 1
        if (!movement || near || !view.mode) enqueue(target)
      }
      const key = keyOf(target)
      const result = resultFor(key)
      const chosen = !!choice && keyOf(choice) === key
      return { ...result, ok: result?.path ? undefined : result?.ok, chosen,
        trail: path.has(key), text: result?.directMiss && chosen ? t('Проверка…') : result?.text }
    }

    function select(target, drag = false, auto = false, event) {
      if (submitted) return
      if (mapGroup) {
        if (!mapGroup.toggle(target.entity?.id))
          report(mapGroup.available ? t('Выберите подходящую фигуру из списка.') : t('Нет видимых целей.'), true)
        return
      }
      if (!selector) return
      if (reference && !buttons.has(target.entity?.id)) return report(t('Выберите объект подходящего типа.'), true)
      if (destination && target.x == null) return report(t('Выберите клетку на карте.'), true)
      if (drag && dragging && keyOf(choice) === keyOf(target)) return
      const mouse = movement && !drag && !dragging && args && event?.detail > 0 && event.button === 0 &&
        (!event.pointerType || event.pointerType === 'mouse') &&
        !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
      const key = keyOf(target)
      // Native click counts respect the user's OS speed. During a redraw
      // the new button can receive a new count, but its cell must still match.
      // After a quoted route was invalidated, the first gesture on that
      // destination only asks for a fresh quote, even if it is a double click.
      const review = intent?.result?.blocked && key === intent.key
      const twice = mouse && !review && firstPress && key === firstPress.key && key === keyOf(choice) &&
        (event.detail === 2 || (event.detail === 1 && event.timeStamp - firstPress.time <= 430))
      firstPress = mouse && !review && !twice && event.detail === 1 ? { key, time: event.timeStamp } : null
      confirmed = null
      if (twice) {
        immediate = null
        confirmed = key
        refresh()
        return
      }
      const release = dragging && !drag && intent?.key === keyOf(target)
      dragging = drag
      immediate = auto && !review && travel && !drag && !fields.length && !groups.length &&
        distance(view.map, entity.position, target) === 1 ? keyOf(target) : null
      choice = target
      if (!release) clearTimeout(dragTimer)
      const assess = () => {
        if (current !== active || choice !== target) return
        enqueue(target, true)
        resolveChoice()
      }
      // На быстром пути мимо фишки проходит много дальних клеток.
      // Движок проверяет остановку курсора и финальную точку отпускания.
      const delay = drag && movement && entity.position && !results.has(keyOf(target)) &&
        distance(view.map, entity.position, target) > 1
      if (travel) {
        if (args && !release) aim(target, delay)
      } else if (delay) dragTimer = setTimeout(() => { assess(); refresh() }, 80)
      else assess()
      refresh()
      if (!drag && !auto) confirm.scrollIntoView({ block: 'nearest' })
    }

    function resetHints() {
      generation++
      results.clear()
      tasks.length = 0
    }

    function stop() {
      resetHints()
      intent = immediate = firstPress = confirmed = null
      cancelAnimationFrame(frame)
      frame = null
      clearTimeout(timer)
      clearTimeout(dragTimer)
      clearTimeout(routeTimer)
      args = null
    }

    function prepare() {
      stop()
      requestId = crypto.randomUUID()
      if (fields.every(item => item.field.validity.valid)) {
        try { args = Object.fromEntries([...fields, ...groups].map(item => [item.name, item.read()])) }
        catch (error) {
          refresh()
          info.textContent = error.message
          return
        }
      }
      if (travel && choice && args) aim(choice)
      else if (!selector || choice) enqueue(choice, true)
      for (const id of buttons.keys()) enqueue({ entity: view.entities[id] })
      refresh()
    }

    function sameArgs() {
      try {
        return [...fields, ...groups].every(item => JSON.stringify(item.read()) === JSON.stringify(args[item.name]))
      } catch { return false }
    }

    function rebase(next, actor, offer) {
      if (isHex(view.map) !== isHex(next.map) || freeMovement(view, action) !== freeMovement(next, offer)) return false
      if (!actor || !offer || actor.id !== entity.id || action.name !== offer.name) return false
      if (travel) {
        if (!sameTravel(view, next, actor.id, offer.name)) return false
      } else if (submitted || dragging || JSON.stringify(action) !== JSON.stringify(offer)) return false
      const revisionChanged = next.revision !== view.revision
      const priceChanged = movement && choice && revisionChanged &&
        [choice, ...(resultFor(keyOf(choice))?.path ?? [])].some(({ x, y }) => {
          const old = view.map.tiles[y]?.[x], value = next.map.tiles[y]?.[x]
          return old != null && value != null && value !== old
        })
      // A paid route needs both clicks in the same revision. A free,
      // one-click neighbour step already has its own intent, validated by
      // the host against the original revision and the current position.
      const interrupted = revisionChanged && !!confirmed
      if (revisionChanged) firstPress = confirmed = null
      view = next
      entity = actor
      action = offer
      updateTargets()
      for (const group of groups) group.update(view)
      for (const item of fields) {
        if (item.field.tagName !== 'SELECT' || item.type === 'Boolean') continue
        const edit = editor(view, item.type, item.field.value, action.referenceParams?.includes(item.name))
        if (item.field.isEqualNode(edit.field)) continue
        const focused = document.activeElement === item.field
        item.field.replaceWith(edit.field)
        Object.assign(item, edit)
        if (focused) item.field.focus({ preventScroll: true })
      }
      if (choice && reference) {
        const id = keyOf(choice)
        choice = buttons.has(id) ? { entity: view.entities[id] } : null
      } else if (choice && destination) {
        const { x, y } = choice
        choice = board.at(x, y)
        if (!travel && priceChanged) {
          choice = null
          report(t('Цена прохода изменилась. Выберите клетку заново.'))
        }
      }
      if (travel) {
        if (!submitted && intent) {
          if (!choice || !sameArgs()) return false
          const currentIds = occupants(choice)
          const changed = currentIds.length !== intent.occupants.length || currentIds.some((id, i) => intent.occupants[i] !== id)
          const lostPath = intent.result?.path?.some(step => !sight(view.map, step.x, step.y))
          const text = blocked(choice) || ((lostPath || choice.light !== intent.light) && t('Обзор изменился. Выберите клетку заново.')) ||
            (changed && (currentIds.length ? t('Клетка занята. Выберите её заново.') : t('Клетка освободилась. Выберите её заново.'))) ||
            (priceChanged && t('Цена прохода изменилась. Выберите клетку заново.')) ||
            (interrupted && !intent.result && t('Состояние изменилось. Выберите клетку заново.'))
          if (text || intent.result?.blocked) {
            immediate = confirmed = firstPress = null
            intent = { ...intent, result: { ok: false, blocked: true,
              text: text || intent.result.text || t('Состояние изменилось. Выберите клетку заново.') } }
          }
        }
        resetHints()
        requestId = crypto.randomUUID()
        refresh()
      } else prepare()
      return true
    }

    form.addEventListener('input', () => {
      stop()
      refresh()
      timer = setTimeout(prepare, 160)
    })
    form.addEventListener('submit', async event => {
      event.preventDefault()
      if (confirm.disabled || current !== active || submitted) return
      const result = resultFor(keyOf(choice))
      if (!result?.ok) return
      submitted = true
      firstPress = confirmed = immediate = null
      refresh()
      try {
        const answer = await dispatch(command(choice, result.kind), result.path)
        if (current === active && (answer?.ok || travel)) cancel()
      } finally {
        submitted = false
        if (current === active) refresh()
      }
    })
    updateTargets()
    prepare()
    panel.scrollIntoView({ block: 'nearest' })
    if (focusInput) fields[0]?.field.focus()
  }

  return {
    begin, clear,
    active: () => !!current,
    chosen: () => current?.chosen(),
    summary: () => current?.summary,
    stopAuto: keepPress => current?.stopAuto(keepPress),
    choosingGroup: () => !!current?.mapGroup,
    groupPrompt: () => current?.mapGroup?.available ? t('Выберите цели') : t('Нет видимых целей'),
    rebase: (...args) => current?.rebase(...args),
    pick: (...args) => current?.select(...args),
    hint: target => current?.hint(target),
    area: () => current?.area(),
    submit: () => current?.confirm.click(),
  }
}
