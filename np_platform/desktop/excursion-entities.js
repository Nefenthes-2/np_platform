import { gridKind } from '../packages/engine/grid.js'

// Тип цели ограничивает список в форме и команды по правой кнопке.
// Набор команд одинаков и за туманом не выдаёт, что именно выпало.
const interactions = {
  inspect: {
    type: 'Находка', action: 'Изучить', icon: 'eye',
    hint: 'Подойдите к находке и изучите её. Текст можно прочитать ещё раз.',
    messages: { ответ: 'Осмотрено', повтор: 'Повторный осмотр', ещё: 'Ещё один осмотр' },
  },
  talk: {
    type: 'Собеседник', action: 'Поговорить', icon: 'chat',
    hint: 'Выберите собеседника на соседней клетке. Его ответ останется в листе путника.',
    messages: { ответ: 'Разговор', повтор: 'Повторный разговор', ещё: 'Ещё один разговор' },
  },
  toggle: {
    type: 'Механизм', action: 'Переключить', icon: 'hammer',
    hint: 'Подойдите к механизму. Повторное нажатие вернёт его в прежнее положение.',
    messages: { пуск: 'Включено', стоп: 'Выключено', ещёПуск: 'Ещё одно включение', ещёСтоп: 'Ещё одно выключение' },
  },
  take: {
    type: 'Предмет', action: 'Подобрать', icon: 'bag',
    hint: 'Подберите предмет с соседней клетки. Он исчезнет с карты и останется в списке находок путника.',
    messages: { ответ: 'Подобрано', ещё: 'Подобрано ещё' },
  },
}

function adjacent(grid) {
  const dx = grid === 'hex'
    ? '(цель.x - floor(цель.y / 2) - self.x + floor(self.y / 2))'
    : '(цель.x - self.x)'
  const dy = '(цель.y - self.y)'
  const span = grid === 'hex' ? `max(abs(${dx}), abs(${dx} + ${dy}))` : `abs(${dx})`
  return `max(abs(${dy}), ${span}) == 1`
}

// Runner показывает игроку изменение строки. Даже два одинаковых предмета
// подряд или третья беседа должны дать видимый ответ, без счётчика в интерфейсе.
function reply(name, again = 'ещё') {
  return `(self.итог == цель.${name} ? цель.${again} : цель.${name})`
}

function installActions({ rules, campaign: { scene, ui } }) {
  const actor = rules.types.Путник
  const nearby = adjacent(gridKind(rules.grid, scene.map))
  Object.assign(actor.fields, {
    итог: { type: 'String', default: '' },
    вещи: { type: 'List<String>', default: [] },
    подобрано: { calc: 'count(self.вещи)' },
  })
  Object.assign(ui.fields.Путник, {
    итог: { label: 'Результат', visibility: 'owner' },
    вещи: { label: 'Находки', visibility: 'owner', compact: false },
    подобрано: { label: 'Подобрано', visibility: 'owner' },
  })

  for (const [kind, { type, action, icon, hint, messages }] of Object.entries(interactions)) {
    const fields = { x: 0, y: 0 }
    const meta = {}
    for (const [name, label] of Object.entries(messages)) {
      fields[name] = { type: 'String' }
      meta[name] = { label: 'Текст · ' + label, visibility: 'gm' }
    }
    const target = { fields }
    const rule = { params: { цель: type }, when: nearby }
    rules.types[type] = target
    actor.actions[action] = rule
    ui.fields[type] = meta
    ui.actions[action] = { icon, hint, input: { kind: 'entity', param: 'цель' } }

    if (kind === 'take') {
      fields.название = { type: 'String' }
      fields.наКарте = true
      meta.название = { label: 'Подпись в списке находок', visibility: 'gm' }
      meta.наКарте = { label: 'На карте', visibility: 'gm' }
      rule.when += ' && цель.наКарте'
      rule.do = ['self.итог = ' + reply('ответ'), 'give(self.вещи, цель.название)', 'цель.наКарте = false']
    } else if (kind === 'toggle') {
      fields.включено = false
      meta.включено = { label: 'Включено' }
      rule.do = [
        'цель.включено = !цель.включено',
        `self.итог = цель.включено ? ${reply('пуск', 'ещёПуск')} : ${reply('стоп', 'ещёСтоп')}`,
      ]
    } else {
      target.relations = { посетители: 'Set<Путник>' }
      meta.посетители = { label: 'Посетители', visibility: 'gm' }
      rule.do = [
        `self.итог = has(цель.посетители, self) ? ${reply('повтор')} : ${reply('ответ')}`,
        'give(цель.посетители, self)',
      ]
    }
  }
}

