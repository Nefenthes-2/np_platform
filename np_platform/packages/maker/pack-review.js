import { check, entries, get, list, names, own, sceneBoards } from './model.js'
import { active, badge, box, button, confirmEdit, el, heading, hint, input, item, labeled, mini,
  pair, row, section, select, spacer, span, stack } from './ui.js'
import { campaignAddress, chooseBoard, currentPatch, issuesOf, writePatch } from './pack-model.js'
import { command, overrideDialog, packTag } from './pack-forms.js'
import { address, cleanText, entryValue, layerLabel, shownValue } from './pack-report.js'

const rowLimit = 60
const view = (path, value) => el('pre', 'mk-pack-value', shownValue(path, value))

// Keep long rule sets and large maps out of the DOM until one row is opened.
function browser(rows, draw, describe, state, filter) {
  const panel = box('mk-pack-detail')
  const query = packTag(input(state.query || '', 'Адрес или ID', 'search'), 'find')
  query.setAttribute('aria-label', 'Поиск по свойствам')
  query.onkeydown = event => { if (event.key === 'Enter' && !event.ctrlKey) event.preventDefault() }
  const listNode = box('mk-pack-scroll')
  const status = span('mk-muted')
  const back = mini('Предыдущая страница', 'up', () => { state.start -= rowLimit; update() })
  const more = mini('Следующая страница', 'down', () => { state.start += rowLimit; update() })
  const pages = row(back, status, more)
  let current = null
  function selectEntry(entry, node) {
    if (current) active(current, false)
    current = active(node, true)
    state.address = JSON.stringify(entry.path)
    panel.replaceChildren(draw(entry))
    panel.scrollTop = 0
  }
  function update() {
    state.query = query.value
    const text = query.value.toLowerCase().trim()
    const matches = rows.filter(entry => (!filter || filter.test(entry)) && (!text ||
      [address(entry.path), describe(entry), ...list(entry.sources).map(source => source.id)]
        .join(' ').toLowerCase().includes(text)))
    if (!state.start || state.start >= matches.length || state.start < 0) state.start = 0
    const page = matches.slice(state.start, state.start + rowLimit)
    pages.hidden = matches.length <= rowLimit
    back.disabled = state.start === 0
    more.disabled = state.start + rowLimit >= matches.length
    status.textContent = (state.start + 1) + '–' + (state.start + page.length) + ' из ' + matches.length
    listNode.replaceChildren()
    const picked = page.find(entry => state.address === JSON.stringify(entry.path)) ?? page[0]
    for (const entry of page) {
      const node = item(address(entry.path), describe(entry), entry.warning ? 'alert' : 'right', () => selectEntry(entry, node))
      node.dataset.packPath = JSON.stringify(entry.path)
      if (entry.warning) node.classList.add('mk-pack-warning')
      listNode.append(node)
      if (entry === picked) selectEntry(entry, node)
    }
    if (!page.length) panel.replaceChildren(hint('Ничего не найдено. Измените фильтр или запрос.'))
    listNode.scrollTop = 0
    if (page.length && current.offsetTop > listNode.clientHeight) listNode.scrollTop = current.offsetTop - 8
  }
  function reset() { state.start = 0; update() }
  query.oninput = reset
  if (filter) filter.node.onchange = () => { filter.select(); reset() }
  update()
  return box('mk-pack-split', box('mk-pack-column', query, filter?.node, listNode, pages), panel)
}

export function changesView(answer, state = {}, inspection) {
  if (answer.comparisonError) return box('mk-alert', 'Предыдущий проект не собирается. Сравнение недоступно. ',
    answer.comparisonError.path, ' · ', answer.comparisonError.message)
  const changes = list(answer.changes)
  if (!changes.length) return hint(issuesOf(answer).length ? 'Для сравнения исправьте ошибки сборки.' :
    'Значения в игре совпадают. Смена состава, порядка или настроек может изменить ID сборки.')
  function detail(change) {
    const { path, before, after } = change
    // A legacy full replacement can omit an explicit value while the game
    // still uses the default declared by the type. Show that distinction.
    const original = before === undefined && path.length === 4 && path[0] === 'entities' && path[2] === 'fields'
      ? get(get(inspection?.entities, path[1])?.fields, path[3]) : undefined
    return stack(heading(address(path)),
      section('До', view(path, before), original !== undefined && hint('В исходной игре · ' + shownValue(path, original))),
      section('После', view(path, after)))
  }
  return browser(changes, detail,
  change => !own(change, 'before') ? 'Добавлено' : !own(change, 'after') ? 'Убрано' : 'Изменено', state)
}

