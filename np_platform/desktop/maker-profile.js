import { library } from './catalog.js'
import { gameIcons, gamePaths } from '../packages/shared/game-symbols.js'
import inspectorEN from '../packages/maker/inspector-en.js'
import blank from '../packages/runner/locales/blank.js'
import shelf from '../packages/runner/locales/library.js'
import english, { commands, hints, placeholders, help } from './maker-english.js'

const preferenceKey = 'np.runner.preferences.v1'
const languageKey = 'np.runner.language.v1'
const own = (dict, key) => Object.hasOwn(dict, key)

function stored(key) {
  try { return globalThis.localStorage?.getItem(key) } catch { return null }
}

function settings(readLanguage, readPreferences, previous, storageChange) {
  let prefs, locale, pack
  const raw = stored(languageKey)
  try { if (raw?.startsWith('{')) pack = JSON.parse(raw) } catch { /* use built-in defaults */ }
  try { locale = readLanguage?.() } catch { /* unavailable in a standalone window */ }
  const saved = pack?.language ?? raw
  // locale.js keeps an in-memory selection. A sibling window can change
  // localStorage before this window has reloaded that selection.
  const fromDisk = storageChange || (previous && raw !== previous.raw && locale === previous.language) ||
    (previous?.fromDisk && locale === previous.language)
  const language = locale
  // Only the locale provider can validate a custom language. A damaged pack
  // must not override its fallback or cause us to translate in the wrong base.
  if ((fromDisk || !locale) && !pack) locale = saved === 'en' ? 'en' : 'ru'
  if (typeof locale !== 'string' || !/^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i.test(locale)) locale = 'ru'
  const value = stored(preferenceKey)
  try { prefs = readPreferences ? readPreferences(value) : JSON.parse(value) } catch { /* damaged preference */ }
  const theme = ['night', 'garnet', 'daylight'].includes(prefs?.theme) ? prefs.theme : 'emerald'
  const shape = ['circle', 'hex'].includes(prefs?.shape) ? prefs.shape : 'square'
  const brightness = Number.isFinite(prefs?.brightness) ? Math.min(140, Math.max(60, Math.round(prefs.brightness))) : 100
  const active = pack?.pack?.language === locale ? pack.pack : null
  return { theme, shape, brightness, locale, language, fromDisk, raw, base: active?.base ?? locale, custom: active?.strings }
}

// Keep the original label in a weak record on the actual text node (or on the
// element for attributes). Recycled controls can get new Russian labels at any
// time. Never use a reverse dictionary: two labels can have the same translation.
function sourceMemory() {
  const values = new WeakMap()
  function source(node, key, current) {
    const item = values.get(node)?.[key]
    return current === item?.rendered ? item?.original : current
  }
  function apply(node, key, render, canonical) {
    const value = key === 'text' ? node.data : node.getAttribute(key)
    if (!value) return
    const original = canonical ?? source(node, key, value)
    const rendered = render ? render(original) : original
    if (typeof rendered !== 'string' || (rendered === value && original === value)) return
    if (!values.has(node)) values.set(node, {})
    values.get(node)[key] = { original, rendered }
    if (rendered === value) return
    if (key === 'text') node.data = rendered
    else node.setAttribute(key, rendered)
  }
  return { apply, label: node => node.nodeType === 3 ? source(node, 'text', node.data)
    : source(node, 'aria-label', node.getAttribute('aria-label')) }
}

// Select options often *are* project names. Only known internal controls and
// their explicit sentinel values are UI. An option without a value attribute
// would also change its submitted value if its text were translated.
const fixedMenus = new Set([
  'Разрешённые сетки', 'Форма клеток', 'Вид местности', 'Препятствие для взгляда',
  'Прохождение взгляда', 'Способ рисования', 'Размер кисти', 'Фигуры с текущей карты',
  'Кто видит', 'В краткой карточке', 'Выбор в партии', 'Область', 'Вид функции',
  'Повторное наложение', 'Политика конфликтов', 'Порядок действий', 'Порядок инициативы',
  'Операция', 'Видимость', 'Логическое значение', 'Фильтр изображений',
])
const emptyChoices = new Set([
  'Без изображения', 'Без подложки', 'Нет', 'Без шкалы', 'Выберите сущность', 'Нет связи',
  'Выберите героя', 'Выберите команду', 'Убрать из команды', 'Выберите порядок', 'Без владельца',
  'Выберите покрытие', 'Выберите режим', 'Выберите изображение…', 'Одинаковый радиус',
  'Новая зона', 'По умолчанию',
  'Без условия', 'Всегда на карте', 'Вся карта', 'Выберите фигуру', 'Выберите поле',
  'Любое поле', 'Без затрат', 'Без привязки', 'Без реплики', 'Всегда', 'Сам герой',
  'Число', 'Число или формула', 'По порядку команд', 'По приоритету типа',
])
const icons = new Map(gameIcons)
const typeTerms = { Number: 'Число', String: 'Текст', Boolean: 'Да или нет' }
const listTerms = { List: 'Список', Set: 'Без повторов', Map: 'Словарь' }
function typeOption(value, source, tr) {
  if (value === 'Null' && source === 'Пусто') return tr(source)
  const base = value.replace(/\?$/, '')
  const collection = /^(List|Set|Map)<(?:String,)?(.+)>$/.exec(base)
  const term = collection?.[2] ?? base
  // The text before the canonical type can contain identifiers such as "Текст".
  // Only the canonical primitives describe translatable terms.
  const part = own(typeTerms, term) ? tr(typeTerms[term]) : term
  if (source.endsWith(' (' + value + ')')) {
    const name = base === 'List<List<Number>>' ? tr('Сетка чисел')
      : collection ? tr(listTerms[collection[1]]) + ' · ' + part : part
    return name + (base === value ? '' : ' ' + tr('или пусто')) + ' (' + value + ')'
  }
  for (const kind of ['выбор', 'структура', 'сущность'])
    if (source === value + ' · ' + kind) return value + ' · ' + tr(kind)
  return source
}

