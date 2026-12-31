import {
  ancestry, catalogue, check, compatible, copy, entityLabel, entries, fieldUI, fieldsOf,
  get, group, inCampaign, numeric, own, referenceType, set,
} from './model.js'
import { valueControl, valueField } from './script-controls.js'
import { trialDetails } from './trial-details.js'
import {
  badge, box, button, dialog, display, el, hint, input, labeled, mini, row, select,
  span, stack, toggle,
} from './ui.js'

const entityTitle = (source, id) => {
  const label = entityLabel(source, id)
  return label === id ? id : label + ' · ' + id
}

// Exclude an inherited action that the concrete type has overridden or removed.
// For grants we choose the item first, so that a second item with the same
// action name cannot silently stand in for the one being edited.
export function trialActors(source, type, section, action) {
  const types = source.rules.types
  const actors = []
  for (const [id, { entity }] of catalogue(source)) {
    const chain = ancestry(source, entity?.type)
    if (chain.find(t => own(types[t]?.[section], action)) !== type) continue
    if (get(types[type][section], action) == null) continue
    if (section === 'actions') actors.push({ actor: id })
    else {
      const link = chain.map(t => types[t]?.grantTo).find(Boolean)
      const ownerType = get(fieldsOf(source, null, entity.type), link)?.type
      if (link && ownerType) actors.push({
        via: id, actor: get(entity.relations, link) ?? null, link, ownerType,
      })
    }
  }
  return actors
}

// An unassigned grant can be tried without first saving a change to the item.
// Only this extra trial branch receives the temporary campaign override.
export function trialInput(source, choice, owner, action, args, seed) {
  const { actor, via, link, ownerType } = choice
  const options = { actor: actor || owner, action, args, seed }
  if (via) options.via = via
  if (actor) return { source, options }
  check(via && owner && compatible(source, ownerType).includes(owner), 'Выберите владельца для пробы.')
  const draft = copy(source)
  set(group(inCampaign(draft, via), 'relations'), link, owner)
  return { source: draft, options }
}

function referenceControl(source, key, type, actor) {
  const ids = compatible(source, type)
  const variants = ids.map(id => [id, entityTitle(source, id)])
  const optional = type.endsWith('?')
  const empty = ['', 'Нет значения']
  const many = /^(List|Set)</.exec(type)?.[1]
  if (!many) {
    const choices = select(optional ? [empty, ...variants] : variants, optional ? '' : ids.find(id => id !== actor))
    return {
      node: stack(labeled(key, choices), !ids.length && hint('Нет сущностей типа «' + referenceType(type) + '».')),
      read() {
        check(optional || choices.value, 'Выберите цель · ' + key)
        return choices.value || null
      },
    }
  }
  const none = optional && toggle('Нет значения', many === 'Set')
  const list = box('mk-trial-list')
  const selections = []
  const chosen = new Set()
  const node = stack(el('strong', '', key), none && none.node, list)
  if (many === 'Set') {
    // The engine iterates a Set in insertion order. Match the Runner's clicks,
    // even if two targets have been selected in reverse catalogue order.
    const order = new Map()
    if (none) none.control.addEventListener('input', () => {
      if (!none.value) return
      chosen.clear()
      for (const control of list.querySelectorAll('input')) control.checked = false
      for (const position of order.values()) position.hidden = true
    })
    for (const [id, label] of variants) {
      const selected = toggle(label, false)
      const position = span('mk-badge')
      position.hidden = true
      position.setAttribute('aria-hidden', 'true')
      position.dataset.trialOrder = id
      order.set(id, position)
      selected.control.addEventListener('input', () => {
        if (none) none.control.checked = false
        if (selected.value) chosen.add(id)
        else chosen.delete(id)
        position.hidden = !selected.value
        let index = 0
        for (const target of chosen) order.get(target).textContent = String(++index)
      })
      selected.node.append(position)
      list.append(selected.node)
    }
    if (ids.length > 1) list.prepend(hint('Сначала первая цель, затем следующая. Чтобы перенести цель в конец, снимите отметку и выберите её снова.'))
  } else {
    const add = button('Добавить цель', 'plus', () => {
      const choice = select(variants)
      choice.setAttribute('aria-label', key)
      const pick = () => choice.value
      selections.push(pick)
      const line = row(choice, mini('Убрать цель', 'close', () => {
        selections.splice(selections.indexOf(pick), 1)
        line.remove()
        list.dispatchEvent(new Event('input', { bubbles: true }))
      }))
      list.insertBefore(line, add)
      choice.focus()
      list.dispatchEvent(new Event('input', { bubbles: true }))
    }, 'mk-subtle')
    if (ids.length) list.append(add)
  }
  if (!ids.length) list.append(hint('Нет сущностей типа «' + referenceType(type) + '».'))
  if (none) none.control.onchange = () => { list.hidden = none.value }
  return { node, read: () => none && none.value ? null : many === 'Set' ? [...chosen] : selections.map(pick => pick()).filter(Boolean) }
}

