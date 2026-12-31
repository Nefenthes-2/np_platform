import {
  actionUsed, check, copy, entries, fieldSpec, fieldUI, fieldsOf, get, group, identifier,
  names, own, record, referenceType, same, set, writeAction,
} from './model.js'
import { stepRecipe } from './board.js'
import { quickCommand } from './effect-forms.js'
import { areaControls } from './area.js'
import { checkBinding } from './modifier-form.js'
import { openTrial } from './trial.js'
import { priorityControl } from './priority-dialog.js'
import { typeChoices } from './type-choices.js'
import {
  area, box, button, confirmEdit, dialog, display, heading, hint, iconPicker, input, jsonDialog, labeled,
  pair, row, select, stack, toggle,
} from './ui.js'
import {
  dictionary, effectBuilder, expression, numberRule, valueControl, valueField,
} from './script-controls.js'
import { actionAccess, actionAccessHint, fieldAccess } from './access.js'

const optional = (obj, key, value) => set(obj, key, value === '' ? undefined : value)

export function typeDialog(ctx, type) {
  const { source } = ctx
  const types = source.rules.types || {}
  const old = get(types, type) || {}
  const name = input(type, 'Например, Техник')
  name.required = true
  name.readOnly = !!type
  const parent = select([['', 'Нет'], ...names(types).filter(t => t !== type)], old.extends)
  const abstract = toggle('Абстрактный тип · только для наследования', old.abstract)
  const priority = priorityControl(ctx, 'Приоритет хода', old.turnPriority)
  const map = source.campaign.scene?.map
  const x = map?.x || 'x', y = map?.y || 'y'
  const coords = toggle('Добавить координаты ' + x + ' и ' + y + ' для карты', !type)
  parent.onchange = () => {
    const inherited = fieldsOf(source, ctx.inspection, parent.value)
    if (inherited[x] || inherited[y]) coords.control.checked = false
  }
  dialog(ctx, type ? 'Свойства типа' : 'Новый тип', stack(pair(labeled('Имя типа', name), labeled('Родитель', parent)),
    priority.node,
    abstract.node, coords.node), () => {
    const key = identifier(name.value.trim())
    check(type || !own(types, key), 'Такой тип уже существует.')
    const next = copy(old)
    optional(next, 'extends', parent.value)
    if (old.abstract !== undefined || abstract.value) next.abstract = abstract.value
    set(next, 'turnPriority', priority.read())
    if (coords.value) {
      const fields = fieldsOf(source, ctx.inspection, key)
      const inherited = fieldsOf(source, ctx.inspection, parent.value)
      for (const axis of [x, y]) {
        if (!own(fields, axis) && !own(inherited, axis)) set(group(next, 'fields'), identifier(axis), 0)
      }
    }
    ctx.edit('Тип · ' + key, s => set(group(s.rules, 'types'), key, next), { type: key, page: 'rules', field: null })
  }, { ok: type ? 'Применить' : 'Создать' })
}

function metadataControls(source, type, field, fields, valueType) {
  const meta = get(get(source.campaign.ui?.fields, type), field) || {}
  const inherited = fieldUI(source, type, field)
  const label = input(meta.label, inherited.label || field || 'Как в правилах')
  const visibility = fieldAccess(source, type, field)
  const max = select([['', 'Без шкалы'], ...entries(fields)
    .filter(([name, def]) => def.type === 'Number' && name !== field).map(([name]) => name)], meta.maxField || '')
  const scale = labeled('Максимум шкалы', max)
  const compact = select([['', 'По умолчанию'], ['true', 'Показывать'], ['false', 'Скрыть']],
    meta.compact == null ? '' : String(meta.compact))
  const signed = toggle('Показывать знак числа · +3, −2', inherited.signed)
  const numericType = () => ['Number', 'Number?'].includes(valueType())
  const node = stack(heading('В NP Runner'), pair(labeled('Подпись', label), visibility.node),
    hint('Видимость поля действует для всех сущностей этого типа. Доступ к карточке также обязателен.'),
    pair(labeled('В краткой карточке', compact, 'Полный лист сохранит поле.'), scale), signed.node)
  const sync = () => {
    scale.hidden = valueType() !== 'Number'
    signed.node.hidden = !numericType()
  }
  sync()
  return { node, sync, write(s, key) {
    const info = copy(meta)
    if (label.value !== String(meta.label || '').replace(/[\r\n]/g, '')) optional(info, 'label', label.value.trim())
    set(info, 'visibility', visibility.read())
    optional(info, 'compact', compact.value ? compact.value === 'true' : '')
    optional(info, 'maxField', valueType() === 'Number' ? max.value : '')
    if (numericType() && signed.value !== !!inherited.signed) info.signed = signed.value
    if (!numericType() && info.signed) delete info.signed
    if (!same(meta, info)) set(group(s.campaign, 'ui', 'fields', type), key, names(info).length ? info : undefined)
  } }
}

