import { checkTileStyle, ensure, record, scriptName, text } from './checks.js'

// Условные знаки описывают вид клетки. Стоимость и размеры задаёт terrain.
// Не записываем вычисленные значения opaque и memory в проект автора.
export function checkLandscape(landscape, terrain, path) {
  record(landscape, path, ['legend', 'rows'])
  const { legend, rows } = landscape
  record(legend, path + '.legend')
  for (const [code, tile] of Object.entries(legend)) {
    const at = path + '.legend.' + code
    ensure(/^[A-Za-z0-9]$/.test(code), 'MAP', at,
      'код ' + JSON.stringify(code) + ' нужно заменить одной латинской буквой или цифрой')
    record(tile, at, ['label', 'kind', 'color', 'opaque', 'badge'])
    text(tile.label, at + '.label', 120)
    checkTileStyle(tile, at)
  }

  const width = terrain[0].length
  ensure(Array.isArray(rows), 'MAP', path + '.rows', 'нужен массив строк с кодами клеток')
  ensure(rows.length === terrain.length, 'MAP', path + '.rows',
    'в terrain строк — ' + terrain.length + ', в оформлении — ' + rows.length)
  rows.forEach((row, y) => {
    const at = path + '.rows[' + y + ']'
    ensure(typeof row === 'string', 'MAP', at, 'нужна строка кодов клеток')
    const invalid = row.search(/[^A-Za-z0-9]/)
    if (invalid >= 0) {
      ensure(false, 'MAP', at + '[' + invalid + ']', 'ожидается латинская буква или цифра')
    }
    ensure(row.length === width, 'MAP', at, 'ширина terrain — ' + width + ', в строке кодов — ' + row.length)
    for (let x = 0; x < width; x++) {
      const code = row[x]
      if (!Object.hasOwn(legend, code)) {
        ensure(false, 'MISSING_REF', at + '[' + x + ']', 'добавьте код «' + code + '» в ' + path + '.legend')
      }
    }
  })
}

export function checkFog(fog, pieces, entities, types, path) {
  record(fog, path, ['radius', 'field', 'memory'])
  const { radius, field, memory } = fog
  ensure(Number.isInteger(radius) && radius >= 1 && radius <= 64,
    'MAP', path + '.radius', 'радиус обзора должен быть целым числом от 1 до 64 клеток')
  if (memory !== undefined) {
    ensure(typeof memory === 'boolean', 'MAP', path + '.memory', 'ожидается true или false')
  }
  if (field === undefined) return
  const at = path + '.field'
  scriptName(field, at, 'MAP', 'нужно имя числового поля NP Script без self.')
  for (const id of pieces) {
    const type = entities[id].type
    const fields = types[type].fields
    // У фигур разных типов поле может отсутствовать. Тогда действует radius.
    if (!Object.hasOwn(fields, field)) continue
    const def = fields[field]
    ensure(def.type === 'Number' || def.type === 'Number?', 'MAP', at,
      'у фигуры «' + id + '» поле «' + type + '.' + field + '» должно быть числовым')
  }
}
