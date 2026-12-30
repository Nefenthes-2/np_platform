// An open manager edits one private candidate. Only Project resolves conflicts.
// A successful final review is a single Maker edit (or a new, saved document).
import { check, copy, Draft, get, group, list, move, names, record, set } from './model.js'
import { active, badge, box, button, confirmEdit, dialog, el, heading, hint, input, item, jsonDialog,
  labeled, mini, recordRow, row, section, span, stack } from './ui.js'
import { configure, issuesOf, packRows, putPack, removePack, summaryOf } from './pack-model.js'
import { command, entityFieldDialog, headerDialog, packTag, priorityInput, reportActions } from './pack-forms.js'
import { changesView, entriesView, layersView, mapView } from './pack-review.js'
import { address, reportText } from './pack-report.js'
import { confirmPackExport, externalOwners } from './export-access.js'

const policyName = value => value === 'atomic' ? 'Целиком · atomic' : 'Частично · fluid'
const earlier = 'В старом формате каждый пакет заменяет сущность целиком в порядке подключения. Исходная сборка и её сохранения продолжат работать отдельно.'
const later = 'В новом формате свойства объединяются. Побеждает пакет с большим приоритетом, при равенстве — последний подключённый. Кампания применяется последней.'

export function packSection(ctx) {
  const { source, inspection } = ctx
  const modern = source.pack_format === 2
  const available = !!ctx.api.inspectPacks
  const rows = packRows(source, { layers: list(inspection?.packManifest).map(l => ({ ...l, kind: 'pack' })) })
  return section('Пакеты по порядку', hint(modern ? later : earlier),
    available && (modern ? row(
      command('open', 'Управление пакетами', 'cube', () => openPacks(ctx), 'mk-primary'),
      command('resolve', 'Разрешить конфликт', 'settings', () => openPacks(ctx, { tab: 'entries' }))) :
      stack(hint('Для импорта .nppack и изменения списка сначала проверьте переход. Вы сами выберете новую папку.'),
        row(command('upgrade', 'Подготовить копию', 'copy', () => openPacks(ctx), 'mk-primary')))),
    !available && hint('Для изменения состава нужен NP Maker с поддержкой .nppack.'),
    !rows.length && hint('Пакеты ещё не подключены.'),
    rows.map(({ pack, index, enabled, layer, priority, policy }) => {
      const title = (index + 1) + '. ' + (pack?.name || pack?.id || 'Без ID')
      const detail = [pack?.id, pack?.version,
        modern && (!enabled ? 'Выключен' : layer?.skipped ? 'Пропущен целиком' : 'Приоритет ' + priority),
        modern && policyName(policy), 'Сущностей · ' + names(pack?.entities).length].filter(Boolean).join(' · ')
      return available && modern ? recordRow(title, detail, 'cube', () => openPacks(ctx, { index })) :
        stack(el('strong', '', title), hint(detail))
    }))
}

function issuePanel(answer) {
  const errors = issuesOf(answer)
  if (!errors.length) return null
  const hints = {
    DEPENDENCY: 'Подключите подходящую версию зависимости и проверьте, включена ли она.',
    ORDER: 'Переместите зависимость выше в списке или снизьте её приоритет.',
    CYCLE: 'Уберите циклическое требование в свойствах одного из пакетов.',
    MISSING_REF: 'Проверьте доступность объекта, карты или типа в остальных включённых слоях.',
    DUPLICATE: 'Выберите другой ID или удалите дубликат.',
  }
  return box('mk-alert mk-pack-issues', errors.map(({ code, path, message }) =>
    stack(el('strong', '', path || code), span('', message), get(hints, code) && hint(hints[code]))))
}

function summary(answer) {
  const { report } = answer
  const errors = issuesOf(answer)
  return row(badge('Пересечений · ' + (report?.overlaps ?? 0)),
    report?.warnings > 0 && span('mk-pack-warning', 'Значимых ничьих · ' + report.warnings),
    errors.length ? span('mk-pack-problem', 'Ошибок · ' + errors.length) :
      badge('Изменений · ' + list(answer.changes).length))
}