export function presentationDialog(ctx, type, field) {
  const fields = fieldsOf(ctx.source, ctx.inspection, type)
  const meta = metadataControls(ctx.source, type, field, fields, () => get(fields, field)?.type)
  dialog(ctx, type + ' · ' + field, meta.node, () =>
    ctx.edit('Вид поля · ' + field, s => meta.write(s, field)))
}

export function fieldDialog(ctx, type, field, category = 'value', diagnostic) {
  const { source, inspection } = ctx
  const fields = fieldsOf(source, inspection, type)
  const definition = get(fields, field)
  const def = source.rules.types[type]
  const relation = category === 'relation' || !!definition?.relation
  const sectionName = relation ? 'relations' : 'fields'
  const old = get(def[sectionName], field)
  const spec = old === undefined || relation ? {} : fieldSpec(old)
  const key = input(field, relation ? 'Например, owner' : 'Например, подготовка')
  key.required = true
  key.readOnly = !!field
  const originalType = definition?.type ?? (relation ? names(source.rules.types)[0] : 'Number')
  const target = select(names(source.rules.types), referenceType(originalType))
  const count = select([['one', 'Одна обязательная'], ['optional', 'Одна или пусто'], ['Set', 'Набор без повторов'],
    ['List', 'Список с повторами']], originalType.startsWith('Set<') ? 'Set' : originalType.startsWith('List<') ?
    'List' : originalType.endsWith('?') ? 'optional' : 'one')
  const typeName = select(typeChoices(source), originalType)
  const mode = select([['value', 'Начальное значение'], ['empty', 'Без значения по умолчанию'],
    ['formula', 'Формула'], ['constant', 'Разовая формула']], own(spec, 'calc') ?
    spec.constant ? 'constant' : 'formula' : field && !own(spec, 'default') ? 'empty' : category)
  const initial = box('')
  let editor
  const regenerate = () => {
    const defaultValue = typeName.value === originalType && own(spec, 'default') ? spec.default :
      typeName.value === 'Number' ? 0 : undefined
    editor = valueControl(source, typeName.value, defaultValue)
    initial.replaceChildren(valueField('Начальное значение', editor))
  }
  regenerate()
  const scope = () => ({ fields, selfType: type, params: {}, expected: typeName.value })
  const minimum = numberRule(ctx, 'Минимум', spec.min, 'Нет ограничения', scope, schedule)
  const maximum = numberRule(ctx, 'Максимум', spec.max, 'Например, self.лимит', scope, schedule)
  const limit = (title, rule) => stack(row(labeled(title, rule.control), rule.edit), rule.error)
  const limits = pair(limit('Минимум', minimum), limit('Максимум', maximum))
  const result = box('mk-preview')
  const formula = expression(ctx, 'Формула', spec.calc, 'expression', fields, {
    scope, onChange: () => schedule(), placeholder: '2 + self.подготовка',
  })
  const build = () => {
    if (relation) {
      if (field && target.value === referenceType(originalType) && old === originalType &&
        count.value === (old.startsWith('Set<') ? 'Set' : old.startsWith('List<') ? 'List' :
          old.endsWith('?') ? 'optional' : 'one')) return old
      return count.value === 'one' ? target.value : count.value === 'optional' ? target.value + '?' :
        count.value + '<' + target.value + '>'
    }
    const next = copy(spec)
    if (own(spec, 'type') || originalType !== typeName.value ||
        typeName.value !== 'Number' && (!field || mode.value !== 'value')) next.type = typeName.value
    if (mode.value === 'value') next.default = editor.read()
    else delete next.default
    if (mode.value === 'formula' || mode.value === 'constant') {
      next.calc = formula.read()
      check(next.calc !== undefined, 'Введите формулу.')
      if (mode.value === 'constant' || own(spec, 'constant')) next.constant = mode.value === 'constant'
    } else {
      delete next.calc
      delete next.constant
    }
    for (const [k, rule] of [['min', minimum], ['max', maximum]])
      set(next, k, typeName.value === 'Number' ? rule.read() : undefined)
    if (field && !record(old) && same(next, { default: old }))
      return old
    return next
  }

  let pending = 0, timer
  function schedule() {
    clearTimeout(timer)
    const stamp = ++pending
    if (relation || formula.node.hidden) return
    timer = setTimeout(async () => {
      if (!result.isConnected || !key.value.trim() || !formula.control.value.trim()) {
        result.replaceChildren()
        return
      }
      try {
        const name = identifier(key.value.trim())
        const sample = copy(source)
        set(group(sample.rules.types[type], 'fields'), name, build())
        const answer = await ctx.api.inspect(sample)
        if (stamp !== pending || !result.isConnected) return
        const failure = answer.errors?.find(e => String(e.path).includes('.fields.' + name))
        if (failure) {
          result.textContent = failure.message
          if (failure.position != null || /символ/.test(failure.message)) formula.report(failure)
          return
        }
        const values = entries(answer.entities).filter(([, e]) => own(e.fields, name) && e.type === type)
        result.textContent = values.length ? values.slice(0, 5).map(([id, e]) =>
          (get(source.campaign.ui?.entities, id)?.label || id) + ' = ' + display(e.fields[name])).join('  ·  ') :
          answer.errors?.[0]?.message || 'Значения появятся после создания сущности.'
      } catch (e) { if (stamp === pending) result.textContent = e.message }
    }, 350)
  }
  const meta = metadataControls(source, type, field, fields, () => relation ? null : typeName.value)
  function sync() {
    initial.hidden = mode.value !== 'value'
    result.hidden = formula.node.hidden = !['constant', 'formula'].includes(mode.value)
    limits.hidden = typeName.value !== 'Number'
    meta.sync()
    schedule()
  }
  typeName.onchange = () => { regenerate(); sync() }
  mode.onchange = sync
  key.oninput = schedule
  sync()
  const body = stack(labeled(relation ? 'Имя связи' : 'Имя поля', key),
    relation ? pair(labeled('Тип цели', target), labeled('Количество', count)) :
      stack(pair(labeled('Тип данных', typeName), labeled('Значение', mode)), initial, formula.node, result, limits),
    meta.node)
  const modal = dialog(ctx, (relation ? 'Связь' : 'Поле') + ' · ' + type, body, () => {
    const name = identifier(key.value.trim())
    check(field || !own(fields, name), 'Это имя уже занято.')
    ctx.edit((relation ? 'Связь' : 'Поле') + ' · ' + name, s => {
      set(group(s.rules.types[type], sectionName), name, build())
      meta.write(s, name)
    }, { field: name })
  }, { cls: 'mk-wide', focus: field && !formula.node.hidden ? formula.control : key })
  if (diagnostic && !formula.node.hidden) queueMicrotask(() => formula.report(diagnostic))
  return modal
}