function option(node, source, tr, label) {
  const menu = node.parentElement
  if (!menu?.matches('select') || !node.hasAttribute('value') || source === node.value) return source
  if (menu.matches('[data-quick=actor],[data-quick=action],[data-quick=field],[data-maker=board-picker]') ||
      menu.closest('.mk-choices,.mk-quick-params,.mk-trial-list')) return source
  if (menu.dataset.zoneField === 'texture') {
    if (node.value.startsWith('tile:')) return source.replace(/^Материал · /, tr('Материал') + ' · ')
    return node.value ? source : staticText(commands, source, tr)
  }
  if (['visibility', 'passable', 'property-type'].includes(menu.dataset.zoneField)) return staticText(english, source, tr)
  if (label(menu) === 'Выбор зоны' && node.value !== '')
    return source.replace(/клеток (\d+)$/, (_, n) => tr('клеток {n}', { n }))
  if (menu.hasAttribute('data-access')) return staticText(commands, source, tr)
  const name = label(menu)
  if (node.value === '\u0001self' && source === 'На себя') return tr(source)
  if (name === 'Значок' && icons.get(node.value) === source) return tr(source)
  if (name === 'Тип данных' || name === 'Тип результата' || name === 'Тип параметра' || /^Тип поля \d+$/.test(name) ||
      menu.matches('[data-maker="parameter-type"],[data-maker="function-param-type"]'))
    return typeOption(node.value, source, tr)
  if (node.value === '' && node.index === 0 && emptyChoices.has(source)) return tr(source)
  if (menu.closest('.mk-library-field,.mk-structured-field') && !menu.hasAttribute('data-structured-presence'))
    return source
  if (name === 'Поле зрения фигуры' && menu.closest('.mk-field'))
    return source.replace(/ · фигур (\d+)$/, (_, count) => ' · ' + tr('фигур') + ' ' + count)
  if (name === 'Поле' && menu.closest('dialog')?.querySelector('.mk-section > .mk-sample'))
    return source.replace(/ · (число|строка|да \/ нет)$/, (_, kind) => ' · ' + tr(kind))
  if (node.value === '-1' && source === 'В сцене' && name === 'Источник цен') return tr(source)
  if ((node.value === 'true' && source === 'Да' || node.value === 'false' && source === 'Нет') &&
      menu.options.length === 2 && menu.options[0].value === 'true' && menu.options[1].value === 'false') return tr(source)
  if (menu.matches('[data-event]') && source.startsWith('Из сцены · ')) return tr('Из сцены') + source.slice(8)
  if (menu.matches('[data-maker=asset-filter]')) return counter(source, tr)
  if (name === 'Слой' || name === 'Править слой') {
    if (node.value === 'rules' || node.value === 'campaign') return command(source, tr)
    return source
  }
  if (name === 'Фигура') return source.replace(/ · (на карте|вне карты|резерв)$/, (_, key) => ' · ' + tr(key))
  if (fixedMenus.has(name) || name === 'Значок' || name === 'Основа' && node.value === 'blank' ||
      name === 'Количество' && menu.options[0]?.value === 'one' ||
      name === 'Значение' && menu.options[0]?.value === 'value' ||
      menu.matches('[data-event],[data-effect=kind],[data-effect=mode],[data-structured-presence],[data-maker=grid-policy],[data-maker=map-grid]') ||
      menu.closest('.mk-choice-group') && menu.options[0]?.value === 'auto' && menu.options[1]?.value === 'only') {
    if (name === 'Размер кисти' && source === '1 клетка') return tr(source)
    if (name === 'Размер кисти') return source.replace(/^Радиус (?=\d)/, () => tr('Радиус') + ' ')
    return staticText(commands, source, tr)
  }
  return source
}

const staticText = (table, source, tr) => own(table, source) ? tr(source) : source
function counter(source, tr) {
  const m = /^(.*?)( · (?:№ )?\d+(?:\/\d+)?| № \d+| \d+)$/.exec(source)
  return m && own(commands, m[1]) ? tr(m[1]) + m[2] : staticText(commands, source, tr)
}

function command(source, tr) {
  if (own(commands, source)) return tr(source)
  const access = /^(Карточка и доступ|Доступ к шаблону|Видимость действия) · (.+)$/s.exec(source)
  if (access) {
    const key = access[1] === 'Карточка и доступ' ? 'id' : 'name'
    return tr(access[1] + ' · {' + key + '}', { [key]: access[2] })
  }
  const shortcut = /^([1-9N] · )(.+)$/.exec(source)
  if (shortcut) return shortcut[1] + staticText(commands, shortcut[2], tr)
  const sep = source.indexOf(' · ')
  if (sep > 0) {
    const label = source.slice(0, sep)
    const suffix = source.slice(sep + 3)
    if (own(commands, label)) return tr(label) + ' · ' +
      (['Поиск', 'Выбор', 'Добавить'].includes(label) ? staticText(commands, suffix, tr) : suffix)
  }
  const coordinates = /^Добавить координаты (\S+) и (\S+) для карты$/.exec(source)
  if (coordinates) return tr('Добавить координаты {x} и {y} для карты', { x: coordinates[1], y: coordinates[2] })
  const copy = /^Скопировать в кампанию из «(.+)»$/su.exec(source)
  if (copy) return tr('Скопировать в кампанию из «{name}»', { name: copy[1] })
  const transfer = /^Перенести между списками «(.+)»$/u.exec(source)
  if (transfer) return tr('Перенести между списками «{name}»', { name: transfer[1] })
  if (source.startsWith('К типу ')) return tr('К типу {name}', { name: source.slice(7) })
  return counter(source, tr)
}

