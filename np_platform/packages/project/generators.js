// Общий валидатор для форм Maker, Runner и сборки проекта. Данные не изменяет.
import { checkIcon, checkTileStyle, ensure, key, record, reference, text } from './src/checks.js'

const generatorKeys = [
  'id', 'name', 'layout', 'grid', 'size', 'density', 'fog', 'radius', 'palette', 'backgrounds',
  'siteCount', 'sites', 'entityCount', 'entities',
]
const weighted = ['weight', 'zone', 'heat', 'label']
const tileKeys = [...weighted, 'kind', 'color', 'cost', 'opaque', 'badge']
const siteKeys = [...weighted, 'secret']
const spawnKeys = [...weighted, 'min', 'max', 'interaction', 'icon', 'portrait', 'source', 'description', 'secret']

function integer(value, path, min, max) {
  ensure(Number.isInteger(value) && value >= min && value <= max,
    'INPUT', path, 'нужно целое число от ' + min + ' до ' + max)
}

function choice(value, path, options) {
  ensure(options.includes(value), 'INPUT', path, 'выберите значение из списка ' + options.join(', '))
}

function label(value, path) {
  text(value, path, 80)
  ensure(!/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(value),
    'TEXT', path, 'укажите название в одну строку без управляющих символов')
}

function rows(list, path, limit, check) {
  ensure(Array.isArray(list), 'SHAPE', path, 'нужен список')
  ensure(list.length <= limit, 'LIMIT', path, 'допускается до ' + limit + ' записей')
  for (let i = 0; i < list.length; i++) check(list[i], path + '[' + i + ']')
}

// Отдельный шаблон можно проверить до привязки к проекту. Пустой словарь
// означает, что объектов этой категории в проекте нет.
function link(table, id, path) {
  if (table === undefined) key(id, path)
  else reference(record(table, path), id, path)
}

function checkWeighted(row, path, keys) {
  record(row, path, keys)
  label(row.label, path + '.label')
  integer(row.weight, path + '.weight', 0, 100)
  if (row.zone !== undefined) choice(row.zone, path + '.zone', ['any', 'start', 'far', 'center', 'edge'])
  if (row.heat === undefined) return
  const at = path + '.heat'
  ensure(Array.isArray(row.heat) && row.heat.length === 25, 'SHAPE', at, 'для сетки 5×5 укажите ровно 25 значений')
  for (let i = 0; i < 25; i++) integer(row.heat[i], at + '[' + i + ']', 0, 100)
  ensure(row.weight === 0 || row.heat.some(n => n > 0),
    'INPUT', at, 'оставьте хотя бы один доступный сектор или задайте строке нулевой вес')
}

function checkTile(tile, path) {
  checkWeighted(tile, path, tileKeys)
  checkTileStyle(tile, path, { requireColor: true })
  // Поля шаблона ограничены по UTF-16. В самой легенде карты считаются кодовые точки.
  if (tile.badge !== undefined) text(tile.badge, path + '.badge', 6)
  integer(tile.cost, path + '.cost', 0, 9)
}

function checkSites(template, path) {
  integer(template.siteCount, path + '.siteCount', 0, 9)
  let available = 0
  rows(template.sites, path + '.sites', 16, (site, at) => {
    checkWeighted(site, at, siteKeys)
    if (site.secret !== undefined) text(site.secret, at + '.secret', 1024)
    if (site.weight > 0) available++
  })
  ensure(template.siteCount <= available, 'INPUT', path + '.siteCount',
    'уменьшите число точек до ' + available + ' или добавьте строки с положительным весом')
}

function checkSpawns(template, context, path) {
  integer(template.entityCount, path + '.entityCount', 0, 24)
  let required = 0, available = 0
  rows(template.entities, path + '.entities', 16, (spawn, at) => {
    checkWeighted(spawn, at, spawnKeys)
    integer(spawn.min, at + '.min', 0, 24)
    integer(spawn.max, at + '.max', 0, 24)
    ensure(spawn.weight > 0 || spawn.min === 0, 'INPUT', at + '.min', 'при нулевом весе минимум должен быть равен нулю')
    ensure(spawn.min <= spawn.max, 'INPUT', at + '.max', 'максимум должен быть не меньше минимума')
    choice(spawn.interaction, at + '.interaction', ['inspect', 'take', 'talk', 'toggle'])
    checkIcon(spawn.icon, at + '.icon')
    if (spawn.portrait !== undefined) link(context.assets, spawn.portrait, at + '.portrait')
    if (spawn.source !== undefined) link(context.entities, spawn.source, at + '.source')
    if (spawn.description !== undefined) text(spawn.description, at + '.description', 512)
    if (spawn.secret !== undefined) text(spawn.secret, at + '.secret', 1024)
    required += spawn.min
    if (spawn.weight > 0) available += spawn.max
  })
  ensure(template.entityCount >= required, 'INPUT', path + '.entityCount',
    required > 24 ? 'сумма минимумов равна ' + required + '. Снизьте её до 24 или меньше'
      : 'увеличьте число объектов до ' + required + ' или уменьшите минимумы в строках')
  ensure(template.entityCount <= available, 'INPUT', path + '.entityCount',
    'уменьшите число объектов до ' + available + ' или увеличьте максимумы в строках с положительным весом')
}

export function validateGenerator(template, context = {}, path = 'generator') {
  record(template, path, generatorKeys)
  if (template.id !== undefined) key(template.id, path + '.id')
  label(template.name, path + '.name')
  choice(template.layout, path + '.layout', ['river', 'rooms', 'tunnels', 'open'])
  choice(template.grid, path + '.grid', ['auto', 'square', 'hex'])
  const { policy } = context
  ensure(template.grid === 'auto' || policy === undefined || policy === 'both' || template.grid === policy,
    'MAP', path + '.grid', 'правила допускают сетку ' + policy + '. Выберите её или auto')
  choice(template.size, path + '.size', ['small', 'medium', 'large'])
  integer(template.density, path + '.density', 0, 100)
  ensure(typeof template.fog === 'boolean', 'INPUT', path + '.fog', 'ожидается true или false')
  integer(template.radius, path + '.radius', 1, 32)
  rows(template.palette, path + '.palette', 16, checkTile)
  rows(template.backgrounds, path + '.backgrounds', 8, (background, at) => {
    record(background, at, ['asset', 'weight'])
    link(context.assets, background.asset, at + '.asset')
    integer(background.weight, at + '.weight', 0, 100)
  })
  checkSites(template, path)
  checkSpawns(template, context, path)
  return template
}

export function validateGenerators(list, context = {}, path = 'campaign.generators') {
  const names = new Map(), ids = new Set()
  rows(list, path, 24, (template, at) => {
    validateGenerator(template, context, at)
    if (template.id !== undefined) {
      ensure(!ids.has(template.id), 'DUPLICATE', at + '.id', 'повторяется ID генератора «' + template.id + '»')
      ids.add(template.id)
    }
    const name = template.name.trim().toLowerCase()
    ensure(!names.has(name), 'DUPLICATE', at + '.name', 'такое имя уже есть у шаблона №' + names.get(name))
    names.set(name, names.size + 1)
  })
  return list
}