export function actionDialog(ctx, type, sectionName, before, eventName) {
  const { source, inspection } = ctx
  const def = source.rules.types[type]
  const old = get(def[sectionName], before) || {}
  const trigger = sectionName === 'triggers', grant = sectionName === 'grants'
  const name = input(before ?? eventName, trigger ? 'Начало' : 'Например, Настроить')
  if (eventName && !before) {
    let n = 1
    while (own(def.triggers, name.value)) name.value = eventName + '_' + n++
  }
  name.required = true
  const meta = get(source.campaign.ui?.actions, before) || {}
  const panelOnly = toggle('Только на вкладках листа', meta.panelOnly)
  const symbol = iconPicker(meta.icon)
  const help = area(meta.hint || '', 2)
  help.className = ''
  help.maxLength = 2048
  const oldHelp = help.value
  const label = input(meta.label, 'Как в правилах')
  const visibility = !trigger && actionAccess(source, before)
  const ownFields = fieldsOf(source, inspection, type)
  const owners = entries(ownFields).filter(([, f]) => f.relation && !/^(?:Set|List)</.test(f.type))
  const owner = select(owners.map(([k]) => k), def.grantTo ?? get(inspection?.schema?.types, type)?.grantTo)
  const actor = () => grant ? fieldsOf(source, inspection, referenceType(get(ownFields, owner.value)?.type)) : ownFields
  const event = input(old.event ?? eventName ?? source.campaign.scene?.turnStart ?? 'turn_start')
  const eventField = select([['', 'Любое поле'], ...names(ownFields)], old.field)
  const priority = trigger && priorityControl(ctx, 'Приоритет триггера', old.priority)
  const params = dictionary('Параметры', old.params, 'Имя параметра', 'Тип параметра',
    typeChoices(source, { entities: true }))
  const scope = () => ({
    selfType: grant ? referenceType(get(ownFields, owner.value)?.type) : type,
    sourceType: grant ? type : undefined, fields: actor(), grantedBy: grant ? ownFields : null,
    trigger, params: trigger ? {} : readParams(),
  })
  const costs = dictionary('Стоимость', old.cost, 'Поле ресурса', 'Цена или формула', names(actor()), { ctx, scope })
  const condition = expression(ctx, 'Условие', old.when, 'predicate', actor(), {
    scope: () => ({ ...scope(), expected: 'Boolean' }),
    placeholder: 'Всегда доступно', blank: 'Пустое условие допускает действие без проверки when.',
  })
  const effects = expression(ctx, 'Последствия', old.do || [], 'effect', null, {
    scope,
    placeholder: 'self.силы = self.лимит', blank: 'По одной команде на строку.',
  })
  // Group selection is already encoded by Set<T> on an action parameter.
  // Never create a second UI binding, which would change legacy build IDs.
  const groups = entries(old.params).filter(([, t]) => typeof t === 'string' &&
    /^Set<[^<>?]+>\??$/.test(t) && own(source.rules.types, referenceType(t)))
  const grouped = !meta.input && groups.length === 1 ? groups[0][0] : ''
  const binding = select([['', 'Обычные параметры'], ['entity', 'Выбрать сущность'],
    ['group', 'Выбрать несколько целей'], ['cell', 'Выбрать клетку']], meta.input?.kind || (grouped ? 'group' : ''))
  const param = input(meta.input?.param || grouped || 'target'), x = input(meta.input?.x || 'x'), y = input(meta.input?.y || 'y')
  const entity = labeled('Параметр цели', param)
  const areaHint = areaControls(meta.input?.area)
  const coords = stack(pair(labeled('Параметр X', x), labeled('Параметр Y', y)), areaHint.node)
  const declared = get(old.params, param.value)
  const targetType = select(names(source.rules.types), declared ? referenceType(declared) : type)
  const target = labeled('Тип цели', targetType)
  const entityTarget = pair(entity, target)
  const groupNote = hint('На карте и в списке можно отметить несколько целей. Допустимое число задайте в условии действия.')
  const targetName = () => binding.value === 'group' ? 'Set<' + targetType.value + '>' : targetType.value
  const syncTarget = () => {
    const existing = params.find(param.value.trim())
    const name = existing && referenceType(existing.value)
    if (name && own(source.rules.types, name)) targetType.value = name
  }
  params.node.addEventListener('input', syncTarget)
  let automatic = !before
  param.oninput = () => { automatic = false; syncTarget() }
  targetType.onchange = () => {
    const existing = params.find(param.value.trim())
    if (!existing) return
    // A matching label does not make a list or a scalar into an entity
    // parameter. Preserve unrelated declarations and let the author resolve them.
    const simple = existing.value.replace(/\?$/, '')
    if (own(source.rules.types, simple) || /^Set<[^<>?]+>$/.test(simple) &&
      own(source.rules.types, referenceType(simple))) {
      existing.value = targetName() + (existing.value.endsWith('?') ? '?' : '')
    }
  }
  binding.onchange = event => {
    entityTarget.hidden = !['entity', 'group'].includes(binding.value)
    groupNote.hidden = binding.value !== 'group'
    if (event && !entityTarget.hidden) {
      if (automatic && !params.find(param.value.trim())) param.value = binding.value === 'group' ? 'цели' : 'target'
      syncTarget()
      const existing = params.find(param.value.trim())
      const current = existing?.value.replace(/\?$/, '')
      if (existing && (current === targetType.value || current === 'Set<' + targetType.value + '>'))
        existing.value = targetName() + (existing.value.endsWith('?') ? '?' : '')
    }
    coords.hidden = binding.value !== 'cell'
    areaHint.sync(!trigger && !coords.hidden)
  }
  binding.onchange()
  const readParams = () => {
    const values = params.read()
    if (binding.value === 'cell') {
      check(x.value.trim() !== y.value.trim(), 'Укажите разные параметры клетки.')
      for (const axis of [x, y]) {
        const k = identifier(axis.value.trim())
        if (!own(values, k)) set(values, k, 'Number')
      }
    } else if (!entityTarget.hidden) {
      const key = identifier(param.value.trim())
      if (!own(values, key)) set(values, key, targetName())
      else if (binding.value === 'group') check(values[key].replace(/\?$/, '') === targetName(),
        'У параметра «' + key + '» другой тип. Укажите свободное имя или выберите в параметрах ' + targetName() + '.')
    }
    return values
  }
  const adjustment = !trigger && !grant && checkBinding(meta.modifier, ownFields, params, binding, param)
  const builderError = box('mk-alert')
  const buildEffect = button('Изменить поле', 'plus', () => {
    try {
      effectBuilder(ctx, effects, actor(), trigger ? {} : readParams(), grant && ownFields)
      builderError.textContent = ''
    } catch (e) { builderError.textContent = e.message }
  })
  const body = stack(pair(labeled('Имя в правилах', name), trigger ? labeled('Событие', event) : labeled('Подпись', label)),
    grant && stack(labeled('Связь с владельцем', owner), hint(owners.length ?
      'Общая для всех выдаваемых действий типа. self — владелец, source — предмет.' :
      'Сначала добавьте одиночную связь с владельцем.')),
    trigger ? pair(labeled('Фильтр события change', eventField), priority.node) :
      stack(pair(labeled('Выбор в партии', binding), visibility.node), actionAccessHint(), entityTarget, groupNote, coords,
        hint('Недостающие параметры цели или клетки добавятся автоматически.'), params.node, adjustment?.node),
    condition.node, !trigger && costs.node, effects.node,
    !grant && quickCommand(ctx, effects, ownFields, trigger), row(buildEffect), builderError,
    !trigger && stack(heading('В NP Runner'), pair(symbol.node, panelOnly.node), labeled('Подсказка действия', help),
      hint('Для действия без быстрой кнопки добавьте строку в «Кампания → Листы героев». Права определяют правила.')))
  function collect() {
    const key = identifier(name.value.trim(), !trigger)
    const next = copy(old)
    const ui = copy(meta)
    if (trigger) {
      next.event = identifier(event.value.trim())
      optional(next, 'field', eventField.value)
      set(next, 'priority', priority.read())
    } else {
      const p = readParams(), cost = costs.read()
      if (adjustment) set(ui, 'modifier', adjustment.read(p))
      set(next, 'params', names(p).length || own(old, 'params') ? p : undefined)
      set(next, 'cost', names(cost).length || own(old, 'cost') ? cost : undefined)
      if (label.value !== String(meta.label || '').replace(/[\r\n]/g, '')) optional(ui, 'label', label.value.trim())
      set(ui, 'visibility', visibility.read())
      optional(ui, 'icon', symbol.value)
      if (panelOnly.value || own(meta, 'panelOnly')) ui.panelOnly = panelOnly.value
      if (help.value !== oldHelp) optional(ui, 'hint', help.value.trim())
      if (['cell', 'entity'].includes(binding.value)) {
        if (ui.input?.kind !== binding.value) ui.input = { kind: binding.value }
        if (binding.value === 'cell') {
          ui.input.x = x.value.trim()
          ui.input.y = y.value.trim()
          set(ui.input, 'area', areaHint.read())
        } else ui.input.param = param.value.trim()
      } else if (ui.input != null) delete ui.input
    }
    set(next, 'when', condition.read())
    next.do = effects.read()
    check(Array.isArray(next.do) || next.do?.category === 'effect' && Array.isArray(next.do.tree),
      'Последствия должны быть списком команд или деревом effect.')
    const write = s => {
      if (grant) {
        check(owner.value, 'Выберите связь с владельцем.')
        if (def.grantTo != null || get(inspection?.schema?.types, type)?.grantTo !== owner.value)
          s.rules.types[type].grantTo = owner.value
      }
      writeAction(s, type, sectionName, before, key, next, ui)
    }
    return { key, write }
  }
  const test = !trigger && ctx.api.tryAction && button('Проверить действие', 'dice', () => {
    try {
      const { key, write } = collect()
      const draft = copy(source)
      write(draft)
      openTrial(ctx, draft, type, sectionName, key)
      builderError.textContent = ''
    } catch (e) {
      builderError.textContent = e.message
      builderError.scrollIntoView({ block: 'center' })
    }
  }, '', 'Выполнить один раз на копии черновика')
  if (test) test.dataset.maker = 'try-action'
  dialog(ctx, (trigger ? 'Триггер' : grant ? 'Выдаваемое действие' : 'Действие') + ' · ' + type, body, () => {
    const { key, write } = collect()
    ctx.edit((trigger ? 'Триггер' : 'Действие') + ' · ' + key, write)
  }, { cls: 'mk-wide', extra: test })
}