// Keep the board (often thousands of cells), JSON, formulas, party cards,
// search results and previews out of both the initial walk and later mutations.
const ignore = [
  '.np-hint', 'svg', 'canvas:not(.mk-navigator canvas)', 'img', 'script', 'style', 'pre', 'code', 'datalist', '[contenteditable]',
  '.np-blank [data-blank=language]', '.np-blank [data-blank=example]', '.np-blank-file',
  '[data-cell-action=zone]:not([data-inspector-ui])', '[translate=no]', '.np-generator', '.mk-chart', '.mk-card', '.mk-chip > *', '.mk-bar', '.mk-stats',
  '.mk-hero', '.mk-error', '.mk-value > *', '.mk-description', '.mk-fragment', '.mk-tree', '.mk-preview:not(.mk-campaign .mk-preview)',
  '.mk-item:not([data-campaign],[data-type],.mk-campaign .mk-record > .mk-item,.mk-entities [data-field] > .mk-item)',
  '.mk-sheet-tabs', '.mk-sheet-example', '.mk-parameter-hint', '.mk-library-value',
  '.mk-quick-name', '.mk-quick-values', '[data-quick-actor]', '.mk-quick-params > :not(.mk-toggle)', '.mk-quick-targets',
  '.mk-trial-columns > :first-child > :nth-child(3)', '.mk-trial-diff', '.mk-fx-functions', '.mk-fx-field',
  '[data-formula-path]:not([data-formula-path=root])', '[data-formula-child]', '.mk-effect-bindings', '.mk-effect-branch', '.mk-effect-open',
  '.mk-resource-full', '.mk-resource-sample', '.mk-structured-caption > strong', '.mk-pack-choices', '.mk-choices .mk-toggle',
  '.mk-trial-list .mk-toggle', '.mk-pack-source pre',
].join(',')

function dialogCaption(modal, value, tr) {
  // Image viewers have the file name as the dialog title. Two property
  // editors use nothing but author-defined entity, type and field names.
  if (modal.querySelector('.mk-resource-full')) return value
  const body = modal.querySelector('.mk-modal-body')?.firstElementChild
  if (body?.firstElementChild?.matches('.mk-hint') && value.includes(' · ') &&
      !modal.matches('.mk-wide,.mk-mode-form,.mk-formula,[data-effect]')) return value
  if (body?.firstElementChild?.matches('.mk-heading') && body.querySelector('.mk-field') &&
      !modal.matches('.mk-wide,.mk-mode-form,.mk-formula,[data-effect]') && value.includes(' · ')) return value
  const template = /^Удалить шаблон «(.+)»\?$/su.exec(value)
  if (template) return tr('Удалить шаблон «{name}»?', { name: template[1] })
  return command(value, tr)
}

function heading(node, source, tr) {
  if (node.matches('.mk-form > .mk-heading > h2, .mk-quick-test > .mk-heading > h2'))
    return dialogCaption(node.closest('dialog'), source, tr)
  if (node.matches('.mk-empty > h2, .mk-left h2, .mk-common-rules .mk-section > .mk-heading > h2'))
    return staticText(commands, source, tr)
  const parent = node.parentElement
  if (parent.matches('.mk-map-head')) return source
  if (parent.matches('.mk-heading')) {
    if (parent.closest('dialog')?.querySelector('[data-maker=required-samples]')) return counter(source, tr)
    if (parent.matches('.mk-rules .mk-main > .mk-stack > .mk-heading, .mk-entities .mk-main > .mk-stack > .mk-heading')) return source
    if (parent.matches('.mk-campaign .mk-main > .mk-stack > .mk-heading') && parent.querySelector('.mk-mini') &&
        parent.querySelector('.mk-badge')) return source
    if (parent.closest('.mk-inspector')?.querySelector('[data-maker=asset-replace]') && parent.parentElement.matches('.mk-inspector > .mk-stack')) return source
    if (parent.matches('.mk-modal-body > .mk-stack > .mk-heading') &&
        (parent.querySelector('.mk-badge') || parent.parentElement.querySelector('[data-pack=effective]'))) return source
    if (parent.closest('.mk-pack-detail') && !parent.parentElement.matches('.mk-section') &&
        !parent.parentElement.querySelector('[data-pack=board]')) return source
    if (parent.closest('.mk-pack-detail') && parent.parentElement.querySelector('.mk-pack-hash') &&
        parent.parentElement.querySelector('.mk-badge')) return source
    if (parent.closest('.mk-modal-body') && parent.nextElementSibling?.matches('.mk-hint') &&
        parent.parentElement.querySelector('[data-priority-path]')) return source
    return staticText(commands, source, tr)
  }
  return node.matches('.mk-inspector > .mk-stack > h2') ? staticText(commands, source, tr) : source
}

function logText(value, tr) {
  // These lines are produced by view.js. Keep paths, IDs and names opaque.
  const occupied = /^Клетка занята · (.+)\. Выберите свободное место\.$/s.exec(value)
  if (occupied) return tr('Клетка занята · {name}. Выберите свободное место.', { name: occupied[1] })
  const part = value.indexOf(' · ')
  const start = part < 0 ? value : value.slice(0, part)
  return own(hints, start) || own(commands, start) ? tr(start) + value.slice(start.length) : value
}

// Only the fully system-generated form of the coordinate strip is safe.
// Material names and party details can themselves contain separators.
function coordinates(value, tr) {
  const match = /^(\d+, \d+ · )(Закрыто для движения|Цена ([\d.e+-]+)) · (Пропускает взгляд|Перекрывает обзор)$/.exec(value)
  if (!match) return value
  return match[1] + (match[3] ? tr('Цена {cost}', { cost: match[3] }) : tr(match[2])) + ' · ' + tr(match[4])
}

function layerHint(value, tr) {
  const message = 'У типа «{type}» добавьте изменяемое поле List<List<Number>>. Поля цен всех карт исключены.'
  const matches = /^У типа «([^»]+)» добавьте изменяемое поле List<List<Number>>\. Поля цен всех карт исключены\.$/.exec(value)
  return matches ? tr(message, { type: matches[1] }) : staticText(hints, value, tr)
}

function formulaLabel(node, value, tr) {
  if (node.matches('.mk-fx-structure > .mk-row > strong') && value === 'Состав') return tr('Структура формулы')
  if (node.matches('.mk-fx-structure .mk-badge') && /^Заполнить · \d+$/.test(value)) return counter(value, tr)
  const active = node.closest('.mk-fx-stage')?.querySelector('[data-formula-path=root][aria-pressed=true]')
  if (node.closest('[data-formula-path=root]') || (active && node.closest('.mk-fx-inspector > .mk-row:first-child'))) {
    // The title in a filled node can be an author-defined variable or literal.
    if (value === 'Результат' && node.matches('.mk-fx-node > small, .mk-fx-inspector > .mk-row:first-child > strong')) return tr(value)
    if (value === 'Результат · Выбрать значение' && node.matches('.mk-fx-missing'))
      return tr('Результат') + ' · ' + tr('Выбрать значение')
    if (value === 'Выбрать значение' && node.parentElement.matches('.mk-fx-missing')) return tr(value)
    if (value === 'Да / нет' && node.matches('.mk-badge')) return tr(value)
    if (value === 'Результат · Да / нет' && node.matches('.mk-fx-inspector > .mk-row:first-child'))
      return tr('Результат') + ' · ' + tr('Да / нет')
  }
  return value
}