function upgradeSummary(answer) {
  return stack(hint(later),
    hint('Сохраните копию в новой папке. Оригинал останется доступен. Для новой сборки понадобятся новые сохранения партии.'),
    list(answer.suggestedIds).length > 0 && box('mk-pack-ids', el('strong', '', 'Постоянные ID вылазок'),
      answer.suggestedIds.map(({ name, id }) => hint(name + ' → ' + id))),
    summary(answer))
}

function review(ctx, before, proposal, answer, parent) {
  const rows = packRows(proposal, answer.report)
  const detail = el('details', 'mk-pack-order',
    el('summary', '', 'Порядок подключения и приоритеты · ' + rows.length),
    rows.map(({ id, index, enabled, priority, layer }) =>
      hint((index + 1) + '. ' + id + ' · ' + (!enabled ? 'выключен' :
        layer?.skipped ? 'пропущен · ' + layer.skipped.reason : 'приоритет ' + priority))))
  const body = box('mk-pack-final', summary(answer), detail, changesView(answer, {}, ctx.inspection))
  const confirm = dialog(ctx, 'Проверка изменений', body, () => {
    check(ctx.source === before && parent.open, 'Документ изменился. Снова откройте управление пакетами.')
    ctx.edit('Настроены пакеты', next => {
      for (const key of ['packs', 'pack_settings', 'campaign']) {
        if (Object.hasOwn(proposal, key)) next[key] = copy(proposal[key])
        else delete next[key]
      }
    }, { page: 'campaign', tab: 'packs', layer: null, resource: null })
    parent.close()
  }, { cls: 'mk-pack-review', ok: 'Применить' })
  packTag(confirm, 'review')
  packTag(confirm.querySelector('[type=submit]'), 'apply')
}