export function stepDialog(ctx, type) {
  const fields = fieldsOf(ctx.source, ctx.inspection, type)
  const map = ctx.source.campaign.scene?.map
  const name = input('Шаг')
  const choices = entries(fields).filter(([k, f]) =>
    f.writable && f.type === 'Number' && k !== map?.x && k !== map?.y).map(([k]) => k)
  const resource = select([['', 'Без затрат'], ...choices])
  dialog(ctx, 'Шаг по сетке', stack(pair(labeled('Имя действия', name), labeled('Списывать цену клетки с поля', resource)),
    hint('Фигура шагает через общую сторону клетки. У квадрата четыре направления, у шестиугольника шесть. Стены и занятые клетки недоступны.'),
    ctx.source.rules.grid && hint('Шаг учитывает форму клеток существующих карт. После смены формы проверьте условие действия.'),
    hint('При выборе ресурса редактор привяжет тип и его экземпляры к сетке. Для сетки в сцене создаст отдельный тип и сущность с ценами.'),
    ctx.source.campaign.scene?.atlas && hint('Для шага с затратами используются цены всех текущих карт. ' +
      'Редактор добавит недостающие связи с их сетками и переключателем. После расширения мира обновите действие.')),
  () => ctx.edit('Создан шаг по сетке', s => stepRecipe(s, ctx.inspection, type, name.value.trim(), resource.value)))
}

