import { actionIcon, box, button, editor, el, head, icon, label, note, targets } from './widgets.js'
import { actionArea } from './camera.js'

const cellKey = ({ x, y }) => x + ',' + y
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

export function costText(view, costs) {
  return costs?.map(({ id, field, amount }) => {
    const entity = view.entities[id]
    return (entity?.fieldInfo?.[field]?.label ?? field) + ' −' + amount
  }).join(' · ') || 'Без видимых затрат'
}

export function refusal(answer, movement, group) {
  if (answer.code === 'STALE') return 'Состояние изменилось. Выберите цель заново.'
  if (answer.code === 'TURN') return 'Дождитесь своего хода.'
  if (answer.code === 'CONTROL') return 'Управление изменилось. Проверьте персонажа в комнате.'
  // Уточняем только то, что видно на карте. Причины, скрытые ведущим,
  // не восстанавливаем из полей или имён правил конкретной игры.
  if (!answer.message || answer.message === 'Проверьте цель, параметры и доступные ресурсы') {
    if (group) return group.available
      ? 'Проверьте состав группы и доступные ресурсы.'
      : 'Сейчас действие недоступно. Список целей обновится автоматически.'
    return movement ? 'Пройти не удалось. Выберите ближнюю клетку или проверьте запас ресурсов.'
      : 'Цель недоступна. Проверьте расстояние и ресурсы или выберите другую цель.'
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
  const none = absent && button('Нет значения', '', () => {
    absent = !absent
    changed = false
    values.clear()
    paint()
    change()
  }, 'rn-target-option')
  if (none) none.dataset.nullGroup = name
  const summary = note('')
  const list = box('rn-targets', none)
  const reset = button('Сбросить', '', () => {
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
    summary.textContent = name + (!options.size ? ' · Нет видимых целей' : absent ? ' · Без значения' : ' · Выбрано ' + values.size)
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
    const choices = targets(next, match[1])
    const visible = new Set(choices.map(e => e.id))
    for (const [id, b] of options) {
      if (visible.has(id)) continue
      b.remove()
      options.delete(id)
      if (values.delete(id)) changed = true
    }
    for (const { id, label } of choices) {
      if (options.has(id)) continue
      const b = button(label, '', () => toggle(id), 'rn-target-option')
      b.dataset.targetMember = id
      options.set(id, b)
      list.append(b)
    }
    paint()
  }

  function read() {
    if (changed) throw Error('Одна из целей больше недоступна. Выберите состав заново или отмените действие.')
    return absent ? null : [...values]
  }

  function hint(id) {
    if (!options.has(id)) return null
    return { chosen: values.has(id), text: values.has(id) ? 'Убрать из группы' : 'Добавить в группу' }
  }

  update(view)
  return { name, row, read, toggle, update, hint, get available() { return options.size > 0 } }
}

// Подсказки принадлежат конкретной версии мира. При обновлении сохраняем
// намерение игрока, но заново проверяем выбранную цель перед подтверждением.
export function actionPicker({ panel, board, api, dispatch, cancel, report, inspect, canWalk }) {
  let current

  function clear() {
    current?.stop()
    current = null
    panel.replaceChildren()
    panel.hidden = true
    board.refresh()
  }

  function begin(view, entity, action) {
    clear()
    panel.hidden = false
    const input = action.input
    const destination = input?.kind === 'cell' && !!view.map
    const movement = destination && input.movement === true
    const area = destination && actionArea(input)
    const reference = input?.kind === 'entity'
    const selector = destination || reference
    const keyOf = target => destination ? (target?.x != null ? cellKey(target) : null)
      : reference ? target?.entity?.id : ''
    const bound = new Set(destination ? [input.x, input.y] : reference ? [input.param] : [])
    const fields = [], groups = []
    const form = el('form', 'rn-picker')
    form.append(box('rn-line', icon(actionIcon(action, entity.actions.indexOf(action))), head(action.label),
      button('', 'close', cancel, 'rn-flat rn-push', 'Отмена (Esc)')))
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
      const control = editor(view, type)
      const row = label(name + ' · ' + type, control.field)
      fields.push({ ...control, row, name, type })
      form.append(row)
    }
    const mapGroup = !selector && groups.length === 1 ? groups[0] : null
    const instructions = mapGroup && note('Выберите цели на карте или в списке. Повторный выбор снимает отметку.')
    if (mapGroup) form.append(instructions)
    const results = new Map(), buttons = new Map(), tasks = []
    const info = box('rn-preview')
    info.setAttribute('aria-live', 'polite')
    const confirm = button('Выполнить', 'check', null, 'rn-primary')
    confirm.dataset.runner = 'confirm'
    confirm.type = 'submit'
    confirm.disabled = true
    const list = box('rn-targets')
    if (reference) form.append(list)
    if (area) form.append(note('Область · ' + area.label + '. Цели определяют правила.'))
    form.append(info, confirm)
    panel.append(form)
    let generation = 0, choice, args, checking = false, submitted = false, dragging = false
    let frame, timer, dragTimer, routeTimer, requestId, immediate, path = new Set()
    const active = current = { select, hint, confirm, mapGroup, rebase, stop,
      area: () => area && { area, choice },
      stopAuto: () => { immediate = null }, preview: () => results.get(keyOf(choice)) }
    const placeholder = reference ? 'Выберите цель на карте или в списке.' : movement
      ? 'Выберите клетку. Бирюзой отмечен один шаг.' : 'Выберите клетку на карте.'

    function updateTargets() {
      if (!reference) return
      const choices = targets(view, action.params[input.param])
      const ids = new Set(choices.map(item => item.id))
      for (const [id, b] of buttons) if (!ids.has(id)) { b.remove(); buttons.delete(id) }
      if (!ids.size) return list.replaceChildren(note('Нет видимых объектов нужного типа.'))
      list.querySelector('.rn-note')?.remove()
      for (const { id, label } of choices) {
        if (buttons.has(id)) continue
        const b = button(label, '', () => select({ entity: view.entities[id] }), 'rn-target-option')
        b.dataset.target = id
        buttons.set(id, b)
        list.append(b)
      }
    }

    function envelope(kind) {
      return { kind, sessionId: view.sessionId, revision: view.revision, requestId, actor: entity.id, action: action.name }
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
      const result = chosen && results.get(keyOf(choice))
      const steps = result?.path
      path = new Set(steps?.map(cellKey))
      board.refresh()
      for (const [id, b] of buttons) {
        const answer = results.get(id)
        b.classList.toggle('rn-allowed', !!answer?.ok)
        b.classList.toggle('rn-target', id === keyOf(choice))
        b.setAttribute('aria-pressed', String(id === keyOf(choice)))
        b.title = answer?.text ?? 'Проверка цели'
      }
      for (const group of groups)
        for (const button of group.row.querySelectorAll('button')) button.disabled = submitted
      confirm.disabled = submitted || dragging || !result?.ok
      confirm.querySelector('.rn-caption').textContent = submitted ? 'Выполняется…' : steps
        ? 'Пройти маршрут' : movement ? 'Сделать шаг' : 'Выполнить'
      const title = choice ? (destination ? '(' + choice.x + ', ' + choice.y + ')' : choice.entity.label) : ''
      const waiting = args ? 'Проверка…' : 'Укажите параметры действия.'
      const any = [...results.values()].some(entry => entry.ok)
      const none = !any && !checking && !tasks.length && results.size
      const fallback = none ? movement ? 'Нет доступных шагов. Проверьте ресурсы.'
        : 'Нет доступных целей. Выберите вариант для проверки.' : placeholder
      const text = chosen ? result?.text || waiting : args ? fallback : waiting
      info.classList.toggle('rn-negative', result?.ok === false || (!chosen && !!none))
      const prefix = title && title + ' · '
      if (info.textContent !== prefix + text) info.replaceChildren(prefix && el('strong', '', prefix), text)
      inspect()
      // Только непосредственный свободный шаг по явному клику. Маршрут,
      // цена, смена ревизии или открытый диалог требуют нового подтверждения.
      if (immediate && result?.ok && !confirm.disabled && immediate === keyOf(choice)) {
        immediate = null
        if (result.free && canWalk(entity.id)) confirm.click()
      }
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(() => { frame = null; refresh() })
    }

    async function check(cmd) {
      try { return await api.check(cmd) }
      catch (error) { return { ok: false, message: error.message } }
    }

    function save(key, answer, kind = 'action') {
      const { ok, costs } = answer
      const path = ok && kind === 'route' ? answer.path : undefined
      const end = path?.at(-1)
      const stop = end && key !== cellKey(end) ? 'Остановка в (' + end.x + ', ' + end.y + ') · ' : ''
      const text = ok ? stop + (path ? 'Шагов ' + path.length + ' · ' : '') + costText(view, costs) : refusal(answer, movement, mapGroup)
      const free = kind === 'action' && Array.isArray(costs) && !costs.length
      results.set(key, { ok, text, path, kind, free })
    }

    // Прямые цели проверяем пачкой. Прокладка пути выполняется только
    // для выбранной клетки, без отправки маршрута от клиента ведущему.
    function resolveChoice() {
      if (!choice || !args || !destination) return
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
        save(key, answer, kind)
        if (keyOf(choice) === key) refresh()
      }
      clearTimeout(routeTimer)
      if (dragging) routeTimer = setTimeout(run, 65)
      else run()
    }

    async function pump() {
      if (checking || current !== active) return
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
      if (!args || key == null || (reference && !buttons.has(key))) return
      if (results.has(key)) {
        if (priority && results.get(key).queued) {
          const i = tasks.findIndex(item => keyOf(item) === key)
          if (i > 0) tasks.unshift(...tasks.splice(i, 1))
        }
        return
      }
      if (destination && target.cost == null) {
        results.set(key, { ok: false, text: 'Клетка ещё не разведана.' })
        return
      }
      if (movement && (!target.cost || target.entity)) {
        const text = target.entity ? 'Клетка занята · ' + target.entity.label : 'Клетка закрыта. Выберите другую.'
        results.set(key, { ok: false, text })
        return
      }
      results.set(key, { queued: true })
      priority ? tasks.unshift(target) : tasks.push(target)
      if (tasks.length === 1) queueMicrotask(pump)
    }

    function hint(target) {
      if (mapGroup) return mapGroup.hint(target.entity?.id)
      if (!selector) return null
      if (destination && target.cost != null && (!movement || (target.cost && !target.entity))) {
        // Большая карта не превращается в список сетевых запросов. Дальнюю
        // цель проверяем отдельно при выборе. Эффекты на клетках сохраняют
        // свою область применения, в том числе занятые фигурами клетки.
        const near = !entity.position || Math.max(Math.abs(target.x - entity.position.x),
          Math.abs(target.y - entity.position.y)) <= 1
        if (!movement || near || !view.mode) enqueue(target)
      }
      const key = keyOf(target)
      const result = results.get(key)
      const chosen = !!choice && keyOf(choice) === key
      return { ...result, ok: result?.path ? undefined : result?.ok, chosen,
        trail: path.has(key), text: result?.directMiss && chosen ? 'Проверка…' : result?.text }
    }

    function select(target, drag = false, auto = false) {
      if (submitted) return
      if (mapGroup) {
        if (!mapGroup.toggle(target.entity?.id))
          report(mapGroup.available ? 'Выберите подходящую фигуру из списка.' : 'Нет видимых целей.', true)
        return
      }
      if (!selector) return
      if (reference && !buttons.has(target.entity?.id)) return report('Выберите объект подходящего типа.', true)
      if (destination && target.x == null) return report('Выберите клетку на карте.', true)
      if (drag && dragging && keyOf(choice) === keyOf(target)) return
      dragging = drag
      immediate = auto && movement && !drag && !fields.length && !groups.length ? keyOf(target) : null
      choice = target
      clearTimeout(dragTimer)
      const assess = () => {
        if (current !== active || choice !== target) return
        enqueue(target, true)
        resolveChoice()
      }
      // На быстром пути мимо фишки проходит много дальних клеток.
      // Движок проверяет остановку курсора и финальную точку отпускания.
      if (drag && movement && entity.position && !results.has(keyOf(target)) &&
        Math.max(Math.abs(target.x - entity.position.x), Math.abs(target.y - entity.position.y)) > 1)
        dragTimer = setTimeout(() => { assess(); refresh() }, 80)
      else assess()
      refresh()
      if (!drag && !auto) confirm.scrollIntoView({ block: 'nearest' })
    }

    function stop() {
      generation++
      immediate = null
      cancelAnimationFrame(frame)
      frame = null
      clearTimeout(timer)
      clearTimeout(dragTimer)
      clearTimeout(routeTimer)
      results.clear()
      tasks.length = 0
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
      if (!selector || choice) enqueue(choice, true)
      for (const id of buttons.keys()) enqueue({ entity: view.entities[id] })
      refresh()
    }

    function rebase(next, actor, offer) {
      if (submitted || dragging || !actor || !offer || actor.id !== entity.id ||
        action.name !== offer.name || JSON.stringify(action) !== JSON.stringify(offer)) return false
      view = next
      entity = actor
      action = offer
      updateTargets()
      for (const group of groups) group.update(view)
      for (const item of fields) {
        if (item.field.tagName !== 'SELECT' || item.type === 'Boolean') continue
        const edit = editor(view, item.type, item.field.value)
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
        const cost = view.map?.tiles[y]?.[x]
        const occupant = Object.values(view.entities).find(e => e.position?.x === x && e.position.y === y)
        choice = cost == null ? null : { x, y, cost, entity: occupant }
      }
      prepare()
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
      const result = results.get(keyOf(choice))
      if (!result?.ok) return
      submitted = true
      refresh()
      try {
        const answer = await dispatch(command(choice, result.kind))
        if (current === active && answer?.ok) cancel()
      } finally {
        submitted = false
        if (current === active) refresh()
      }
    })
    updateTargets()
    prepare()
    panel.scrollIntoView({ block: 'nearest' })
    fields[0]?.field.focus()
  }

  return {
    begin, clear,
    active: () => !!current,
    stopAuto: () => current?.stopAuto(),
    choosingGroup: () => !!current?.mapGroup,
    groupPrompt: () => current?.mapGroup?.available ? 'Выберите цели' : 'Нет видимых целей',
    rebase: (...args) => current?.rebase(...args),
    pick: (...args) => current?.select(...args),
    hint: target => current?.hint(target),
    area: () => current?.area(),
    route: () => current?.preview()?.path,
    submit: () => current?.confirm.click(),
  }
}
