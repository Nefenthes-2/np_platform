import {
  copy, entityLabel, list, move, numeric, record, same, set,
} from './model.js'
import { canonical, modeIds, modeName } from './modes.js'
import { choices, modeOptions } from './mode-forms.js'
import { removeTimer, timerEvents, timerLimit, upcoming, writeTimer } from './timers.js'
import {
  badge, box, button, confirmEdit, dialog, el, heading, hint, input, labeled, mini, pair,
  recordRow, row, select, spacer, stack,
} from './ui.js'

function destination(source, id) {
  const name = entityLabel(source, id)
  const hidden = list(source.campaign.scene?.hidden).includes(id)
  return (name === id ? id : name + ' · ' + id) + (hidden ? ' · скрыт' : '')
}

export function timerDialog(ctx, index, error) {
  const { source, inspection } = ctx
  const scene = source.campaign.scene
  const current = list(scene?.timers)[index]
  const available = timerEvents(source, inspection)
  const id = select([...available.keys()].map(id => [id, destination(source, id)]), current?.id)
  const every = input(current?.every ?? 1, '', 'number')
  every.min = 1
  every.max = Number.MAX_SAFE_INTEGER
  every.step = 1
  every.required = true
  const events = box('')
  let event
  const update = () => {
    const names = available.get(id.value) ?? []
    event = select(names, id.value === current?.id ? current.event : undefined)
    events.replaceChildren(labeled('Событие таймера', event))
  }
  id.onchange = update
  update()
  const filters = list(current?.modes).map(canonical)
  const modes = choices({
    key: 'timerModes', title: 'Режимы таймера', inherit: 'Все режимы',
    available: modeIds(scene).filter(key => key === canonical(key)),
    current: current?.modes === undefined ? undefined : filters,
    name: id => modeName(scene, id) + ' · ' + id,
    empty: 'Отметьте хотя бы один режим или выберите «Все режимы».',
  })
  const body = stack(error && box('mk-alert', error.message),
    labeled('Получатель события', id, 'Включая скрытые сущности с триггерами.'),
    pair(events, labeled('Интервал', every, 'Целое число единиц игрового времени.')), modes.node,
    hint('Отсчёт идёт от начала мира. При интервале 3 событие наступит в моменты 3, 6, 9. Пропущенные в других режимах события не повторяются.'))
  dialog(ctx, current ? 'Таймер № ' + (index + 1) : 'Новый таймер', body, () => {
    const next = record(current) ? copy(current) : {}
    next.id = id.value
    next.event = event.value
    next.every = numeric(every.value, 'Интервал')
    const selected = modes.read()
    if (!Array.isArray(current?.modes) || !same(selected, filters)) set(next, 'modes', selected)
    ctx.edit('Таймер · ' + next.id + ' · ' + next.event, s => writeTimer(s, inspection, index, next))
  }, { focus: id, ok: current ? 'Применить' : 'Создать' })
}

export function timersPage(ctx) {
  const { source, inspection } = ctx
  const scene = source.campaign.scene
  const timers = list(scene?.timers)
  const available = timerEvents(source, inspection)
  const add = button('Новый таймер', 'plus', () => timerDialog(ctx), 'mk-primary')
  add.dataset.maker = 'add-timer'
  const controls = timers.map((timer, index) => {
    const shift = delta => {
      const control = mini(delta < 0 ? 'Таймер выше' : 'Таймер ниже', delta < 0 ? 'up' : 'down', () =>
        ctx.edit('Порядок таймеров', s => move(s.campaign.scene.timers, index, delta)))
      control.disabled = index + delta < 0 || index + delta >= timers.length
      return control
    }
    const filters = timer?.modes === undefined ? 'Во всех режимах' :
      list(timer.modes).map(id => modeName(scene, id)).join(', ') || 'Нет режимов'
    const title = (index + 1) + '. ' + destination(source, timer?.id || '—') + ' · ' + (timer?.event || '—')
    const item = recordRow(title, 'Интервал · ' + (timer?.every ?? '—') + ' · ' + filters, 'time',
      () => timerDialog(ctx, index), shift(-1), shift(1), mini('Удалить таймер', 'trash',
        () => confirmEdit(ctx, 'Удалить таймер?', title, 'Удалить',
          () => ctx.edit('Удалён таймер', s => removeTimer(s.campaign.scene, index)))))
    item.dataset.timer = index
    return item
  })
  return stack(heading('Таймеры мира', badge(timers.length + ' / ' + timerLimit),
    available.size > 0 && timers.length < timerLimit && add),
    hint('Таймер вызывает событие у выбранной сущности. При совпадении времени события идут по порядку списка.'),
    !available.size && stack(hint('Для таймера нужна сущность, у типа которой есть триггер события.'),
      row(button('К правилам', 'book', () => ctx.go({ page: 'rules' })),
        button('К сущностям', 'people', () => ctx.go({ page: 'entities' })))),
    controls.length ? controls : hint('Сейчас таймеров нет. Игровое время меняет ведущий.'))
}

export function timerInspector(ctx) {
  const { source, state } = ctx
  const scene = source.campaign.scene
  const available = modeOptions(scene)
  const current = available.some(([id]) => id === state.timeMode) ? state.timeMode : canonical(scene?.mode)
  const picker = select(available, current)
  picker.onchange = () => ctx.go({ timeMode: picker.value })
  const preview = upcoming(scene, picker.value)
  return stack(heading('Первые события'), labeled('Пример режима', picker),
    hint('Пример от нуля без смены режима.'),
    preview.length ? preview.map(({ index, time }) => {
      const timer = scene.timers[index]
      return box('mk-sample', row(badge('t = ' + time), spacer(), hint('№ ' + (index + 1))),
        el('strong', '', (timer.event || '—') + ' · ' + entityLabel(source, timer.id)))
    }) : hint('В этом режиме событий нет.'),
    hint('Пауза останавливает таймеры. За одну команду ведущего допускается до 128 срабатываний.'))
}