export function advancedType(ctx, type) {
  jsonDialog(ctx, 'NP Script · ' + type, ctx.source.rules.types[type], value => {
    check(record(value), 'Нужно описание типа в виде объекта.')
    ctx.edit('Исходник · ' + type, s => set(s.rules.types, type, value))
  }, 'Полное описание типа, включая статусы, триггеры и наследование. Остальные типы сохранятся.')
}

export function removeRule(ctx, type, sectionName, name) {
  const kind = !sectionName ? 'тип' : 'запись'
  const about = !sectionName ? 'Сущности и наследники сохранят ссылки на тип. Проверьте их перед экспортом.' :
    'Ссылки из формул и сущностей останутся в черновике. Проверьте их перед экспортом.'
  confirmEdit(ctx, 'Удалить ' + kind + ' «' + (name || type) + '»?', about, 'Удалить', () => {
    ctx.edit('Удаление · ' + (name || type), s => {
      const def = s.rules.types[type]
      const ui = s.campaign.ui
      const actions = !sectionName ? [...names(def.actions), ...names(def.grants)] : [name]
      if (!sectionName) {
        delete s.rules.types[type]
        if (ui?.fields) delete ui.fields[type]
      } else {
        delete def[sectionName][name]
        if (['fields', 'relations'].includes(sectionName) && get(ui?.fields, type)) delete ui.fields[type][name]
      }
      for (const action of actions) {
        if (ui?.actions && !actionUsed(s, action)) delete ui.actions[action]
      }
    }, { field: null })
  })
}