function hookHint(button, value, tr) {
  // The same element previews a one-line command when the hook is populated.
  // Only the empty (plus) and unsupported (disabled) states have static hints.
  if (button.disabled) return value === 'Сохранится в исходнике' ? tr(value) : value
  if (value === 'Добавить команды' && button.querySelector('svg path')?.getAttribute('d') === gamePaths.plus)
    return tr(value)
  return value
}

// A record in the overview can contain an ID, a custom mode name, or a
// comma-separated list of character names. Only the map, atlas and roster
// headings are generated. Never look up the scene ID or the roster contents.
function recordLabel(item, value, detail, tr) {
  const row = item.parentElement
  if (!row?.matches('.mk-record')) return value
  if (detail && row.matches('.mk-entities .mk-record[data-field]')) {
    // Schema type · source · optional declaring type
    const parts = value.split(' · ')
    if (parts.length >= 2 && ['формула', 'задано здесь', 'нужно заполнить', 'итоговое значение', 'из типа'].includes(parts[1]))
      parts[1] = tr(parts[1])
    return parts.join(' · ')
  }
  const campaign = row.closest('.mk-campaign')
  const tab = campaign?.querySelector('[data-campaign][aria-pressed=true]')?.dataset.campaign
  if (tab === 'cast' && !detail && row.matches('.mk-main > .mk-stack > .mk-record') && value === 'Состав тренировки')
    return tr(value)
  if (tab !== 'overview' || !row.matches('.mk-main > .mk-stack > .mk-section > .mk-record')) return value
  if (!row.previousElementSibling?.matches('.mk-record'))
    return detail ? value.replace(/ · (Свободный|По ходам)$/, (_, flow) => ' · ' + tr(flow)) : value
  if (detail && !row.nextElementSibling) return value
  return command(value, tr)
}

function cellTitle(value, tr) {
  return value.replace(/^Клетка (\d+), (\d+)$/, (_, x, y) => tr('Клетка {x}, {y}', { x, y }))
}

function mapHint(value, tr) {
  if (own(english, value)) return tr(value)
  if (/^(Текстура|Цвет) \d+ %|^Без оформления · 0 %/.test(value))
    return value.replace(/^Без оформления · 0 %/, tr('Без оформления · 0 %')).split(' · ').map(part =>
      part.replace(/^(Текстура|Цвет|Цена)(?= \d)/, (_, label) => tr(label))
        .replace(/^(Портал|Проход открыт|Проход закрыт|Открытый обзор|Скрытый обзор|Скрыта)$/, (_, label) => tr(label))
    ).join(' · ')
  const order = 'Верхний слой рисуется последним. Из совпавших настроек действует последняя.'
  const hidden = 'Скрытая зона сохраняет правила, но портал не срабатывает.'
  if (value === order + ' ' + hidden) return tr(order) + ' ' + tr(hidden)
  return layerHint(value, tr)
}

