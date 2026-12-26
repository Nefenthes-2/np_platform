import {
  Draft, catalogue, check, copy, entries, list, names, newProject, own, record,
} from './model.js'
import { mapErrors, positions } from './board.js'
import { mapDialog, mapPage, partyStrip, tools } from './map.js'
import { rulesPage } from './rules.js'
import { actionDialog, advancedType, fieldDialog } from './rule-forms.js'
import { entitiesPage, entityDialog } from './entities.js'
import { campaignPage, packJSON, projectDialog, sceneDialog } from './campaign.js'
import { modeErrors } from './modes.js'
import { modeDialog } from './mode-forms.js'
import { zoneDialog } from './zones.js'
import {
  active, box, button, confirmEdit, dialog, el, empty, hint, icon, input, jsonDialog,
  labeled, mini, pair, row, spacer, span, stack,
} from './ui.js'

const pages = [
  ['rules', 'Правила', 'book', rulesPage],
  ['entities', 'Сущности', 'people', entitiesPage],
  ['map', 'Карта', 'map', mapPage],
  ['campaign', 'Кампания', 'flag', campaignPage],
]

function initialState(source) {
  const scene = source.campaign?.scene
  const id = list(scene?.participants)[0] ?? list(scene?.map?.pieces)[0] ?? catalogue(source).keys().next().value
  const type = catalogue(source).get(id)?.entity?.type
  return { page: scene?.map ? 'map' : 'rules', tab: 'overview', type, id, layer: null, field: null,
    tool: 'select', price: 2, zoom: null, cursor: null, log: 'history' }
}

function tagged(control, name) {
  control.dataset.maker = name
  return control
}

function toolbar(ctx) {
  const { draft, state } = ctx
  const undo = tagged(mini('Отменить · Ctrl + Z', 'undo', () => ctx.travel(false)), 'undo')
  const redo = tagged(mini('Повторить · Ctrl + Y', 'redo', () => ctx.travel(true)), 'redo')
  undo.disabled = !draft.past.length
  redo.disabled = !draft.future.length
  const file = tagged(button('Проект', 'open', () => ctx.fileMenu(), '', 'Создать, открыть или сохранить копию'), 'file')
  file.append(icon('down', 14))
  const tabs = pages.map(([page, label, glyph], i) => tagged(active(button(label, glyph, () =>
    ctx.go({ page }), 'mk-tab', label + ' · Alt + ' + (i + 1)), page === state.page), page))
  const errors = ctx.errors.length
  const inspect = tagged(button(ctx.checking ? 'Проверка…' : errors ? 'Ошибки · ' + errors : 'Проверить',
    errors ? 'alert' : 'check', ctx.validate, errors ? 'mk-danger' : 'mk-check', 'Проверить проект · F7'), 'inspect')
  const save = tagged(button('Сохранить', 'save', () => ctx.save(false), 'mk-save', 'Сохранить черновик · Ctrl + S'), 'save')
  const exportProject = tagged(button('Экспорт', 'export', ctx.exportProject, '', 'Экспорт проекта · Ctrl + E'), 'export')
  const preview = tagged(button('Проба', 'play', ctx.preview, 'mk-primary', 'Пробная партия · F5'), 'preview')
  const nav = el('nav', 'mk-toolbar', file, save, undo, redo, span('mk-divider'), tabs, spacer(),
    inspect, exportProject, preview, mini('Справка · F1', 'help', ctx.help))
  nav.setAttribute('aria-label', 'Инструменты NP Maker')
  return nav
}

function logPanel(ctx) {
  const showErrors = ctx.state.log === 'errors'
  const list = box('mk-log-entries')
  list.dataset.scroll = 'log'
  if (showErrors) {
    for (const e of ctx.errors) {
      const b = button('', '', () => ctx.jump(e), 'mk-error')
      b.append(el('strong', '', e.path || e.code), span('', e.message),
        e.trace?.length ? span('', e.trace.join(' → ')) : '')
      list.append(b)
    }
    if (!ctx.errors.length) list.append(hint(ctx.checking ? 'Идёт проверка…' : 'Ошибок нет.'))
  } else {
    for (const note of ctx.history) list.append(box('mk-log-line', span('mk-muted', note.time), span('', note.text)))
  }
  return box('mk-log', row(active(button('Журнал', '', () => ctx.go({ log: 'history' }), 'mk-subtle'), !showErrors),
    active(button('Проверка · ' + ctx.errors.length, ctx.errors.length ? 'alert' : 'check',
      () => ctx.go({ log: 'errors' }), 'mk-subtle'), showErrors)), list)
}

