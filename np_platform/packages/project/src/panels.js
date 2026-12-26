import { ensure, key, record, reference, text } from './checks.js'

function condition(when, fields, path) {
  if (when === undefined) return
  const field = reference(fields, when, path)
  ensure(field.type === 'Boolean', 'INPUT', path, 'для условия показа нужно поле Boolean у героя')
}

function checkRow(row, path, hero, types, params) {
  record(row, path, ['title', 'text', 'when', 'each', 'fields', 'actions'])
  if (row.title !== undefined) text(row.title, path + '.title', 120)
  if (row.text !== undefined) text(row.text, path + '.text', 2048)
  condition(row.when, hero.fields, path + '.when')

  // Условие строки и действия относятся к герою даже при обходе его вещей.
  let target = hero
  if (row.each !== undefined) {
    const at = path + '.each'
    const relation = reference(hero.fields, row.each, at)
    const match = /^(?:List|Set)<([^<>]+)>$/.exec(relation.type)
    ensure(relation.relation && match && Object.hasOwn(types, match[1]), 'INPUT', at,
      'нужна связь List<T> или Set<T>, где T — тип объекта')
    target = types[match[1]]
  }

  if (row.fields !== undefined) {
    ensure(Array.isArray(row.fields), 'SHAPE', path + '.fields', 'нужен список полей')
    row.fields.forEach((name, i) => reference(target.fields, name, path + '.fields[' + i + ']'))
  }
  if (row.actions !== undefined) {
    ensure(Array.isArray(row.actions), 'SHAPE', path + '.actions', 'нужен список действий')
    row.actions.forEach((name, i) => {
      const at = path + '.actions[' + i + ']'
      key(name, at)
      ensure(params.has(name), 'MISSING_REF', at, 'в правилах нет действия «' + name + '»')
    })
  }
  ensure(row.title || row.text || row.fields?.length || row.actions?.length,
    'INPUT', path, 'добавьте заголовок, текст, поле или действие')
}

// Оставляем на месте явные пустые списки и исходную цепочку наследования.
// NP Engine выбирает ближайшее описание для конкретной фигуры.
export function checkPanels(panels, types, params) {
  const root = 'campaign.ui.panels'
  for (const [type, tabs] of Object.entries(record(panels, root))) {
    const path = root + '.' + type
    const hero = reference(types, type, path)
    ensure(Array.isArray(tabs) && tabs.length <= 12, 'SHAPE', path, 'нужен список не более чем из 12 вкладок')
    const ids = new Set()
    tabs.forEach((tab, i) => {
      const at = path + '[' + i + ']'
      record(tab, at, ['id', 'label', 'when', 'rows'])
      key(tab.id, at + '.id')
      ensure(!ids.has(tab.id), 'DUPLICATE', at + '.id', 'повтор ID вкладки «' + tab.id + '»')
      ids.add(tab.id)
      text(tab.label, at + '.label', 120)
      condition(tab.when, hero.fields, at + '.when')
      ensure(Array.isArray(tab.rows) && tab.rows.length <= 32, 'SHAPE', at + '.rows',
        'нужен список не более чем из 32 строк')
      tab.rows.forEach((row, j) => checkRow(row, at + '.rows[' + j + ']', hero, types, params))
    })
  }
}