function makerText(node, value, tr, label) {
  if (node.closest('[data-inspector-ui]') && own(inspectorEN, value)) return tr(value, undefined, inspectorEN)
  if (node.matches('.mk-hint[role=status]') && node.parentElement.querySelector('[data-field-search]')) {
    const found = /^Найдено · (\d+) из (\d+)$/.exec(value)
    if (found) return tr('Найдено · {n} из {all}', { n: found[1], all: found[2] })
    return staticText(english, value, tr)
  }
  if (node.matches('.mk-cell-menu > .mk-row > strong')) return cellTitle(value, tr)
  if (node.matches('[data-maker=map-catalog] > summary')) return staticText(commands, value, tr)
  if (node.matches('.mk-layer-form .mk-hint, .mk-cell-menu .mk-hint')) return command(value, tr)
  if (node.matches('.np-dock-text')) return staticText(commands, value, tr)
  if (node.matches('option')) return option(node, value, tr, label)
  if (node.matches('[data-pack=owner-notice]')) return staticText(hints, value, tr)
  if (node.matches('[data-pack=owner-notice] .mk-hint')) return value
  if (node.closest('[data-export-access]')) {
    if (node.matches('.mk-alert, .mk-hint')) return staticText(hints, value, tr)
    if (node.matches('h2, [data-export-access=nppack] strong')) return staticText(commands, value, tr)
    if (node.matches('strong, code')) return value
  }
  if (node.matches('.mk-access-note')) {
    const inherited = /^Из нижнего слоя · (.+?)\. (.+)$/s.exec(value)
    return inherited ? tr('Из нижнего слоя · {access}. {hint}', {
      access: staticText(commands, inherited[1], tr), hint: staticText(hints, inherited[2], tr),
    }) : staticText(hints, value, tr)
  }
  if (node.matches('.mk-access-details > summary')) return staticText(commands, value, tr)
  if (node.matches('.mk-badge')) {
    const badge = /^(Карточка|Инвентарь) · (.+)$/.exec(value)
    if (badge && own(commands, badge[2])) return tr(badge[1] + ' · {access}', { access: tr(badge[2]) })
    if (value === 'Скрыто целиком') return tr(value)
  }
  if (node.matches('h2')) return heading(node, value, tr)
  if (node.matches('.mk-campaign .mk-preview') &&
      node.closest('.mk-campaign').querySelector('[data-campaign=modes][aria-pressed=true]'))
    return value.replace(/ · (Свободный|По ходам|Порядок не задан)$/, (_, flow) => ' · ' + tr(flow))
  if (node.matches('.mk-quick-form > .mk-hint')) {
    // The form appends the author's action hint after a system instruction.
    // Only the dedicated coordinate pair guarantees this prefix is generated.
    const prompt = 'Нажмите клетку или введите координаты.'
    if (node.previousElementSibling?.querySelector(':scope > .mk-pair > * input[data-quick-param]') &&
        node.closest('.mk-quick-test')?.querySelector('.mk-quick-map-name') && value.startsWith(prompt))
      return tr(prompt) + value.slice(prompt.length)
    return value
  }
  if (node.matches('.mk-coordinate')) return coordinates(value, tr)
  if (node.matches('.mk-map-tip') && !own(commands, value)) return layerHint(value, tr)
  if (node.matches('.mk-fx-structure > .mk-row > *, [data-formula-path=root] > *, .mk-fx-inspector > .mk-row:first-child > :is(strong,.mk-badge)'))
    return formulaLabel(node, value, tr)
  if (node.matches('.mk-status-hook-button > .mk-status-hook-text > small'))
    return hookHint(node.parentElement.parentElement, value, tr)
  if (node.matches('.mk-structured-caption > .mk-muted, .mk-structured-fields > .mk-muted')) return staticText(commands, value, tr)
  if (node.matches('.mk-record > .mk-item > .mk-item-text > :is(strong,small)'))
    return recordLabel(node.closest('.mk-item'), value, node.matches('small'), tr)
  if (node.matches('.mk-quick-phase > strong') && value.startsWith('Ходит ') && !value.includes(' · '))
    return tr('Ходит {name}', { name: value.slice(6) })
  if (node.matches('.mk-row > strong:first-child') && node.nextElementSibling?.matches('.mk-spacer') &&
      node.parentElement.querySelector('.mk-button[aria-label]') && ['Параметры', 'Стоимость'].includes(value))
    return tr(value)
  if (node.matches('.mk-quick-result[data-state=ok] > div > :is(strong,p)')) {
    // Later lines in this same box are authored log messages.
    const list = node.parentElement.children
    if (list.length === 2 && list[0].matches('strong') && list[1].matches('p') &&
        list[0].firstChild && list[1].firstChild && label(list[0].firstChild) === 'Черновик останется без изменений.' &&
        label(list[1].firstChild) === 'Выберите действие и нажмите «Выполнить».') return tr(value)
    return value
  }
  if (node.matches('.mk-button > span:not([class]), .mk-button > span[class=""]')) {
    const button = node.parentElement
    if (button.matches('.mk-status-hook-button, .mk-item, .mk-card, [data-quick-actor], [data-sheet-tab]')) return value
    // Buttons with no icon in an effect's suggestions are raw event/status names.
    if (button.matches('.mk-subtle') && !button.querySelector('svg') &&
        !button.matches('[data-formula],[data-effect],[data-pack],.mk-log button')) return value
    if (button.closest('.mk-pack-detail') && !button.hasAttribute('data-pack')) return value
    if (value === 'Добавить команду' && button.matches('[data-maker=add-team]')) return tr('Добавить команду')
    if (value === 'Добавить команду') return tr('Добавить команду NP Script')
    return command(value, tr)
  }
  if (node.matches('.mk-item[data-campaign] strong, .mk-party-caption > span, .mk-field > span:first-child, .mk-toggle,' +
      '.mk-gen-sample > :is(span,label), .mk-choice-group > .mk-row > strong, .mk-status-hook-text > strong,' +
      '.mk-effect-controls > strong, .mk-map-tip, .mk-background-status, .mk-quick-map-tools > strong,' +
      '.mk-quick-phase > .mk-muted,.mk-quick-queue > .mk-muted,.mk-trial-group > h3, .mk-quick-sheet > summary,' +
      '.mk-trial-output > .mk-stack > strong, .mk-trial summary, .mk-modal-body .mk-details > summary,' +
      '.mk-library-more > summary,.mk-library-field > .mk-row > .mk-gold')) {
    return command(value, tr)
  }
  if (node.matches('[data-type] .mk-item-text > small')) {
    if (/^Поля · \d+$/.test(value)) return counter(value, tr)
    return value.replace(/^(Абстрактный)?( · )?(от )?/, (_, prefix, sep, from) =>
      (prefix ? tr(prefix) : '') + (sep ?? '') + (from ? tr('от') + ' ' : ''))
  }
  if (node.matches('.mk-inspector > .mk-stack > .mk-row, .mk-pack-dialog .mk-pack-warning, .mk-pack-dialog .mk-pack-problem'))
    return counter(value, tr)
  if (node.matches('.mk-badge')) {
    if (node.matches('.mk-campaign .mk-inspector .mk-row > .mk-badge') &&
        node.closest('.mk-campaign').querySelector('[data-campaign=assets][aria-pressed=true]'))
      return value.replace(/^([\d\s,]+) (Б|КиБ|МиБ)$/, (_, number, units) => number + ' ' + tr(units))
    if (node.matches('.mk-rules .mk-main > .mk-stack > .mk-heading > .mk-badge') && value.startsWith('от '))
      return tr('от') + ' ' + value.slice(3)
    if (node.matches('.mk-entities .mk-inspector > .mk-stack > .mk-row > .mk-badge, [data-mode] > .mk-badge,' +
        '.mk-mode-form .mk-row > .mk-badge, .mk-choice-group .mk-badge, .mk-quick-map-tools > .mk-badge,' +
        '.mk-team-actor > .mk-badge, .mk-rules .mk-main > .mk-stack > .mk-heading > .mk-badge')) return counter(value, tr)
    return value
  }
  if (node.matches('.mk-log-line > span:last-child,.mk-toast > span')) return logText(value, tr)
  if (node.matches('.mk-modal-body .mk-pair > :is(kbd,span)') &&
      node.parentElement.firstElementChild?.matches('kbd')) return staticText(help, value, tr)
  if (node.matches('.mk-hint, .mk-alert') && node.closest('dialog')?.querySelector('[data-maker=required-samples]')) {
    const note = 'Карта и состав участников останутся прежними. Ctrl+Z отменит всю операцию.'
    if (!value.endsWith(note)) return own(hints, value) ? tr(value) : command(value, tr)
    const lead = value.slice(0, -note.length - 1)
    const target = /^Сущность «(.+)» получит выбранный образец\. Остальные будут созданы отдельно\.$/.exec(lead)
    return (target ? tr('Сущность «{id}» получит выбранный образец. Остальные будут созданы отдельно.', { id: target[1] })
      : staticText(commands, lead, tr)) + ' ' + tr(note)
  }
  if (node.matches('.mk-hint, .mk-field > small, .mk-form > .mk-alert')) {
    if (node.matches('.mk-field > small')) {
      const length = /^Необязательно, до (\d+) символов\.$/.exec(value)
      if (length) return tr('Необязательно, до {n} символов.', { n: length[1] })
      const range = /^От 1 до (\d+)$/.exec(value)
      if (range) return tr('От 1 до {n}', { n: range[1] })
    }
    if (node.matches('.mk-map .mk-inspector .mk-hint')) return mapHint(value, tr)
    if (node.matches('.mk-section > .mk-hint') && node.nextElementSibling?.matches('.mk-sample') &&
        value === 'В начале партии') return tr(value)
    if (node.matches('.mk-library-field > .mk-hint, .mk-library-detail > .mk-stack > .mk-hint')) {
      const target = /^Сначала создайте цель связи типа «([^»]+)»\.$/.exec(value)
      if (target) return tr('Сначала создайте цель связи типа «{type}».', { type: target[1] })
      return command(value, tr)
    }
    if (node.matches('.mk-entity-library .mk-modal-body > .mk-stack > .mk-hint')) {
      const target = /^Сохранится ID «(.+)». На следующем шаге можно настроить значения и связи\.$/.exec(value)
      if (target) return tr('Сохранится ID «{id}». На следующем шаге можно настроить значения и связи.', { id: target[1] })
    }
    if (node.matches('.mk-entities .mk-section > .mk-hint')) {
      const target = /^Выберите тип или возьмите значения и оформление готовой сущности\. ID «(.+)» сохранится\.$/.exec(value)
      if (target) return tr('Выберите тип или возьмите значения и оформление готовой сущности. ID «{id}» сохранится.', { id: target[1] })
    }
    const modal = node.closest('dialog')
    if (modal && ['Удалить строку?', 'Удалить таймер?', 'Удалить изображение?'].includes(label(modal))) return value
    if (modal && !modal.matches('.mk-wide') && node.matches('.mk-modal-body > .mk-stack > .mk-hint:first-child') &&
        /^\S+ · [^·]+ · (Задано у сущности|Итоговое значение|Значение типа)$/.test(value))
      return value.replace(/ · ([^·]+)$/, (_, key) => ' · ' + tr(key))
    if (node.matches('.mk-sample .mk-hint')) {
      if (!node.parentElement.matches('.mk-sample') || !node.nextElementSibling?.matches('strong')) return value
      return staticText(commands, value, tr)
    }
    if (node.matches('.mk-quick-controls > .mk-row + .mk-hint, .mk-effect-params')) return value
    if (node.matches('.mk-hint') && node.previousElementSibling?.matches('[data-maker=grid-rules]'))
      return staticText(commands, value, tr)
    return staticText(hints, value, tr)
  }
  return value
}