function argument(source, key, type, actor) {
  if (own(source.rules.types, referenceType(type))) return referenceControl(source, key, type, actor)
  const value = valueControl(source, type, type === 'Number' ? 0 : undefined)
  return { node: valueField(key, value), read: value.read }
}

function status(value) {
  if (!value) return 'Нет'
  const count = value.stacks > 1 ? ' × ' + value.stacks : ''
  return (value.remaining == null ? 'Бессрочно' : 'Осталось ' + value.remaining) + count
}

// A 2×3 label is fine in the asset list but could hide a changed cell here.
// The bridge has already bounded the payload, so keep all returned values.
function trialValue(value) {
  const item = part => part && typeof part === 'object' ? JSON.stringify(part)
    : typeof part === 'string' && part ? part : display(part)
  if (Array.isArray(value)) return value.length ? value.map(item).join(' · ') : 'Нет элементов'
  if (value && typeof value === 'object') {
    const lines = Object.entries(value).map(([key, part]) => (key || '«»') + ' · ' + item(part))
    return lines.join('\n') || 'Нет полей'
  }
  return item(value)
}

function resultView(source, result) {
  if (!result.ok) {
    return stack(el('strong', 'mk-alert', 'Действие не выполнено'), span('', result.message),
      hint([result.code, result.path].filter(Boolean).join(' · ')))
  }
  const entities = catalogue(source)
  const fieldLabel = ({ id, field }) => {
    const type = entities.get(id)?.entity?.type
    return entityLabel(source, id) + ' · ' + (fieldUI(source, type, field).label || field)
  }
  const lines = stack(el('strong', 'mk-ok', 'Действие выполнено'))
  function groupRows(key, title, render) {
    const rows = result[key]
    if (!rows?.length) return
    const list = box('mk-trial-group', el('h3', '', title))
    for (const item of rows) list.append(render(item))
    const rest = result.omitted?.[key]
    if (rest) list.append(hint('Ещё записей · ' + rest))
    lines.append(list)
  }
  const diff = (label, before, after) => {
    const was = trialValue(before), now = trialValue(after)
    const wide = [was, now].some(text => text.length > 12 || text.includes('\n'))
    return box(wide ? 'mk-trial-diff mk-trial-wide' : 'mk-trial-diff', span('', label), span('mk-muted', was),
      span('mk-muted', '→'), el('strong', '', now))
  }
  groupRows('changes', 'Изменения', r => diff(fieldLabel(r), r.before, r.after))
  groupRows('statuses', 'Статусы', r => diff(entityLabel(source, r.id) + ' · ' + r.status, status(r.before), status(r.after)))
  groupRows('costs', 'Стоимость', r => row(span('', fieldLabel(r)), badge(r.amount)))
  groupRows('rolls', 'Броски', r => {
    const bonus = !r.bonus ? '' : r.bonus > 0 ? '+' + r.bonus : String(r.bonus)
    return row(badge(r.dice.length + 'd' + r.sides + bonus), span('', r.dice.join(', ')), el('strong', '', '= ' + r.total))
  })
  groupRows('log', 'Журнал', line => span('', line))
  if (lines.childElementCount === 1) lines.append(hint('Значения не изменились.'))
  if (result.details) lines.append(trialDetails(source, result.details, { diff, fieldLabel }))
  return lines
}