function packDetail(manager, info) {
  const { ctx, project, edit, answer, notify, run, focusPack, go } = manager
  if (!info) return stack(heading('Добавьте первый пакет'),
    hint('Подключите .nppack, соберите пакет из своего проекта или начните с пустого заголовка.'),
    hint('Проект можно запускать без дополнительных пакетов.'))
  const { index, id, pack, layer, enabled, original, priority, overridden, policy, count } = info
  if (!record(pack) || typeof id !== 'string' || !id.trim()) {
    return stack(heading('Пакет № ' + (index + 1)), hint('Проверьте запись и ID в исходнике проекта или уберите запись из списка.'),
      command('remove', 'Удалить из проекта', 'trash', () => confirmEdit(ctx, 'Убрать запись из списка?',
        'Исходный файл останется на диске.', 'Убрать', () => edit('Снята запись', next => removePack(next, index)))))
  }
  const swap = offset => edit('Порядок пакетов', next => move(next.packs, index, offset), { index: index + offset })
  const up = command('up', 'Выше', 'up', () => swap(-1))
  const down = command('down', 'Ниже', 'down', () => swap(1))
  up.disabled = index === 0
  down.disabled = index === project.packs.length - 1
  const toggle = command('toggle', enabled ? 'Отключить' : 'Включить', enabled ? 'hide' : 'eye', () =>
    edit('Включение пакета', next => configure(next, id, 'enabled', !enabled)))
  function local() {
    const field = packTag(priorityInput(priority), 'effective')
    const modal = dialog(ctx, 'Приоритет в проекте', stack(heading(pack.name || id),
      hint('Значение в файле · ' + original + '. Настройка изменит только порядок в этом проекте.'),
      labeled('Приоритет в проекте', field), hint('При равном приоритете применится более поздний пакет.')), () => {
      check(!field.validity.badInput, 'Проверьте приоритет.')
      edit('Локальный приоритет', next => configure(next, id, 'priority', field.value))
    }, { ok: 'Принять', focus: field })
    field.select()
    return modal
  }
  const reset = command('reset', 'Сбросить', 'undo', () =>
    edit('Приоритет автора', next => configure(next, id, 'priority', '')), '', 'Удалить местное переопределение')
  reset.disabled = !overridden
  const change = value => edit('Содержимое пакета', next => putPack(next, value, index))
  const settings = command('properties', 'Свойства', 'settings', () =>
    headerDialog(ctx, { project, pack, submit: change }))
  const code = command('json', 'JSON', 'code', () => jsonDialog(ctx, 'Содержимое пакета', pack, change,
    'Формат 2. Сущности находятся в entities, политика задана в conflict_policy. Исправляйте изображения через «Кампания → Изображения».'))
  const patch = command('edit-field', 'Правка поля', 'edit', () => run(async valid => {
    const inspection = await ctx.api.inspect(project)
    if (!valid()) return
    check(!inspection.errors.length && inspection.schema, 'Для выбора поля сначала исправьте ошибки сборки.')
    entityFieldDialog(ctx, pack, inspection, (who, field, value) =>
      edit('Правка поля', next => set(group(next.packs[index], 'entities', who, 'fields'), field, value)))
  }))
  const remove = command('remove', 'Удалить из проекта', 'trash', () =>
    confirmEdit(ctx, 'Убрать пакет «' + id + '»?',
      'Из черновика исчезнет пакет и его местный приоритет. Отдельный файл .nppack останется на диске.',
      'Убрать', () => edit('Снят пакет', next => removePack(next, index))))
  const exportFile = ctx.api.exportPack && command('export', 'Экспорт .nppack', 'export', async () => {
    const active = enabled && !layer?.skipped && answer.buildId
    const owners = externalOwners(pack, active ? project : undefined, answer.report)
    if (owners.size && !(await confirmPackExport(ctx, owners))) return
    if (!manager.valid()) return
    await run(async valid => {
      const result = await ctx.api.exportPack(pack)
      if (valid() && result) notify('Пакет сохранён · ' + result.path)
    })
  })
  const deps = list(pack.requires).map(dep => {
    if (typeof dep?.id !== 'string') return span('mk-pack-problem', 'Укажите ID в свойствах пакета.')
    const text = dep.id + (dep.version ? ' · ' + dep.version : ' · любая версия')
    return project.packs.some(p => p?.id === dep.id)
      ? button(text, 'link', () => focusPack(dep.id)) : span('mk-pack-problem', text + ' · не найден')
  })
  return stack(heading(pack.name || id, badge(pack.version)),
    hint('ID · ' + id), row(toggle, up, down, remove),
    layer?.skipped && box('mk-alert', layer.skipped.reason, ' ', address(layer.skipped.path)),
    section('В этом проекте', row(
      badge('У автора · ' + original), badge('Сейчас · ' + priority), badge(policyName(policy))),
    row(command('local', 'Изменить приоритет', 'numbers', local), reset),
    hint(enabled ? 'При равенстве побеждает последний подключённый. Кампания применяется поверх пакетов.' :
      'Пакет отключён. Его содержимое остаётся в проекте.'),
    count > 0 && command('overlaps', 'Пересечений · ' + count, 'link', () => go('entries', id))),
    section('Файл пакета', hint(summaryOf(pack)), row(settings, patch, code, exportFile),
      deps.length ? stack(el('strong', '', 'Требуются'), row(deps)) : hint('Нет обязательных зависимостей.'),
      layer?.checksum && el('code', 'mk-pack-hash', 'SHA-256 · ' + layer.checksum),
      hint('Отдельный файл содержит авторские данные и может раскрыть секреты ведущего.')),
    !answer.buildId && hint('Для применения исправьте ошибки проверки.'))
}

