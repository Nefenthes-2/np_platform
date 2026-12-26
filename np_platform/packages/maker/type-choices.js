import { get, names, own } from './model.js'

const terms = { Number: 'Число', Boolean: 'Да или нет', String: 'Текст', Null: 'Пусто' }

export function typeLabel(type) {
  const raw = String(type)
  const simple = raw.replace(/\?$/, '')
  const list = /^(List|Set|Map)<(.+)>$/.exec(simple)
  let label = get(terms, simple) || simple
  if (list) {
    const item = list[1] === 'Map' ? list[2].replace(/^String,/, '') : list[2]
    const family = { List: 'Список', Set: 'Без повторов', Map: 'Словарь' }
    label = simple === 'List<List<Number>>' ? 'Сетка чисел' :
      family[list[1]] + ' · ' + (get(terms, item)?.toLowerCase() || item)
  }
  return label + (simple === raw ? '' : ' или пусто')
}

// Display names belong to Maker. The project keeps the canonical type strings.
export function typeChoices(source, { entities = false, collections = true, optional = true } = {}) {
  const { enums, structs, types } = source.rules
  const data = ['Number', 'Boolean', 'String', ...names(enums), ...names(structs)]
  const objects = entities ? names(types) : []
  const simple = [...data, ...objects]
  const choices = new Set(simple)
  if (optional) for (const type of simple) choices.add(type + '?')
  if (collections) {
    for (const type of simple) {
      choices.add('List<' + type + '>')
      if (!own(structs, type)) choices.add('Set<' + type + '>')
      if (!own(types, type)) choices.add('Map<String,' + type + '>')
    }
    choices.add('List<List<Number>>')
  }
  return [...choices].map(type => {
    const label = typeLabel(type)
    if (own(enums, type)) return [type, type + ' · выбор']
    if (own(structs, type)) return [type, type + ' · структура']
    if (own(types, type)) return [type, type + ' · сущность']
    return [type, label === type ? type : label + ' (' + type + ')']
  })
}