function validateShape(source) {
  check(record(source) && source.format === 1 && record(source.rules) && record(source.campaign),
    'Нужен исходный проект NP Project формата 1 с разделами rules и campaign.')
  check(source.packs === undefined || Array.isArray(source.packs), 'packs должен быть списком.')
}

function validateRules(rules) {
  check(record(rules) && record(rules.types), 'Нужен объект NP Script с разделом types.')
  check(names(rules).every(key => ['name', 'version', 'priorities', 'structs', 'enums', 'functions', 'types', 'entities'].includes(key)),
    'Проверьте разделы NP Script. Вставьте только правила.')
}

// Diagnostic paths can refer to an overridden layer, a dotted action, or a
// dotted entity ID. Resolve longest names before interpreting the next segment.
function matchKey(path, keys) {
  return keys.sort((a, b) => b.length - a.length).find(key => path === key || path.startsWith(key + '.'))
}

function jump(ctx, error) {
  const path = String(error.path || '').replace(/^\$\.?/, '')
  const { source } = ctx
  const all = catalogue(source)
  const modePath = /^(?:campaign\.)?scene\.(modes?|zones)\b(.*)$/.exec(path)
  if (modePath) {
    ctx.go({ page: 'campaign', tab: 'modes' })
    if (error.code === 'KEY') return ctx.sourceJSON()
    if (modePath[1] === 'mode') return sceneDialog(ctx)
    const scene = source.campaign.scene
    const id = error.modeId ?? (modePath[1] === 'modes' ?
      matchKey(modePath[2].slice(1), names(scene?.modes)) : undefined)
    if (id != null && own(scene?.modes, id)) return modeDialog(ctx, id, error)
    const index = error.zoneIndex ?? Number(/zones\[(\d+)\]/.exec(path)?.[1])
    if (record(list(scene?.zones)[index])) return zoneDialog(ctx, index, error)
    return ctx.sourceJSON()
  }
  const map = /scene\.map(?:\.pieces\[(\d+)\])?/.exec(path)
  if (map) {
    const id = error.id || source.campaign.scene?.map?.pieces?.[map[1]]
    const pos = positions(source, ctx.inspection).pieces.get(id)
    ctx.go({ page: 'map', id: id || ctx.state.id, cursor: pos || null, tool: id ? 'place' : 'select' })
    if (pos && Number.isSafeInteger(pos.x) && Number.isSafeInteger(pos.y)) ctx.board?.focusCell(pos.x, pos.y)
    if (!id) mapDialog(ctx)
    return
  }
  const entityMatch = /^(?:(campaign|rules|packs\[\d+\])\.)?(?:ui\.)?entities\.(.+)/.exec(path)
  if (entityMatch) {
    const id = matchKey(entityMatch[2], [...all.keys()])
    if (id) {
      ctx.go({ page: 'entities', id, layer: entityMatch[1] || null })
      const key = entityMatch[2].slice(id.length + 1).replace(/^(fields|relations)\./, '').split(/[.[]/)[0]
      const element = [...ctx.root.querySelectorAll('[data-field]')].find(node => node.dataset.field === key)
      element?.querySelector('button')?.focus()
      return
    }
    ctx.sourceJSON()
    return
  }
  const parts = /^(?:rules\.)?types\.([^.]+)(?:\.([^.]+)\.(.+))?/.exec(path)
  if (parts && own(source.rules.types, parts[1])) {
    const [, type, section, rest] = parts
    const name = matchKey(rest || '', names(source.rules.types[type]?.[section]))
    ctx.go({ page: 'rules', type, field: name })
    if (name && ['fields', 'relations'].includes(section))
      return fieldDialog(ctx, type, name, section === 'relations' ? 'relation' : 'value', error)
    if (name && ['actions', 'grants', 'triggers'].includes(section)) return actionDialog(ctx, type, section, name)
    return advancedType(ctx, type)
  }
  if (path.includes('ui.actions.')) {
    const part = path.split('ui.actions.')[1]
    for (const [type, spec] of entries(source.rules.types)) {
      for (const key of ['actions', 'grants']) {
        const name = matchKey(part, names(spec?.[key]))
        if (name) { ctx.go({ page: 'rules', type }); return actionDialog(ctx, type, key, name) }
      }
    }
  }
  const pack = /^packs\[(\d+)\]/.exec(path)
  if (pack) { ctx.go({ page: 'campaign', tab: 'packs' }); return packJSON(ctx, Number(pack[1])) }
  if (/scene\.(participants|hidden)/.test(path))
    return ctx.go({ page: 'campaign', tab: path.includes('hidden') ? 'privacy' : 'cast' })
  if (/scene/.test(path)) return sceneDialog(ctx)
  if (/^rules|^functions/.test(path)) return ctx.rulesJSON()
  if (/^(name|version|id|description|cover)$/.test(path)) return projectDialog(ctx)
  return ctx.sourceJSON()
}

export function mountMaker(root, api) {
  root.classList.add('np-maker')
  const panel = box('mk-panel')
  const toast = box('mk-toast')
  toast.setAttribute('role', 'status')
  toast.hidden = true
  root.replaceChildren(panel, toast)
  let destroyed = false, token = 0, pending, toastTimer, busy = false, needsPath = false
  let renderedPage, renderedKey
  const draft = new Draft(newProject())
  const ctx = {
    root, api, draft, get source() { return this.draft.value }, state: initialState(draft.value),
    inspection: null, errors: [], history: [], dispose: [], checking: false,
    go, edit, render, travel, message, save, validate,
    jump: error => jump(ctx, error),
    newEntity: type => entityDialog(ctx, type || ctx.state.type),
    fileMenu, rulesJSON, sourceJSON, help,
    preview: () => launch(false), exportProject: () => launch(true),
  }

  function history(text) {
    ctx.history.unshift({ text, time: new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' }) })
    if (ctx.history.length > 50) ctx.history.pop()
  }
  function message(text, danger = false) {
    if (destroyed) return
    clearTimeout(toastTimer)
    toast.hidden = false
    toast.classList.toggle('mk-bad', danger)
    toast.replaceChildren(icon(danger ? 'alert' : 'check'), span('', text),
      mini('Закрыть сообщение', 'close', () => { toast.hidden = true }))
    toastTimer = setTimeout(() => { toast.hidden = true }, danger ? 7000 : 3500)
  }
  function render() {
    if (destroyed) return
    const { state, source } = ctx
    const all = catalogue(source)
    if (!all.has(state.id)) state.id = all.keys().next().value
    if (!own(source.rules.types, state.type)) state.type = names(source.rules.types)[0]
    const key = state.page === 'entities' ? state.id : state.page === 'rules' ? state.type : state.tab
    const scroll = new Map()
    const old = document.activeElement
    let focus
    for (const node of panel.querySelectorAll('[data-scroll]')) {
      const region = node.dataset.scroll
      if (region === 'party' || renderedPage === state.page && (renderedKey === key || ['left', 'board'].includes(region)))
        scroll.set(region, [node.scrollLeft, node.scrollTop])
    }
    if (panel.contains(old)) {
      if (old.dataset.cell) focus = { cell: old.dataset.cell }
      else if (old.dataset.maker) focus = { maker: old.dataset.maker }
      else focus = { title: old.title, name: old.getAttribute('aria-label') }
    }
    renderedPage = state.page; renderedKey = key
    for (const dispose of ctx.dispose.splice(0)) dispose()
    ctx.board = null
    let page, party
    try {
      page = pages.find(([p]) => p === state.page)[3](ctx)
      party = partyStrip(ctx)
    } catch (e) {
      page = { left: box(''), main: empty('alert', 'Исправьте структуру черновика', e.message,
        button('Открыть исходник', 'code', sourceJSON)), side: hint('Можно отменить изменение или сохранить черновик.') }
      party = box('mk-party')
    }
    const left = el('aside', 'mk-left', page.left)
    const main = el('section', 'mk-main', page.main)
    const side = box('mk-inspector', page.side)
    left.dataset.scroll = 'left'
    main.dataset.scroll = 'main'
    side.dataset.scroll = 'inspector'
    const right = el('aside', 'mk-right', side, logPanel(ctx))
    panel.className = 'mk-panel mk-' + state.page
    panel.replaceChildren(toolbar(ctx), left, main, right, party)
    ctx.board?.fit()
    for (const node of panel.querySelectorAll('[data-scroll]')) {
      const previous = scroll.get(node.dataset.scroll)
      if (previous) node.scrollTo(...previous)
    }
    if (focus?.cell && ctx.board) ctx.board.focusCell(...focus.cell.split(',').map(Number))
    else if (focus) {
      const node = [...panel.querySelectorAll('button,input,textarea,select')].find(n =>
        focus.maker ? n.dataset.maker === focus.maker : focus.title ? n.title === focus.title :
          focus.name && n.getAttribute('aria-label') === focus.name)
      node?.focus({ preventScroll: true })
    }
  }
  function go(patch) {
    Object.assign(ctx.state, patch)
    render()
  }
  function inspect() {
    const current = ++token
    const snapshot = ctx.source
    ctx.checking = true
    ctx.inspection = null
    ctx.errors = []
    render()
    pending = (async () => {
      let result
      try {
        result = await api.inspect(copy(snapshot))
        check(record(result) && Array.isArray(result.errors), 'Не получен результат проверки.')
      } catch (error) {
        result = { schema: null, entities: {}, errors: [{ code: 'INSPECT', message: error.message, path: '$' }] }
      }
      if (destroyed || current !== token) return false
      ctx.inspection = result
      ctx.checking = false
      const extra = [...mapErrors(snapshot, result), ...modeErrors(snapshot, result)]
      ctx.errors = [...extra]
      for (const error of result.errors) {
        const local = extra.find(item => item.path === error.path ||
          item.code === 'MODE' && String(error.path).startsWith(item.path + '.'))
        if (!local || error.code === 'KEY') ctx.errors.push(error)
        else if (local.code === 'MODE') local.path = error.path
      }
      if (ctx.errors.length) ctx.state.log = 'errors'
      render()
      return !ctx.errors.length
    })()
    return pending
  }
  function changed(label, patch) {
    history(label)
    Object.assign(ctx.state, patch)
    api.changed?.()
    return inspect()
  }
  function edit(label, mutate, patch = {}) {
    if (ctx.draft.edit(label, mutate)) changed(label, patch)
    else go(patch)
  }
  function travel(redo) {
    const label = ctx.draft.travel(redo)
    if (label) changed((redo ? 'Повторено · ' : 'Отменено · ') + label, { layer: null, zoneIndex: null, zoneErase: false })
  }
  function load(source, fresh = false) {
    validateShape(source)
    for (const modal of root.querySelectorAll('dialog[open]')) modal.close()
    toast.hidden = true
    ctx.draft = new Draft(source, !fresh)
    needsPath = fresh
    ctx.state = initialState(source)
    ctx.history.length = 0
    renderedPage = undefined
    return changed((fresh ? 'Создан проект · ' : 'Открыт проект · ') + source.name)
  }
  function markSaved() {
    ctx.draft.saved = ctx.source
    needsPath = false
    api.changed?.()
  }
  async function exclusive(action) {
    if (busy) return
    busy = true
    try { await action() }
    catch (e) { message(e.message || String(e), true) }
    finally { busy = false }
  }
  function save(asCopy = false) {
    return exclusive(async () => {
      const draft = ctx.draft, value = ctx.source
      const result = await api.saveDraft(copy(value), asCopy || needsPath)
      if (!result || draft !== ctx.draft || destroyed) return
      draft.saved = value
      needsPath = false
      api.changed?.()
      history('Сохранено · ' + result.path)
      message('Черновик сохранён · ' + result.path)
      render()
    })
  }
  async function validate() {
    ctx.state.log = 'errors'
    const draft = ctx.source
    const ok = await inspect()
    if (draft === ctx.source && !ctx.checking) message(ok ? 'Проверка пройдена' : 'Нажмите на ошибку в журнале справа.', !ok)
  }
  function launch(exporting) {
    return exclusive(async () => {
      const value = ctx.source
      const valid = await (ctx.checking ? pending : inspect())
      if (destroyed || value !== ctx.source) return
      if (!valid) { message('Исправьте ошибки в журнале. Черновик можно сохранить.', true); return }
      const result = await (exporting ? api.exportProject(copy(value)) : api.preview(copy(value)))
      if (result === null || destroyed || ctx.source !== value) return
      const text = exporting ? 'Экспорт · ' + result.path : 'Открыта отдельная пробная партия'
      history(text)
      if (exporting) message(text)
      render()
    })
  }
  function discard(run) {
    if (ctx.draft.dirty) confirmEdit(ctx, 'Заменить проект без сохранения?', 'При замене проекта несохранённые изменения будут потеряны.',
      'Продолжить без сохранения', run)
    else run()
  }
  function create() {
    const name = input('Новая кампания')
    const key = input('campaign')
    const modal = dialog(ctx, 'Создать проект', stack(labeled('Название кампании', name), labeled('ID проекта', key),
      hint('Начните с чистого набора правил. При первом сохранении выберите папку проекта.')), () => {
      check(name.value.trim(), 'Укажите название.')
      const source = newProject(name.value.trim(), key.value.trim())
      discard(() => load(source, true))
    }, { ok: 'Создать' })
    name.select()
    return modal
  }
  function open() {
    discard(() => exclusive(async () => {
      const old = ctx.source
      const source = await api.open()
      if (source && !destroyed && ctx.source === old) await load(source)
    }))
  }
  function fileMenu() {
    const entries = [
      ['new', 'Создать проект', 'plus', create, 'Ctrl + N'],
      ['open', 'Открыть проект', 'open', open, 'Ctrl + O'],
      ['saveAs', 'Сохранить копию', 'save', () => save(true), 'Ctrl + Shift + S'],
      ['properties', 'Свойства проекта', 'settings', () => projectDialog(ctx)],
      ['script', 'NP Script · правила', 'book', rulesJSON],
      ['source', 'NP Project · JSON', 'code', sourceJSON],
    ]
    const menu = dialog(ctx, 'Проект', stack(entries.map(([name, text, glyph, run, shortcut]) => {
      const control = tagged(button(text, glyph, () => { menu.close(); run() }, 'mk-menu-entry'), name)
      if (shortcut) control.append(spacer(), el('kbd', '', shortcut))
      return control
    })), null, { cls: 'mk-narrow' })
  }
  function rulesJSON() {
    jsonDialog(ctx, 'NP Script · правила', ctx.source.rules, value => {
      validateRules(value)
      edit('Изменены правила', s => { s.rules = value }, { page: 'rules', field: null })
    }, 'Редактируйте правила или выберите файл .npscript. Заменится только слой правил. Проверьте связи с остальными слоями.', true)
  }
  function sourceJSON() {
    jsonDialog(ctx, 'NP Project · исходник', ctx.source, next => {
      validateShape(next)
      edit('Изменён исходник', s => {
        for (const key of names(s)) delete s[key]
        Object.assign(s, next)
      }, { layer: null })
    }, 'Полный проект с материалами. Сохраняйте порядок свойств и ID. Для редактирования формул удобнее раздел «Правила».')
  }
  function help() {
    dialog(ctx, 'Клавиши и инструменты', stack(...[
      ['Alt + 1 … 4', 'Правила, сущности, карта, кампания'], ['Ctrl + N / O', 'Создать или открыть проект'],
      ['Ctrl + S', 'Сохранить черновик'], ['Ctrl + Shift + S', 'Сохранить копию'],
      ['Ctrl + Z / Y', 'Отменить или повторить изменение'], ['Ctrl + E', 'Экспорт'],
      ['F5 / F7', 'Пробная партия или проверка'], ['1 … 7', 'Инструмент на карте. Клавиша 7 включает зоны перехода'],
      ['Стрелки, Enter', 'Выбрать клетку и применить инструмент'], ['Esc', 'Закрыть диалог или вернуться к обзору'],
      ['Ctrl + Enter', 'Применить форму'],
    ].map(([keys, text]) => pair(el('kbd', '', keys), span('', text))),
    hint('Удерживайте левую кнопку мыши для рисования. Выберите фигуру справа или внизу, затем укажите свободную клетку.')))
  }
  function keydown(event) {
    if (destroyed || root.closest('[hidden]') || root.querySelector('dialog[open]') ||
      event.defaultPrevented || event.isComposing || event.repeat) return
    const editing = event.target.closest?.('input,textarea,select,[contenteditable]')
    const ctrl = event.ctrlKey || event.metaKey
    const index = Number(event.code.replace(/^(Digit|Numpad)/, '')) - 1
    let run
    if (ctrl) {
      if (editing && !editing.matches('select') && ['KeyZ', 'KeyY'].includes(event.code)) return
      run = { KeyS: () => save(event.shiftKey), KeyN: create, KeyO: open, KeyE: ctx.exportProject,
        KeyZ: () => travel(event.shiftKey), KeyY: () => travel(true) }[event.code]
    } else if (event.altKey && pages[index]) run = () => go({ page: pages[index][0] })
    else if (!editing) {
      run = { F1: help, F5: ctx.preview, F7: validate }[event.code]
      if (ctx.state.page === 'map' && tools[index]) run = () => go({ tool: tools[index][0] })
      if (ctx.state.page === 'map' && event.key === 'Escape') run = () => go({ tool: 'select' })
    }
    if (run) { event.preventDefault(); run() }
  }
  document.addEventListener('keydown', keydown)
  render()
  return {
    load: source => load(source), source: () => copy(ctx.source), dirty: () => ctx.draft.dirty, markSaved,
    destroy() {
      destroyed = true
      token++
      clearTimeout(toastTimer)
      for (const dispose of ctx.dispose.splice(0)) dispose()
      document.removeEventListener('keydown', keydown)
      root.replaceChildren()
      root.classList.remove('np-maker')
    },
  }
}