// У ведущего в списке есть также личные вещи, резерв и фигуры с других карт.
// Через каталог разрешено взять лишь внешний вид общедоступного источника.
export function excursionSources(home, view = home.session.view('gm')) {
  const { scene, ui } = home.build
  const pieces = new Set(scene.map?.pieces)
  for (const board of Object.values(scene.atlas?.boards ?? {}))
    for (const id of board.map.pieces) pieces.add(id)
  return Object.fromEntries(Object.entries(view.entities)
    .filter(([id, entity]) => !entity.hidden && !ui?.entities?.[id]?.ownerField &&
      (!pieces.has(id) || entity.position))
    .map(([id, { label, icon, portrait }]) => [id, { label, ...(icon && { icon }), ...(portrait && { portrait }) }]))
}

function appearances(project, home, template) {
  const sourceIds = new Set(template.entities.map(row => row.source).filter(Boolean))
  const originals = sourceIds.size ? excursionSources(home) : {}
  const pictures = home.assets ?? home.build.assets
  const copies = new Map()
  // При загрузке набор других изображений библиотеки мог поменяться.
  // ID зависят лишь от исходной партии и выбранного шаблона.
  const explicit = new Set(template.entities.map(row => row.portrait))
  return (row, fallback) => {
    const { source } = row
    const base = source && !row.icon && !row.portrait && Object.hasOwn(originals, source) ? originals[source] : null
    const result = { label: row.label, icon: row.icon ?? base?.icon ?? fallback }
    const image = row.portrait ?? base?.portrait
    if (!image) return result
    if (!Object.hasOwn(pictures, image)) throw Error('Нет портрета для объекта «' + row.label + '».')
    if (!copies.has(image)) {
      // У портрета исходного героя ID часто совпадает с ID героя.
      let id = image
      if ((base || sourceIds.has(image)) && !Object.hasOwn(project.assets, image)) {
        id = 'tripArt' + (copies.size + 1)
        while (explicit.has(id) || Object.hasOwn(project.assets, id) || Object.hasOwn(originals, id)) id += '_'
      }
      const { name, mime, data } = pictures[image]
      project.assets[id] = { name: id === image ? name : id + '.' + mime.split('/')[1], mime, data }
      copies.set(image, id)
    }
    result.portrait = copies.get(image)
    return result
  }
}

// Вызывается до buildProject только для временной карты. Секреты остаются
// в возвращаемом списке ГМа. Тексты шаблона — значения полей, не код NP Script.
export function addExcursionEntities(project, home, template, area) {
  if (!area.spawns?.length) return []
  const { entities, scene: { map }, ui } = project.campaign
  const appearance = appearances(project, home, template)
  installActions(project)
  // В исходном проекте pieces и participants могут быть одним массивом.
  map.pieces = [...map.pieces]
  return area.spawns.map(({ x, y, index }) => {
    const row = template.entities[index]
    const { type, icon, messages } = interactions[row.interaction]
    const { label, description, secret = '' } = row
    let id = 'trip_' + x + '_' + y
    while (Object.hasOwn(entities, id) || id === row.source) id += '_'
    const text = label + (description ? '\n' + description : '')
    const fields = { x, y }
    for (const [name, message] of Object.entries(messages)) fields[name] = message + ' · ' + text
    if (row.interaction === 'take') {
      // Лист выводит строку, совпавшую с ID, как ссылку на фигуру.
      // Кавычки отделяют названия и друг от друга, и от таких ссылок.
      fields.название = '«' + label + '»'
      map.presence ??= {}
      map.presence[id] = 'наКарте'
    }
    entities[id] = { type, fields }
    ui.entities[id] = appearance(row, icon)
    map.pieces.push(id)
    return { x, y, index, id, label, secret }
  })
}