export function entriesView({ ctx, project, answer, edit, state, focusPack }) {
  const report = answer.report
  const rows = list(report?.entries)
  if (!rows.length) return hint('Пересечений пока нет. После подключения пакетов здесь появятся источники свойств.')
  const layers = new Map(list(report.layers).map(l => [l.id, l]))
  const options = [['overlaps', 'Пересечения · ' + report.overlaps], ['warning', 'Ничьи · ' + report.warnings],
    ['all', 'Все свойства пакетов · ' + rows.length]]
  const fromSource = entry => entry.overlap && entry.sources.some(item => item.id === state.source)
  if (state.source && rows.some(fromSource)) options.unshift(['source', 'Пересечения · ' + state.source])
  else if (state.filter === 'source') state.filter = null
  if (!state.filter || state.filter === 'warning' && !report.warnings || state.filter === 'overlaps' && !report.overlaps)
    state.filter = report.overlaps ? 'overlaps' : 'all'
  const node = packTag(select(options, state.filter), 'filter')
  const filter = {
    node, select() { state.filter = node.value },
    test(entry) {
      if (state.filter === 'source') return fromSource(entry)
      return state.filter === 'all' || (state.filter === 'warning' ? entry.warning : entry.overlap)
    },
  }
  function details(entry) {
    const path = entry.path
    const canPatch = !!campaignAddress(path)
    const update = value => {
      if (state.filter === 'warning') state.filter = 'overlaps'
      edit('Поправка кампании', next => writePatch(next, path, value))
    }
    const winner = entryValue(entry)
    const content = stack(heading(address(path)),
      hint((entry.winner ? 'Итог · ' + cleanText(entry.winner) + '. ' : '') + cleanText(entry.reason)),
      entry.warning && box('mk-pack-warning', 'Приоритеты совпали. Измените порядок, приоритет или значение в кампании.'))
    // Keep the winning proposal and its controls above the fold at 1024 × 680.
    const choice = row()
    if (canPatch && winner !== undefined) choice.append(command('override', 'Задать в кампании', 'edit',
      () => overrideDialog(ctx, entry, winner, update)))
    if (canPatch && currentPatch(project, path) !== undefined) choice.append(
      command('unpatch', 'Снять поправку', 'undo', () =>
        confirmEdit(ctx, 'Снять поправку кампании?', 'Снова будет действовать значение из правил или пакета. Проверьте разницу перед применением.',
          'Снять', () => update(undefined))))
    if (choice.childElementCount) content.append(choice)
    if (!canPatch) content.append(hint('Измените приоритет или порядок пакетов. Единый объект заменяется целиком.'))
    let first
    for (const source of entry.sources) {
      const current = source.id === entry.winner && !source.skipped
      const layer = layers.get(source.id)
      const block = box('mk-pack-source' + (current ? ' mk-pack-winner' : ''), row(
        el('strong', '', cleanText(layerLabel(layer) ?? source.id)),
        layer?.kind === 'pack' && badge('Приоритет ' + layer.effective), spacer(),
        current ? badge('Победитель') : source.skipped && badge('Пропущен')),
      view(path, source.value))
      const actions = row()
      if (layer?.kind === 'pack') actions.append(command('locate', 'К настройкам', 'settings', () => focusPack(layer.id)))
      if (canPatch && !source.skipped && layer?.kind !== 'campaign')
        actions.append(command('prefer', 'Взять в кампанию', 'copy', () => update(source.value)))
      if (actions.childElementCount) block.append(actions)
      if (current && first) content.insertBefore(block, first)
      else content.append(block)
      first ??= block
    }
    return content
  }
  return browser(rows, details, entry => (entry.winner ?? '—') + ' · ' + entry.reason, state, filter)
}


