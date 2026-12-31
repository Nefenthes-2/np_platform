import { gridKind } from '../engine/grid.js'
import { generatorConflicts, gridChanges, policies, shapeProblem, shapes, writePolicy, writeShape } from './grid-settings.js'
import { box, button, dialog, hint, labeled, row, select, spacer, stack, toggle } from './ui.js'

export function gridRules(ctx, error) {
  const { source } = ctx
  const policy = select(policies, source.rules.grid ?? 'square')
  policy.dataset.maker = 'grid-policy'
  const note = hint(''), affected = box('mk-alert')
  const consent = toggle('Изменить форму клеток на перечисленных картах', false)
  function update() {
    consent.control.checked = false
    const changes = gridChanges(source, policy.value)
    const conflicts = changes.filter(c => c.conflict).map(c => c.label)
    const templates = generatorConflicts(source, policy.value).map(t => t.name)
    consent.node.hidden = !conflicts.length && !templates.length
    consent.node.lastChild.textContent = templates.length ? 'Изменить перечисленные настройки сетки' :
      'Изменить форму клеток на перечисленных картах'
    affected.textContent = [
      conflicts.length ? 'Другая форма задана явно. Карты «' + conflicts.join('», «') + '».' : '',
      templates.length ? 'Шаблоны вылазок «' + templates.join('», «') + '» перейдут на сетку «Как на карте».' : '',
    ].filter(Boolean).join(' ')
    const count = changes.filter(c => c.before !== c.after).length
    note.textContent = policy.value === 'both' ?
      'Существующие карты сохранят форму. Для каждой карты выберите её отдельно в разделе «Карта → Сетка». Новые карты по умолчанию квадратные.' :
      'Единая форма для всех карт.' + (count ? ' Изменится карт · ' + count + '.' : '')
  }
  policy.onchange = update
  if (policies.some(([id]) => id === policy.value)) update()
  else consent.node.hidden = true
  dialog(ctx, 'Сетки карт', stack(error && box('mk-alert', error.message),
    labeled('Разрешённые сетки', policy), note, affected, consent.node,
    hint('У шестиугольников шесть соседей. Нечётные ряды сдвинуты вправо на половину клетки.'),
    hint('Координаты, цены, зоны и фигуры сохранятся. Проверьте формулы расстояния и движения в ваших действиях.')),
  () => ctx.edit('Сетки карт', s => writePolicy(s, policy.value, consent.value),
    { camera: {}, boardViews: new Map() }), { focus: policy })
}

export function gridRuleRow(ctx) {
  const edit = button('Сетки карт', 'grid', () => gridRules(ctx))
  edit.dataset.maker = 'grid-rules'
  const current = policies.find(([id]) => id === (ctx.source.rules.grid ?? 'square'))
  return row(edit, hint(current?.[1] || 'Проверьте форму клеток'), spacer())
}

export function shapeControl(source, map) {
  const policy = source.rules.grid ?? 'square'
  const issue = shapeProblem(policy, map)
  const choices = policy === 'both' ? shapes : shapes.filter(([key]) => key === policy)
  const shape = select(choices, gridKind(policy, map))
  shape.dataset.maker = 'map-grid'
  const field = labeled('Форма клеток', shape)
  const fixed = hint('Форма клеток · ' + (choices[0]?.[1] || 'проверьте правила') +
    '. Изменить можно в «Правила → Общие правила → Сетки карт».')
  const note = hint('')
  const node = stack(issue && box('mk-alert', issue), field, fixed, note)
  let original = map
  function reset(next) {
    original = next
    shape.value = gridKind(policy, next)
    field.hidden = policy !== 'both' && !issue
    fixed.hidden = !field.hidden
    shape.onchange()
  }
  shape.onchange = () => {
    note.textContent = original && shape.value !== gridKind(policy, original) ?
      'Сохранятся координаты и цены. Проверьте действия, зависящие от формы клеток.' : ''
  }
  reset(map)
  return { node, reset, control: shape, get value() { return shape.value }, write(s, target) { writeShape(s, target, shape.value) } }
}