export function openTrial(ctx, source, type, section, action) {
  const grant = section === 'grants'
  const actors = trialActors(source, type, section, action)
  const title = 'Проба · ' + action
  if (!actors.length) return dialog(ctx, title, hint('Чтобы проверить действие, добавьте сущность типа «' +
    type + '» или его наследника с этим действием.'))
  const choose = select(actors.map(({ via, actor }) => [via || actor, entityTitle(source, via || actor)]))
  const parameters = get(source.rules.types[type][section], action).params
  const point = !grant && get(source.campaign.ui?.actions, action)?.modifier
  const adjustment = input('0')
  adjustment.dataset.maker = 'check-trial'
  const sample = point && stack(labeled('Поправка для пробы', adjustment, 'Целое от −9999 до 9999. Ноль оставит исходное значение.'),
    el('code', '', point.field + ' → ' + point.param))
  if (sample) sample.dataset.checkBinding = ''
  const seed = input(1, '', 'number')
  seed.step = 1
  const settings = el('details', 'mk-details', el('summary', '', 'Повторяемые броски'),
    labeled('Начальное число', seed, 'Одинаковое число воспроизводит броски при тех же условиях.'))
  const owner = box(''), argumentsBox = stack()
  const inputs = stack(labeled(grant ? 'Источник действия' : 'Исполнитель', choose), owner, argumentsBox, sample, settings)
  const output = box('mk-trial-output')
  output.setAttribute('aria-live', 'polite')
  const body = stack(box('mk-trial-columns', inputs, output),
    hint('Один запуск на копии черновика. Очередь ходов, права игроков, туман и события сцены не учитываются.'))
  let choice, temporary, controls, sequence = 0
  const reset = () => {
    sequence++
    output.replaceChildren(hint('Нажмите «Выполнить», чтобы увидеть изменения, затраты и броски.'))
  }
  const changeActor = () => {
    choice = actors[choose.selectedIndex]
    owner.hidden = !grant
    temporary = null
    if (grant && !choice.actor) {
      temporary = select([['', 'Выберите героя'], ...compatible(source, choice.ownerType).map(id => [id, entityTitle(source, id)])])
      owner.replaceChildren(labeled('Владелец для пробы', temporary, 'Предмет свободен. Назначение действует только в этой пробе.'))
    } else if (grant) owner.replaceChildren(hint('Исполнитель · ' + entityTitle(source, choice.actor)))
    controls = entries(parameters).filter(([name]) => name !== point?.param).map(([name, type]) => [name, argument(source, name, type, choice.actor)])
    argumentsBox.replaceChildren(...controls.map(([, c]) => c.node))
    reset()
  }
  choose.onchange = changeActor
  inputs.addEventListener('input', reset)
  changeActor()
  const execute = async () => {
    const token = ++sequence
    const args = Object.fromEntries(controls.map(([name, c]) => [name, c.read()]))
    const trial = trialInput(source, choice, temporary?.value, action, args, numeric(seed.value, 'Начальное число'))
    if (point) {
      const value = adjustment.value.trim().replace(/^−/, '-')
      check(/^[+-]?\d+$/.test(value) && Math.abs(Number(value)) <= 9999, 'Укажите целую поправку от −9999 до 9999.')
      trial.options.adjustment = Number(value)
    }
    output.replaceChildren(hint('Проверка правил…'))
    try {
      const answer = await ctx.api.tryAction(trial.source, { ...trial.options, details: true })
      if (token === sequence && output.isConnected) {
        output.replaceChildren(resultView(source, answer))
        if (answer.modifier) {
          const { base, by, total } = answer.modifier
          const formula = el('strong', '', base + (by < 0 ? ' − ' : ' + ') + Math.abs(by) + ' = ' + total)
          formula.dataset.maker = 'check-total'
          output.prepend(formula)
        }
        output.scrollTop = 0
      }
    } catch (e) {
      if (token === sequence) { reset(); throw e }
    }
    return false
  }
  return dialog(ctx, title, body, execute,
    { cls: 'mk-wide mk-trial', ok: 'Выполнить', cancel: 'Закрыть', focus: choose })
}