function composition(manager) {
  const { ctx, project, answer, state, edit, run } = manager
  function add(pack) {
    edit('Подключён пакет', next => putPack(next, pack), { index: list(project.packs).length })
  }
  function create(selection) {
    const available = selection ? answer.available : undefined
    if (selection && !available) return manager.notify('Для отбора данных нужна успешная сборка.', true)
    headerDialog(ctx, { project, available, report: answer.report, async submit(options, modal) {
      const pack = available ? await ctx.api.makePack(project, options) : { format: 2, ...options }
      if (!modal.open || !manager.valid() || !pack) return false
      add(pack)
    } })
  }
  function importFile() {
    return run(async valid => {
      const pack = await ctx.api.importPack()
      if (!pack || !valid()) return
      const index = list(project.packs).findIndex(p => p?.id === pack.id)
      if (index < 0) return add(pack)
      const prior = project.packs[index]
      const replace = confirmEdit(ctx, 'Заменить пакет «' + pack.id + '»?',
        'Текущая версия · ' + prior.version + '. Версия из файла · ' + pack.version +
        '. При одинаковых версиях содержимое может различаться. Положение и местные настройки сохранятся. Проверьте разницу перед применением.',
        'Заменить в списке', () => edit('Новая редакция пакета', next => putPack(next, pack, index), { index }))
      replace.addEventListener('close', manager.collect, { once: true })
    })
  }
  const rows = packRows(project, answer.report)
  state.index = Math.min(Math.max(0, state.index ?? 0), Math.max(0, rows.length - 1))
  const search = packTag(input(state.query ?? '', 'Найти пакет', 'search'), 'query')
  search.setAttribute('aria-label', 'Поиск по пакетам')
  search.onkeydown = event => { if (event.key === 'Enter' && !event.ctrlKey) event.preventDefault() }
  const controls = row(command('new', 'Новый пакет', 'plus', () => create(false)),
    ctx.api.makePack && command('from', 'Из проекта', 'copy', () => create(true)),
    ctx.api.importPack && command('import', 'Импорт .nppack', 'open', importFile),
    command('rules', 'Правки кампании', 'book', () => jsonDialog(ctx,
      'Поправки к правилам кампании', project.campaign.rules ?? {}, value =>
        edit('Правки кампании', next => {
          check(value && typeof value === 'object' && !Array.isArray(value), 'Нужен словарь поправок к правилам.')
          if (names(value).length) next.campaign.rules = value
          else delete next.campaign.rules
        }), 'Кампания применяется после всех пакетов. Для выбора одного свойства перейдите на вкладку «Источники».')))
  const scroll = box('mk-pack-scroll')
  const detail = box('mk-pack-detail')
  const links = rows.map(info => {
    const { index, id, pack, enabled, layer, priority, original, count, policy } = info
    const node = item((index + 1) + '. ' + (pack?.name || id || 'Без ID'),
      span('mk-pack-snippet',
        span('', (id || '—') + ' · ' + (pack?.version || '—')),
        span('', (enabled ? layer?.skipped ? 'Пропущен' : 'Включён' : 'Выключен') +
          ' · ' + original + ' → ' + priority + ' · ' + policy),
        count > 0 && span('mk-pack-warning', 'Пересечений · ' + count)),
      enabled ? layer?.skipped ? 'alert' : 'cube' : 'hide', () => selectRow(index))
    node.dataset.packIndex = index
    node.dataset.packId = id
    scroll.append(node)
    return node
  })
  const none = hint(rows.length ? 'Пакет не найден.' : 'Список пуст.')
  scroll.append(none)
  function selectRow(index) {
    state.index = index
    links.forEach((node, i) => active(node, index === i))
    detail.replaceChildren(packDetail(manager, rows[index]))
    detail.scrollTop = 0
  }
  search.oninput = () => {
    state.query = search.value
    const query = search.value.trim().toLowerCase()
    for (const link of links) link.hidden = !link.textContent.toLowerCase().includes(query)
    const visible = links.findIndex(link => !link.hidden)
    none.hidden = visible >= 0
    // Never leave actions for a filtered-out package next to another ID.
    if (visible < 0 && links.length) detail.replaceChildren(hint('Проверьте название или ID пакета.'))
    else selectRow(links[state.index]?.hidden === false ? state.index : Math.max(visible, 0))
  }
  search.oninput()
  const split = box('mk-pack-split', box('mk-pack-column', search, scroll), detail)
  queueMicrotask(() => {
    const selected = links[state.index]
    if (selected?.isConnected && !selected.hidden) selected.scrollIntoView({ block: 'nearest' })
  })
  return box('mk-pack-composition', controls, split)
}