function makerAttribute(node, key, value, tr, label) {
  if (node.closest('[data-inspector-ui]') && own(inspectorEN, value)) return tr(value, undefined, inspectorEN)
  if (node.matches('dialog.mk-cell-menu')) return cellTitle(value, tr)
  if (node.matches('[data-zone-field],.mk-layer-form input[type=range],[data-maker=figure-query],[data-field-search]'))
    return staticText(english, value, tr)
  if (node.matches('.np-dock-tool, .np-dock-move, .np-dock-size, .np-dock-slot, .np-dock-menu'))
    return staticText(commands, value, tr)
  if (node.matches('.mk-chip')) return key === 'aria-label' && value === 'Покрытие · ' + node.dataset.npHint
    ? tr('Покрытие') + ' · ' + node.dataset.npHint : value
  if (key === 'placeholder') {
    // Fields can borrow a placeholder from an inherited author label.
    const dialog = node.closest('dialog')
    if (node.matches('.mk-parameter-name input, .mk-section input[readonly]') ||
        (label(node) === 'Подпись' && dialog && /^(Новый параметр|Параметр № \d+)$/.test(label(dialog)))) return value
    if (node.closest('.mk-field')?.nextElementSibling?.querySelector('select option[value=public]')) {
      const newField = node.closest('.mk-wide')?.querySelector('.mk-modal-body > .mk-stack > .mk-field:first-child > input:not([readonly])')
      if (!newField || value !== 'Как в правилах') return value
    }
    return staticText(placeholders, value, tr)
  }
  if (node.matches('dialog.mk-dialog')) return dialogCaption(node, value, tr)
  if (node.matches('.mk-map-tip') && !own(commands, value)) return layerHint(value, tr)
  if (node.matches('.mk-coordinate')) return coordinates(value, tr)
  if (node.matches('.mk-fx-structure .mk-badge, [data-formula-path=root], .mk-fx-inspector > .mk-row:first-child'))
    return formulaLabel(node, value, tr)
  if (node.matches('.mk-status-hook-button')) return hookHint(node, value, tr)
  if (node.matches('.mk-record > .mk-item') && key === 'data-np-hint') return recordLabel(node, value, false, tr)
  if (node.matches('.mk-scale, .mk-navigator canvas')) return staticText(commands, value, tr)
  if (node.matches('[data-campaign],.mk-map-tip,.mk-gen-sample,.mk-toolbar,.mk-choices,.mk-formula > .mk-form > .mk-heading h2'))
    return command(value, tr)
  if (node.matches('.mk-button:not(.mk-status-hook-button,.mk-item,.mk-card)')) {
    if (node.matches('.mk-status-formula,[data-formula-branch]')) return value
    if (node.matches('.mk-mode-form .mk-modal-foot .mk-button')) {
      const section = /^Перейти к разделу «(Переходы|Состав|После действия|События)»$/.exec(value)
      if (section) return tr('Перейти к разделу «{name}»', { name: tr(section[1]) })
    }
    if (node.previousElementSibling?.matches('.mk-field') && /^Формула · (Минимум|Максимум)$/.test(value))
      return tr('Формула') + ' · ' + tr(value.split(' · ')[1])
    return command(value, tr)
  }
  if (key !== 'aria-label') return value
  if (node.matches('.mk-library-field > .mk-row > .mk-toggle input')) return command(value, tr)
  if (node.closest('.mk-library-field, .mk-structured-field')) return value
  if (node.matches('.mk-field > :is(select,input,textarea), [type=search], [data-event], [data-effect], [data-maker=board-picker],' +
      '[data-pack], [data-team-mode], [data-initiative-mode], [data-team]')) return command(value, tr)
  if (node.matches('input,textarea,select') && /^(?:Исходный JSON|Текст отчёта|Имя параметра|Тип параметра|Поле ресурса|Цена или формула|ID зависимости|Точная версия зависимости|Выбрать цвет|Фильтр изображений|Имя поля \d+|Вариант \d+|Тип поля \d+|Название команды № \d+)$/.test(value))
    return command(value, tr)
  return value
}