export function mapView({ ctx, project, answer, edit, state }) {
  const { scene, map_bindings: bindings } = project.campaign
  const boards = sceneBoards(scene).map(([id, board]) => [id ?? scene.id, board])
  const catalog = answer.maps ?? {}
  const ids = names(catalog)
  const known = new Set(boards.map(([id]) => id))
  for (const id of names(bindings)) if (!known.has(id)) boards.push([id, null])
  if (!ids.length && !names(bindings).length)
    return hint('Каталог пуст. Подключите пакет с картами или создайте его из доски проекта.')
  const target = packTag(select(boards.map(([id, board]) =>
    [id, !board ? 'Нет доски · ' + id : (board.label || id) + (id === scene.id ? ' · старт' : '')]),
  state.target, false), 'board')
  const available = packTag(select(entries(catalog).map(([id, board]) => [id, board.label + ' · ' + id]), state.map, false), 'map')
  const details = box('mk-stack')
  function refresh() {
    const id = state.target = target.value
    const mapId = state.map = available.value
    const binding = get(bindings, id)
    const board = get(catalog, mapId)
    const canUse = board && known.has(id)
    function update(operation) {
      check(id && (!mapId || own(catalog, mapId)), 'Обновите список карт.')
      edit('Карта · ' + id, next => chooseBoard(next, id, mapId, catalog, operation))
    }
    const actions = row(
      canUse && binding !== mapId && command('bind', 'Привязать', 'link', () => update('bind'), 'mk-primary'),
      binding && command('unbind', 'Снять привязку', 'undo', () => update('unbind')),
      canUse && command('copy-board', 'Скопировать в сцену', 'copy', () =>
        confirmEdit(ctx, 'Заменить карту доски «' + id + '»?',
          'В сцене появится редактируемая копия «' + board.label + '». Её зоны заменят прежние, если заданы. Привязка будет снята.',
          'Скопировать', () => update('copy'))))
    details.replaceChildren(stack(
      hint(binding ? 'Привязана карта · ' + binding : 'Используется карта сцены.'),
      board && hint('Фигур · ' + list(board.map?.pieces).length + '   Зон · ' + list(board.zones).length +
        '   Подложка · ' + (board.map?.background || 'нет')), actions))
  }
  target.onchange = () => {
    const id = get(bindings, target.value)
    if (own(catalog, id)) available.value = id
    refresh()
  }
  available.onchange = refresh
  if (!state.map) target.onchange()
  else refresh()
  return box('mk-pack-detail', stack(heading('Карты из каталога'),
    hint('Подключение пакета не переключает стартовую доску. Выберите, где использовать карту.'),
    pair(labeled('Доска сцены', target), labeled('Карта каталога', available)), details,
    section('Связь или копия',
      hint('Привязка подставляет карту при сборке. Она обновится вместе с пакетом. Снятие привязки вернёт исходную доску.'),
      hint('Для правки кистями скопируйте карту в сцену. Если у карты нет зон, останутся зоны доски. Данные сущностей общие для всего мира.')),
    names(bindings).length > 0 && section('Действующие привязки', entries(bindings).map(([key, id]) =>
      button(key + ' → ' + id, 'link', () => { target.value = key; target.onchange() })))))
}

export function layersView(answer) {
  const layers = list(answer.report?.layers)
  return box('mk-pack-detail', stack(heading('Порядок применения'),
    hint('Правила дают исходные значения. Пакеты применяются по возрастанию приоритета. При равенстве побеждает последний подключённый. Поправки кампании применяются после пакетов.'),
    layers.map(layer => section(layerLabel(layer),
      row(badge(layer.version), span('', layer.name),
        layer.kind === 'pack' && badge('№ ' + (layer.order + 1) + ' · ' + layer.priority + ' → ' + layer.effective),
        layer.conflict_policy && badge(layer.conflict_policy), layer.enabled === false && badge('Выключен')),
      layer.skipped && hint(layer.skipped.reason + ' · ' + address(layer.skipped.path)),
      el('code', 'mk-pack-hash', layer.checksum))),
    !layers.length && hint('Для расчёта порядка устраните ошибки заголовков.'),
    answer.buildId && section('ID сборки', el('code', 'mk-pack-hash', answer.buildId))))
}