export function openPacks(ctx, options = {}) {
  const before = ctx.source
  if (!ctx.api.inspectPacks) return ctx.message('Проверка пакетов недоступна в этой версии приложения.', true)
  const upgrade = before.pack_format === undefined
  const root = box('mk-pack-root')
  const top = box('mk-pack-top')
  const status = box('mk-pack-notice')
  const region = box('mk-pack-region')
  const footer = box('mk-pack-bottom')
  status.setAttribute('role', 'status')
  root.append(top, status, region)
  const state = { tab: upgrade ? 'upgrade' : options.tab ?? 'list', index: options.index ?? 0,
    entries: options.path ? { filter: 'all', query: address(options.path) } : {},
    changes: {}, maps: { target: options.board } }
  let draft = new Draft(before), answer = null, version = 0, pending = false, running = false
  let suggested = [], canEditCopy = false
  function notify(message, error = false) {
    status.replaceChildren(box(error ? 'mk-alert' : 'mk-hint', message))
  }
  function valid(value) {
    return modal.open && before === ctx.source && value === draft.value
  }
  function lock(value) {
    running = value
    form.inert = value
  }
  const modal = dialog(ctx, upgrade ? 'Новый формат пакетов · проверка копии' : 'Управление пакетами', root, async () => {
    check(!pending && !running && answer && !issuesOf(answer).length && valid(draft.value),
      'Дождитесь успешной проверки текущей версии.')
    if (upgrade) {
      if (state.tab !== 'upgrade') { go('upgrade'); return false }
      lock(true)
      try { return await ctx.savePackCopy(before, draft.value) }
      finally { lock(false) }
    }
    check(draft.dirty, 'В списке пока нет изменений.')
    review(ctx, before, draft.value, answer, modal)
    return false
  }, { cls: 'mk-pack-dialog', extra: footer, ok: upgrade ? 'Сохранить копию…' : 'Проверить и применить' })
  const form = modal.querySelector('form')
  const accept = packTag(form.querySelector('button[type=submit]'), 'continue')
  packTag(modal, 'manager')
  modal.addEventListener('cancel', event => { if (running) event.preventDefault() })
  function go(tab, packId) {
    state.tab = tab
    if (packId != null) state.entries = { filter: 'source', source: packId }
    draw()
  }
  function focusPack(id) {
    state.index = list(draft.value.packs).findIndex(p => p?.id === id)
    state.query = ''
    go('list')
  }
  function collect() {
    if (modal.open && before === ctx.source) ctx.draft.registry.collect(draft, ctx.draft)
  }
  function edit(label, fn, patch = {}) {
    check(!pending && valid(draft.value), 'Проект изменился. Откройте настройки заново.')
    if (!draft.edit(label, next => {
      fn(next)
      ctx.draft.registry.validate(next)
    })) return
    collect()
    if (patch.index != null) state.query = ''
    Object.assign(state, patch)
    refresh()
  }
  function travel(redo) {
    if (draft.travel(redo)) refresh()
  }
  async function run(operation) {
    if (running || pending) return
    const saved = draft.value
    lock(true)
    try { await operation(() => valid(saved)) }
    catch (e) { if (valid(saved)) notify(e.message, true) }
    finally { lock(false) }
  }
  function draw() {
    if (!modal.open || pending || !answer) return
    top.replaceChildren()
    const issues = issuesOf(answer)
    const upgradeOnly = upgrade && !canEditCopy
    const hasCandidate = draft.value.pack_format === 2
    accept.disabled = !!issues.length || !hasCandidate || (!upgrade && !draft.dirty)
    accept.querySelector('span').textContent = upgrade
      ? state.tab === 'upgrade' ? 'Сохранить копию…' : 'Сверить копию'
      : 'Проверить и применить'
    const undo = packTag(mini('Отменить в списке', 'undo', () => travel(false)), 'undo')
    const redo = packTag(mini('Повторить в списке', 'redo', () => travel(true)), 'redo')
    undo.disabled = !draft.past.length
    redo.disabled = !draft.future.length
    const tabs = []
    if (upgrade) tabs.push(['upgrade', 'Копия'])
    if (!upgradeOnly) tabs.push(['list', 'Состав'], ['entries', 'Источники · ' + list(answer.report?.entries).length],
      ['maps', 'Карты'], ['changes', 'Изменения · ' + list(answer.changes).length])
    tabs.push(['layers', 'Порядок применения'])
    for (const [tab, title] of tabs) top.append(active(command('tab-' + tab, title, '', () => go(tab)), state.tab === tab))
    if (!upgradeOnly) top.append(undo, redo)
    status.replaceChildren()
    if (issues.length) status.append(issuePanel(answer))
    else if (state.tab !== 'upgrade') status.append(row(summary(answer),
      answer.report?.warnings > 0 && !upgradeOnly && state.tab !== 'entries' &&
      command('solve', 'Разрешить конфликт', 'alert', () => {
        state.entries = { filter: 'warning' }
        go('entries')
      })))
    const project = draft.value
    const manager = { ctx, project, answer, state, edit, notify, run, focusPack, go, collect,
      valid: () => valid(project) }
    let body
    if (state.tab === 'list') body = composition(manager)
    else if (state.tab === 'entries') body = entriesView({ ...manager, state: state.entries })
    else if (state.tab === 'changes') body = changesView(answer, state.changes, ctx.inspection)
    else if (state.tab === 'maps') body = mapView({ ...manager, state: state.maps })
    else if (state.tab === 'layers') body = layersView(answer)
    else body = box('mk-pack-final', upgradeSummary({ ...answer, suggestedIds: suggested }),
      issues.length > 0 && hasCandidate && command('repair', 'Исправить в отдельной копии', 'edit', () => {
        canEditCopy = true
        go('list')
      }), changesView(answer, state.changes, ctx.inspection))
    region.replaceChildren(body)
    footer.replaceChildren(reportActions(ctx, answer, () => reportText(answer)))
    modal.dataset.ready = 'true'
  }
  async function refresh(initial = false) {
    const request = ++version
    const value = draft.value
    pending = true
    modal.dataset.ready = 'false'
    accept.disabled = true
    region.inert = top.inert = footer.inert = true
    notify('Проверка пакетов и сравнение сборок…')
    try {
      const converting = initial && upgrade
      const result = await ctx.api.inspectPacks(value, converting ? { upgrade: true } :
        draft.dirty || upgrade ? { base: before } : {})
      if (!modal.open || request !== version) return
      check(result?.report && valid(value), 'Пока шла проверка, проект изменился. Откройте список заново.')
      // Values returned through the desktop bridge may be frozen. Keep the
      // proposal in the private draft only and the writable file status here.
      const { upgraded, ...inspection } = result
      if (converting && upgraded) {
        ctx.draft.registry.validate(upgraded)
        draft = new Draft(upgraded)
        suggested = list(result.suggestedIds)
      }
      answer = inspection
      pending = false
      region.inert = top.inert = footer.inert = false
      draw()
    } catch (error) {
      if (!modal.open || request !== version) return
      notify(error.message || 'Ошибка проверки пакетов.', true)
      status.append(command('retry', 'Проверить ещё раз', 'redo', () => refresh(initial)))
    }
  }
  refresh(true)
  return modal
}