const catalog = new Map(library.map(entry => [entry.key, entry]))
const storyFields = new Set(['description', 'party', 'time', 'map'])
function storySource(node) {
  // Library descriptions are fixed product copy. The example titles, rule
  // names and the context in the window header are project data.
  if (node.matches('#library [data-story] small, #library .np-cover-content > [id^=story-], #library .np-stats [id^=story-]')) {
    const field = node.tagName === 'SMALL' ? 'kind' : node.id.slice(6)
    if (field !== 'kind' && !storyFields.has(field)) return
    const key = (node.closest('[data-story]') || node.closest('#library').querySelector('[data-story][aria-pressed=true]'))?.dataset.story
    return catalog.get(key)?.[field]
  }
}

function shellText(node, value, tr) {
  if (node.matches('.np-head nav, .np-head [data-tab], #draft-dot, #library-title, #story-hint, #library .np-shelf-list,' +
      '#library [data-operation], #library [data-operation] :is(b,small), #np-note button')) return staticText(commands, value, tr)
  return value
}

// Desktop confirmation buttons may already be translated by mountQuestion.
// Recognize only the fixed slots here. A path following a blank line is opaque.
const questionSlots = {
  'replace-title': ['Открыть другой проект?', 'Сохранить копию проекта?', 'Заменить project.json?', 'Выйти из приложения?'],
  agree: ['Открыть', 'Выбрать папку', 'Выбрать имя', 'Заменить', 'Выйти'],
  cancel: ['Отмена', 'Вернуться'],
  section: ['Игровой стол'],
}
const folderWarning = 'В выбранной папке уже есть проект. При сохранении его содержимое изменится.'
const questionLines = [
  'Несохранённые изменения в NP Maker будут потеряны.', 'В редакторе есть несохранённые изменения.',
  'За это время стол изменился. Проверьте, можно ли завершить работу.',
  'В партии есть несохранённые действия.', 'Комната ведущего закроется. Игроки отключатся.',
  ...Object.keys(hints).filter(key => key.startsWith('Это прежний формат NP.')),
]
function questionLabel(element, key, value, t, tr) {
  if (element.matches('button[value=close]') && key === 'aria-label') return tr('Закрыть без изменений')
  if (key !== 'text') return value
  const known = (line, keys) => keys.find(source => source === line || t?.(source) === line)
  if (element.id === 'replace-detail') {
    const lines = value.split('\n')
    if (known(lines[0], [folderWarning]) && lines[1] === '') return [tr(folderWarning), ...lines.slice(1)].join('\n')
    return lines.map(line => {
      const source = known(line, questionLines)
      return source ? tr(source) : line
    }).join('\n')
  }
  const slot = element.matches('.np-question-section') ? 'section' : element.id || element.value
  const source = own(questionSlots, slot) && known(value, questionSlots[slot])
  return source ? tr(source) : value
}

// chooseBlank already accepts t. Identify pre-localized labels by slot, so a
// second language change can restore the source even with duplicate captions.
const blankTitles = {
  open: 'Открытые правила', empty: 'Без правил', example: 'Из библиотеки',
  current: 'Из открытого проекта', file: 'Из файла',
}
const blankNotes = {
  empty: 'Все действия вы задаёте сами.', example: 'Правила и шаблоны одной из игр.',
  current: 'Включая правки в редакторе.',
}
const blankFields = {
  name: 'Название кампании', language: 'Язык подписей', example: 'Игра из библиотеки',
  grid: 'Сетка', width: 'Ширина · 2–128', height: 'Высота · 2–96',
}
function blankSource(element, key, dialog) {
  const control = element.dataset.blank
  if (key !== 'text') {
    if (key === 'placeholder' && control === 'name') return 'Необязательно'
    if (key === 'aria-label' && control === 'close') return 'Закрыть без изменений'
    if (key === 'aria-label' && control === 'source') return blankTitles[element.value]
    return
  }
  if (element.id === 'np-blank-title') return 'Пустая кампания'
  if (element.id === 'np-blank-intro') return 'Выберите правила. Фигуры вы добавите сами.'
  if (element.matches('.np-blank-sources legend')) return 'Источник правил'
  if (element.matches('.np-blank-choice strong')) return blankTitles[element.closest('label').dataset.blankSource]
  if (element.matches('.np-blank-choice small')) {
    const source = element.closest('label').dataset.blankSource
    if (source !== 'open') return blankNotes[source]
    if (dialog.querySelector('[data-blank=source]:checked')?.value === 'open')
      return dialog.querySelector('[data-blank=map]').checked ? 'Четыре шаблона, шаг и атака.' : 'Четыре шаблона и атака без карты.'
  }
  if (element.matches('.np-blank-toggle')) return 'Создать карту'
  if (element.matches('.np-blank-field > span:first-child'))
    return blankFields[element.parentElement.querySelector('[data-blank]')?.dataset.blank]
  if (element.matches('[data-blank=grid] > option'))
    return { auto: 'Как в правилах', square: 'Квадраты', hex: 'Гексы' }[element.value]
  if (element.matches('.np-blank-note')) return {
    empty: 'Начните с чистого стола. Объекты и их поля можно добавлять по ходу игры.',
    current: 'Объекты открытого проекта станут шаблонами. Сцена и расстановка останутся в исходном проекте.',
    file: 'На следующем шаге выберите проект или файл NP Script на компьютере.',
  }[dialog.querySelector('[data-blank=source]:checked')?.value]
  if (control === 'cancel') return 'Отмена'
  if (control === 'create')
    return dialog.querySelector('[data-blank=source]:checked')?.value === 'file' ? 'Выбрать файл…' : 'Создать'
}

const scope = '#maker, .np-maker, .np-head, #library, dialog.np-question, dialog.np-blank, #np-note'
const attributes = ['data-np-hint', 'aria-label', 'placeholder']

export function mountMakerProfile({ t, readLanguage, readPreferences }) {
  const root = document.documentElement
  const { apply, label } = sourceMemory()
  let destroyed = false, profile

  function tr(source, vars, shared) {
    if (profile.locale === 'ru') return source
    const local = shared?.[source] ?? commands[source] ?? hints[source] ?? placeholders[source] ?? help[source] ?? shelf[source]
    // Runner can use a different English word for the same key (Redo vs
    // Retry). Let a language pack override a key, not its implicit EN base.
    const providedKey = profile.custom ? own(profile.custom, source) : profile.locale !== 'en'
    if ((!profile.language || profile.language === profile.locale) && (providedKey || !local)) {
      const provided = t?.(source)
      if (typeof provided === 'string' && (provided !== source || (profile.custom && providedKey)))
        return vars ? t(source, vars) : provided
    }
    const pattern = profile.base === 'en' && local || source
    return vars ? pattern.replace(/\{(\w+)\}/g, (original, name) => own(vars, name) ? vars[name] : original) : pattern
  }

  function paint(node, key, maker) {
    // Several selects copy the visible option label into their tooltip on
    // change. Preserve its source even when the change was made in English.
    if (maker && key === 'data-np-hint' && node.matches('select')) {
      const selected = node.selectedOptions[0]
      if (selected?.firstChild && node.dataset.npHint === selected.textContent)
        return apply(node, key, profile.locale === 'ru' ? null : value => option(selected, value, tr, label),
          label(selected.firstChild))
    }
    if (profile.locale === 'ru') return apply(node, key)
    const element = key === 'text' ? node.parentElement : node
    if (maker) return apply(node, key, value => key === 'text'
      ? makerText(element, value, tr, label) : makerAttribute(element, key, value, tr, label))
    if (element.closest('dialog.np-question')) {
      const translate = (value, translateKey) => questionLabel(element, key, value, t, translateKey)
      const original = translate(label(node), source => source)
      return apply(node, key, value => translate(value, tr), original)
    }
    const dialog = element.closest('dialog.np-blank')
    if (dialog) return apply(node, key, value => own(blank, value) ? tr(value, undefined, blank) : value,
      blankSource(element, key, dialog))
    if (element.matches('#library .np-shelf-search input, #library .np-shelf-none')) {
      const text = element.tagName === 'INPUT' ? 'Поиск кампаний' : 'Совпадений нет. Текущий выбор сохранён.'
      return apply(node, key, tr, text)
    }
    const story = key === 'text' && storySource(element)
    if (story && (node.data === story || node.data === tr(story) || label(node) === story))
      return apply(node, key, tr, story)
    apply(node, key, value => shellText(element, value, tr))
  }

  function visit(node, maker) {
    if (node.nodeType === 3) {
      if (node.data) paint(node, 'text', maker)
      return
    }
    if (node.nodeType !== 1 || node.matches(ignore)) return
    for (const key of attributes) if (node.hasAttribute(key)) paint(node, key, maker)
    if (node.matches('input,textarea')) return
    for (let child = node.firstChild; child; child = child.nextSibling) visit(child, maker)
  }

  function update(node, key) {
    const element = node.nodeType === 3 ? node.parentElement : node
    if (!element?.isConnected || !element.closest(scope) || element.closest(ignore)) return
    const maker = !!element.closest('#maker, .np-maker')
    if (key) paint(node, key, maker)
    else visit(node, maker)
  }

  // Some dialogs cache whole controls between tabs. Restore detached controls
  // so opening a cached tab in Russian works with the observer disconnected.
  function restoreTree(node) {
    if (node.nodeType === 3) return apply(node, 'text')
    if (node.nodeType !== 1 || node.matches(ignore)) return
    for (const key of attributes) if (node.hasAttribute(key)) apply(node, key)
    for (const child of node.childNodes) restoreTree(child)
  }

  const observer = new MutationObserver(records => {
    if (destroyed || profile.locale === 'ru') return
    for (const record of records) {
      if (record.type === 'childList') {
        if (record.target.closest?.(ignore)) continue
        if (record.removedNodes.length && record.target.closest?.('dialog.mk-dialog'))
          for (const node of record.removedNodes) if (!node.isConnected) restoreTree(node)
        for (const node of record.addedNodes) update(node)
      } else update(record.target, record.attributeName)
    }
    // Only our synchronous writes to Text.data and the three presentation
    // attributes can be pending here. Don't queue a second translation pass.
    observer.takeRecords()
  })

  function render() {
    for (const node of document.querySelectorAll(scope)) visit(node, node.matches('#maker, .np-maker'))
    observer.takeRecords()
  }

  function refresh(storageChange = false) {
    if (destroyed) return
    const previous = profile?.locale
    profile = settings(readLanguage, readPreferences, profile, storageChange === true)
    const { locale, theme, shape, brightness } = profile
    if (root.lang !== locale) root.lang = locale
    if (root.dataset.npTheme !== theme) root.dataset.npTheme = theme
    if (root.dataset.npShape !== shape) root.dataset.npShape = shape
    if (root.dataset.npBrightness !== String(brightness)) root.dataset.npBrightness = String(brightness)
    const percent = brightness + '%'
    if (root.style.getPropertyValue('--np-brightness') !== percent) root.style.setProperty('--np-brightness', percent)
    if (locale === 'ru') {
      observer.disconnect()
      if (previous && previous !== locale) render()
      return
    }
    render()
    observer.observe(document.body, {
      childList: true, subtree: true, characterData: true, attributeFilter: attributes,
    })
  }

  function changed(event) {
    if (event.key == null || event.key === preferenceKey || event.key === languageKey)
      refresh(event.key == null || event.key === languageKey)
  }
  refresh()
  window.addEventListener('storage', changed)
  return {
    refresh,
    destroy() {
      if (destroyed) return
      destroyed = true
      observer.disconnect()
      window.removeEventListener('storage', changed)
      if (profile.locale === 'ru') return
      profile = { locale: 'ru' }
      render()
    },
  }
}
