import {
  bindPackManifest, catalogue, check, entries, get, list, names, newProject, own, record,
} from './model.js'
import { assetGroups, ResourceDraft, resourceAPI } from './asset-registry.js'
import { resourceErrors } from './resources.js'
import { validateSourceTransition } from './pack-model.js'
import { mapErrors, positions } from './board.js'
import { clearSelection, reconcileSelection, updateSelection } from './selection.js'
import { inspectorUI, literal } from './selection-ui.js'
import { renameSelection, stopRename } from './inline-rename.js'
import { word } from './map-words.js'
import { draftPanel, finishInputFirst, forgetInspector, hasInspectorInput } from './inspector-draft.js'
import { atlasErrors, boardContext, boardPatch } from './atlas.js'
import { atlasDialog, boardLabelDialog, selectorDialog } from './atlas-forms.js'
import { mapDialog, mapPage, partyStrip, tools, unitCostShown } from './map.js'
import { fogDialog, presenceDialog, repairDialog } from './map-forms.js'
import { commonRules, rulesPage } from './rules.js'
import { checkPolicy } from './grid-settings.js'
import { gridRules } from './grid-forms.js'
import { actionDialog, advancedType, fieldDialog, presentationDialog } from './rule-forms.js'
import { appearanceDialog, entitiesPage, entityDialog } from './entities.js'
import { openEntityLibrary } from './entity-library-forms.js'
import { campaignPage, projectDialog, sceneDialog } from './campaign.js'
import { openPacks } from './pack-editor.js'
import { modeErrors } from './modes.js'
import { modeDialog } from './mode-forms.js'
import { zoneDialog } from './zones.js'
import { practiceDialog, rowDialog, tabDialog } from './panel-forms.js'
import { timerDialog } from './timer-forms.js'
import { timerErrors } from './timers.js'
import { parameterDialog } from './parameter-forms.js'
import { parameterErrors } from './parameters.js'
import { generatorDialog } from './generator-library.js'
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
  const emptyCampaign = !id && Array.isArray(source.campaign?.templates)
  return { page: scene?.map ? 'map' : emptyCampaign ? 'entities' : 'rules', tab: 'overview', type, id, layer: null, field: null,
    tool: 'select', price: 2, showUnitCost: unitCostShown(), camera: {}, mapFocus: null, cursor: null, log: 'history',
    brushSize: 1, method: 'brush', landCost: false, landPrice: 1, material: null,
    numberField: null, numberValue: 1, numberErase: false,
    opacity: 'block', visionId: null, boardKey: null, boardViews: new Map() }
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
  const exportProject = tagged(button('Экспорт', 'export', ctx.exportProject, '', 'Экспортировать проект в .npprj для NP Runner · Ctrl + E'), 'export')
  const preview = tagged(button('Проба', 'play', ctx.preview, 'mk-primary', 'Пробная игра на копии черновика в NP Maker · F5'), 'preview')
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
  checkPolicy(rules)
  // The grid policy is NP Project metadata, not an NP Script definition.
  const { grid, ...script } = rules
  check(names(script).every(key => ['name', 'version', 'priorities', 'structs', 'enums', 'functions', 'types', 'entities'].includes(key)),
    'Проверьте разделы NP Script. Вставьте только правила.')
}

// Diagnostic paths can refer to an overridden layer, a dotted action, or a
// dotted entity ID. Resolve longest names before interpreting the next segment.
function matchKey(path, keys) {
  return keys.sort((a, b) => b.length - a.length).find(key => path === key || path.startsWith(key + '.'))
}

function jump(ctx, error) {
  delete ctx.state.fieldFilter
  if (error.resource) return ctx.go({ page: 'campaign', tab: 'assets', resource: error.resource,
    resourceQuery: '', resourceFilter: 'all' })
  let path = String(error.path || '').replace(/^\$\.?/, '')
  const { source } = ctx
  const template = /^campaign\.templates\[(\d+)\]/.exec(path)
  if (template) {
    ctx.go({ page: 'entities' })
    const row = list(source.campaign.templates)[Number(template[1])]
    if (!row?.id || error.code === 'KEY') return ctx.sourceJSON()
    return openEntityLibrary(ctx, undefined, row.id)
  }
  if (source.pack_format === 2 && /^(?:packs(?:\[|\.|$)|pack_settings|pack_format|campaign\.(?:rules|maps|map_bindings))/.test(path)) {
    ctx.go({ page: 'campaign', tab: 'packs' })
    return openPacks(ctx, { index: Number(/^packs\[(\d+)\]/.exec(path)?.[1] ?? 0),
      tab: /^campaign\.map/.test(path) ? 'maps' : 'list' })
  }
  const all = catalogue(source)
  let boardKey = null
  const atlas = /^(?:campaign\.)?scene\.atlas(?:\.(.*))?$/.exec(path)
  if (atlas) {
    const detail = atlas[1] || ''
    const boards = source.campaign.scene?.atlas?.boards
    if (error.code === 'KEY') return ctx.sourceJSON()
    if (['id', 'home', 'field'].includes(detail)) return selectorDialog(ctx, error.message)
    if (!detail.startsWith('boards.')) return atlasDialog(ctx, error.message)
    const rest = detail.slice('boards.'.length)
    boardKey = error.boardKey ?? matchKey(rest, names(boards))
    if (!boardKey || !record(boards[boardKey])) return ctx.sourceJSON()
    const section = rest.slice(boardKey.length + 1)
    if (section === 'label') return boardLabelDialog(ctx, boardKey, error.message)
    if (!/^(map|zones)\b/.test(section)) return atlasDialog(ctx, error.message)
    path = 'campaign.scene.' + section
  }
  if (/^(?:campaign\.)?scene\.practice\b/.test(path)) {
    ctx.go({ page: 'campaign', tab: 'cast' })
    return practiceDialog(ctx)
  }
  const generator = /^(?:campaign\.)?generators(?:\[(\d+)\])?/.exec(path)
  if (generator) {
    ctx.go({ page: 'campaign', tab: 'generators' })
    if (error.code === 'KEY' || !Array.isArray(source.campaign.generators)) return ctx.sourceJSON()
    if (generator[1] !== undefined) return generatorDialog(ctx, Number(generator[1]))
    return
  }
  const parameter = /^(?:campaign\.)?ui\.parameters(?:\[(\d+)\])?/.exec(path)
  if (parameter) {
    ctx.go({ page: 'campaign', tab: 'parameters' })
    if (error.code === 'KEY' || !Array.isArray(source.campaign.ui?.parameters)) return ctx.sourceJSON()
    if (parameter[1] !== undefined) return parameterDialog(ctx, Number(parameter[1]), error)
    return
  }
  const sheet = /^(?:campaign\.)?ui\.panels\.([^.[]+)(?:\[(\d+)\])?(?:\.rows\[(\d+)\])?/.exec(path)
  if (sheet) {
    const type = sheet[1], index = Number(sheet[2])
    const tab = list(source.campaign.ui?.panels?.[type])[index]
    ctx.go({ page: 'campaign', tab: 'panels', sheetType: type, sheetTab: tab?.id })
    if (!own(source.rules.types, type) || error.code === 'KEY') return ctx.sourceJSON()
    if (sheet[3] && tab) return rowDialog(ctx, type, index, Number(sheet[3]))
    if (tab) return tabDialog(ctx, type, index)
    return
  }
  const appearance = /^(?:campaign\.)?ui\.fields\.([^.]+)\.([^.]+)/.exec(path)
  if (appearance && own(source.rules.types, appearance[1])) {
    ctx.go({ page: 'rules', type: appearance[1], field: appearance[2] })
    return presentationDialog(ctx, appearance[1], appearance[2])
  }
  const timer = /^(?:campaign\.)?scene\.timers(?:\[(\d+)\])?/.exec(path)
  if (timer) {
    ctx.go({ page: 'campaign', tab: 'timers' })
    if (error.code === 'KEY' || !Array.isArray(source.campaign.scene?.timers)) return ctx.sourceJSON()
    if (timer[1] !== undefined) return timerDialog(ctx, Number(timer[1]), error)
    return
  }
  const modePath = /^(?:campaign\.)?scene\.(modes?|zones)\b(.*)$/.exec(path)
  if (modePath) {
    ctx.go({ page: 'campaign', tab: 'modes', ...(modePath[1] === 'zones' && boardPatch(ctx.state, boardKey)) })
    if (error.code === 'KEY') return ctx.sourceJSON()
    if (modePath[1] === 'mode') return sceneDialog(ctx)
    const scene = source.campaign.scene
    const id = error.modeId ?? (modePath[1] === 'modes' ?
      matchKey(modePath[2].slice(1), names(scene?.modes)) : undefined)
    if (id != null && own(scene?.modes, id)) return modeDialog(ctx, id, error)
    const index = error.zoneIndex ?? Number(/zones\[(\d+)\]/.exec(path)?.[1])
    const local = boardContext(ctx)
    if (record(list(local.source.campaign.scene?.zones)[index])) return zoneDialog(local, index, error)
    return ctx.sourceJSON()
  }
  if (path === 'rules.grid') {
    ctx.go({ page: 'rules' })
    return gridRules(ctx, error)
  }
  const map = /^(?:campaign\.)?scene\.map(?:\.pieces\[(\d+)\])?/.exec(path)
  if (map) {
    updateSelection(ctx.state, boardPatch(ctx.state, boardKey), ctx.source)
    const local = boardContext(ctx)
    if (/\.map\.(?:grid|background)$/.test(path)) {
      ctx.go({ page: 'map' })
      return mapDialog(local, error)
    }
    if (path.includes('.map.presence')) {
      const id = error.id || matchKey(path.split('.map.presence.')[1] || '', names(local.source.campaign.scene?.map?.presence))
      if (!id) return ctx.sourceJSON()
      ctx.go({ page: 'map', tool: 'select', id })
      return presenceDialog(local, id, error)
    }
    if (path.includes('.map.fog')) {
      ctx.go({ page: 'map', tool: 'sight' })
      return fogDialog(local)
    }
    if (path.includes('.map.landscape')) {
      ctx.go({ page: 'map', tool: 'land' })
      return repairDialog(local, error.message)
    }
    const id = error.id || local.source.campaign.scene?.map?.pieces?.[map[1]]
    const pos = positions(local.source, ctx.inspection).pieces.get(id)
    ctx.go({ page: 'map', id: id || null, cursor: pos || null, tool: id ? 'place' : 'select' })
    if (pos && Number.isSafeInteger(pos.x) && Number.isSafeInteger(pos.y)) ctx.board?.focusCell(pos.x, pos.y, true)
    if (!id) mapDialog(local)
    return
  }
  const entityMatch = /^(?:(campaign|rules|packs\[\d+\])\.)?(?:ui\.)?entities\.(.+)/.exec(path)
  if (entityMatch) {
    const id = matchKey(entityMatch[2], [...all.keys()])
    if (id) {
      ctx.go({ page: 'entities', id, layer: entityMatch[1] || null })
      if (path.includes('ui.entities.') && /\.(ownerField|greeting|icon|portrait)(\.|$)/.test(path.slice(path.indexOf(id) + id.length)))
        return appearanceDialog(ctx, id)
      const key = entityMatch[2].slice(id.length + 1).replace(/^(fields|relations)\./, '').split(/[.[]/)[0]
      const element = [...ctx.root.querySelectorAll('[data-field]')].find(node => node.dataset.field === key)
      element?.querySelector('button')?.focus()
      return
    }
    ctx.sourceJSON()
    return
  }
  if (/^(?:rules\.)?(?:functions|enums|structs|priorities)(?:\.|$)/.test(path)) {
    ctx.go({ page: 'rules' })
    return commonRules(ctx, error)
  }
  const parts = /^(?:rules\.)?types\.([^.]+)(?:\.([^.]+)\.(.+))?/.exec(path)
  if (parts && own(source.rules.types, parts[1])) {
    const [, type, section, rest] = parts
    const name = matchKey(rest || '', names(source.rules.types[type]?.[section]))
    ctx.go({ page: 'rules', type, field: name })
    if (name && ['fields', 'relations'].includes(section))
      return fieldDialog(ctx, type, name, section === 'relations' ? 'relation' : 'value', error)
    if (name && ['actions', 'grants', 'triggers'].includes(section)) return actionDialog(ctx, type, section, name)
    if (section === 'statuses' && name) {
      const row = [...ctx.root.querySelectorAll('[data-status]')].find(el => el.dataset.status === name)
      if (row?.querySelector('.mk-item')) return row.querySelector('.mk-item').click()
    }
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
  if (pack) { ctx.go({ page: 'campaign', tab: 'packs' }); return ctx.sourceJSON() }
  if (/scene\.(participants|hidden)/.test(path))
    return ctx.go({ page: 'campaign', tab: path.includes('hidden') ? 'privacy' : 'cast' })
  if (/scene/.test(path)) return sceneDialog(ctx)
  if (/^rules|^functions/.test(path)) return ctx.rulesJSON()
  if (/^(name|version|id|description|cover)$/.test(path)) return projectDialog(ctx)
  return ctx.sourceJSON()
}

export function mountMaker(root, bridge) {
  root.classList.add('np-maker')
  const panel = box('mk-panel')
  const toast = box('mk-toast')
  toast.setAttribute('role', 'status')
  toast.hidden = true
  root.replaceChildren(panel, toast)
  let destroyed = false, token = 0, pending, toastTimer, busy = false, needsPath = false
  let renderedPage, renderedKey, loading = 0
  const draft = new ResourceDraft(newProject())
  const api = resourceAPI(bridge, () => ctx.draft.registry)
  const ctx = {
    root, api, draft, get source() { return this.draft.value }, state: initialState(draft.value),
    inspection: null, errors: [], history: [], dispose: [], checking: false,
    go, edit, render, travel, message, save, savePackCopy, validate, inspected: () => pending,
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
    if (state.boardKey != null && !record(source.campaign.scene?.atlas?.boards?.[state.boardKey]))
      updateSelection(state, boardPatch(state, null), source)
    const all = catalogue(source)
    reconcileSelection(state, all)
    if (!own(source.rules.types, state.type)) state.type = names(source.rules.types)[0]
    const current = state.selectedIds ? JSON.stringify([...state.selectedIds]) : state.id
    const key = state.page === 'entities' ? current : state.page === 'rules' ? state.type :
      state.page === 'map' ? JSON.stringify([state.boardKey, state.tool, current, state.inspectedZone, state.cursor?.x, state.cursor?.y]) : state.tab
    const revealParty = (state.page === 'entities' || state.page === 'map') && (renderedPage !== state.page || renderedKey !== key)
    const revealEntity = state.page === 'entities' && (renderedPage !== state.page || renderedKey !== key || ctx.checking)
    const scroll = new Map()
    const old = document.activeElement
    let focus
    for (const node of panel.querySelectorAll('[data-scroll]')) {
      const region = node.dataset.scroll
      if (region === 'party' || renderedPage === state.page && (renderedKey === key || ['left', 'board', 'entity-list', 'figure-list'].includes(region)))
        scroll.set(region, [node.scrollLeft, node.scrollTop])
    }
    if (panel.contains(old)) {
      if (old.dataset.cell) focus = { cell: old.dataset.cell }
      else if (old.dataset.party) focus = { party: old.dataset.party }
      else if (old.dataset.entity) focus = { entity: old.dataset.entity }
      else if (old.dataset.maker) focus = { maker: old.dataset.maker }
      else focus = { title: old.dataset.npHint, name: old.getAttribute('aria-label') }
    }
    renderedPage = state.page; renderedKey = key
    for (const dispose of ctx.dispose.splice(0)) dispose()
    ctx.board = null
    let page, party
    try {
      const local = state.page === 'map' ? boardContext(ctx) : ctx
      page = pages.find(([p]) => p === state.page)[3](local)
      party = partyStrip(local)
    } catch (e) {
      page = { left: box(''), main: empty('alert', 'Исправьте структуру черновика', e.message,
        button('Открыть исходник', 'code', sourceJSON)), side: hint('Можно отменить изменение или сохранить черновик.') }
      party = box('mk-party')
    }
    const left = el('aside', 'mk-left', page.left)
    const main = el('section', 'mk-main', page.main)
    const side = box('mk-inspector', draftPanel(ctx), page.side)
    left.dataset.scroll = 'left'
    main.dataset.scroll = 'main'
    side.dataset.scroll = 'inspector'
    const right = el('aside', 'mk-right', side, logPanel(ctx))
    panel.className = 'mk-panel mk-' + state.page
    const bar = toolbar(ctx)
    panel.replaceChildren(bar, left, main, right, party)
    const detach = api.layoutMaker?.({ ctx, panel, left, main, right, side, party, toolbar: bar })
    if (typeof detach === 'function') ctx.dispose.push(detach)
    ctx.board?.fit()
    for (const node of panel.querySelectorAll('[data-scroll]')) {
      const previous = scroll.get(node.dataset.scroll)
      if (previous) node.scrollTo(...previous)
    }
    if (revealEntity && !state.selectedIds) left.querySelector('[data-entity][aria-pressed=true]')?.scrollIntoView({ block: 'nearest' })
    if (revealParty && state.id) {
      const current = [...party.querySelectorAll('[data-party]')].find(card => card.dataset.party === state.id)
      current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    if (focus?.cell && ctx.board) ctx.board.restoreFocus()
    else if (focus) {
      const node = [...panel.querySelectorAll('button,input,textarea,select')].find(n =>
        focus.party ? n.dataset.party === focus.party : focus.entity ? n.dataset.entity === focus.entity :
        focus.maker ? n.dataset.maker === focus.maker : focus.title ? n.dataset.npHint === focus.title :
          focus.name && n.getAttribute('aria-label') === focus.name)
      node?.focus({ preventScroll: true })
    }
  }
  function go(patch) {
    const { state } = ctx
    if (patch.tool || patch.page || patch.id !== undefined && patch.id !== state.id && !patch.cursor) {
      delete state.mapTap
      delete state.readyToPlace
    }
    if (state.tool === 'spawn' && patch.page && patch.page !== 'map') state.tool = 'select'
    if (state.page === 'entities' && patch.page === 'map' && !patch.tool) state.tool = 'select'
    updateSelection(state, patch, ctx.source)
    render()
  }
  // An inspection or a save can finish during a drag. Do not remove the node
  // holding pointer capture until the gesture commits or is cancelled.
  function refresh() {
    if (ctx.board?.busy) ctx.board.deferRefresh()
    else render()
  }
  function inspect(verified) {
    const current = ++token
    const snapshot = ctx.source
    ctx.checking = true
    ctx.inspection = null
    ctx.errors = []
    if (!verified) render()
    pending = (async () => {
      let result
      try {
        result = verified ?? await api.inspect(snapshot)
        check(record(result) && Array.isArray(result.errors), 'Не получен результат проверки.')
      } catch (error) {
        result = { schema: null, entities: {}, errors: [{ code: 'INSPECT', message: error.message, path: '$' }] }
      }
      if (destroyed || current !== token) return false
      ctx.inspection = result
      ctx.checking = false
      bindPackManifest(snapshot, result.packManifest)
      // The local validators see the editable board and base rules. A bound
      // map, added mode or new type can make those layers valid only together.
      const extra = snapshot.pack_format === 2
        ? (result.errors.length ? resourceErrors(snapshot) : [])
        : [...resourceErrors(snapshot), ...mapErrors(snapshot, result), ...atlasErrors(snapshot, result),
        ...modeErrors(snapshot, result), ...timerErrors(snapshot, result), ...parameterErrors(snapshot, result)]
      try { checkPolicy(snapshot.rules) }
      catch (e) { extra.unshift({ code: 'MAP', path: 'rules.grid', message: e.message }) }
      ctx.errors = [...extra]
      for (const error of result.errors) {
        const local = extra.find(item => item.path === error.path ||
          item.resource && String(error.path).startsWith(item.path + '.') ||
          ['MODE', 'MAP', 'TIMER', 'PARAMETER'].includes(item.code) && String(error.path).startsWith(item.path + '.'))
        if (!local || error.code === 'KEY') ctx.errors.push(error)
        else if (local.code === 'MODE') local.path = error.path
      }
      if (ctx.errors.length) ctx.state.log = 'errors'
      refresh()
      return !ctx.errors.length
    })()
    return pending
  }
  function changed(label, patch, verified) {
    history(label)
    delete ctx.state.fragment
    delete ctx.state.mapTap
    delete ctx.state.readyToPlace
    if (ctx.state.tool === 'spawn') {
      ctx.state.tool = 'select'
      delete ctx.state.stamp
    }
    updateSelection(ctx.state, patch, ctx.source)
    api.changed?.()
    return inspect(verified)
  }
  // A stroke, deletion or rename can change both the ID and the index.
  // Remember the selected layer on its original snapshot, outside the file.
  const selectedZones = new WeakMap()
  function rememberZone() {
    const { boardKey, zoneIndex, tool, page } = ctx.state
    if (page !== 'map' || tool !== 'zone' && ctx.state.inspectedZone == null) return
    const scene = ctx.source.campaign.scene
    const board = boardKey == null ? scene : get(scene?.atlas?.boards, boardKey)
    if (list(board?.zones)[zoneIndex]?.id) selectedZones.set(ctx.source, { boardKey, zoneIndex })
    else selectedZones.delete(ctx.source)
  }
  function edit(label, mutate, patch = {}, verified) {
    rememberZone()
    if (ctx.draft.edit(label, mutate)) changed(label, patch, verified)
    else go(patch)
  }
  function travel(redo) {
    rememberZone()
    const label = ctx.draft.travel(redo)
    if (!label) return
    const saved = selectedZones.get(ctx.source)
    const zoneIndex = saved && saved.boardKey === ctx.state.boardKey ? saved.zoneIndex : null
    changed((redo ? 'Повторено · ' : 'Отменено · ') + label, { layer: null, zoneIndex, zonePattern: null, zoneErase: false })
  }
  async function load(source, fresh = false, guide) {
    validateShape(source)
    const request = ++loading
    // Hash only on entry. With no images, inspection still starts immediately.
    const next = assetGroups(source).some(({ doc }) => entries(doc.assets).length)
      ? await ResourceDraft.open(source, !fresh) : new ResourceDraft(source, !fresh)
    if (destroyed || request !== loading) {
      next.registry.close()
      return false
    }
    stopRename(ctx)
    for (const modal of root.querySelectorAll('dialog[open]')) modal.close()
    toast.hidden = true
    forgetInspector(ctx)
    ctx.draft.registry.close()
    ctx.draft = next
    needsPath = fresh
    ctx.state = initialState(next.value)
    if (guide && own(source.rules.types, guide.type)) {
      Object.assign(ctx.state, { page: 'rules', type: guide.type, guide })
    }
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
  function savedText(result, normal) {
    return (result.migrated ? 'Копия проверена · ресурсов ' + result.resources + ' · исходник сохранён' : normal) +
      ' · ' + result.path
  }
  function save(asCopy = false) {
    if (finishInputFirst(ctx)) return
    return exclusive(async () => {
      const draft = ctx.draft, value = ctx.source
      const result = await api.saveDraft(value, asCopy || needsPath)
      if (!result || draft !== ctx.draft || destroyed) return
      draft.saved = value
      needsPath = false
      api.changed?.()
      const text = savedText(result, 'Черновик сохранён')
      history(text)
      message(text)
      refresh()
    })
  }
  // Change documents only after desktop has checked and saved a separate copy.
  // Its undo history must never cross back into a legacy folder.
  async function savePackCopy(before, candidate) {
    check(!hasInspectorInput(ctx), 'Примените или отмените ввод в инспекторе.')
    check(!busy && !destroyed && before === ctx.source, 'Проект изменился. Откройте настройки заново.')
    check(before.pack_format === undefined && candidate.pack_format === 2, 'Проверьте формат пакетов.')
    busy = true
    try {
      const next = new ResourceDraft(candidate, true, ctx.draft.registry)
      const saved = await api.saveDraft(next.value, true)
      if (!saved) return false
      check(!destroyed && before === ctx.source, 'Пока сохранялась копия, проект изменился. Откройте копию отдельно.')
      ctx.draft = next
      needsPath = false
      ctx.history.length = 0
      const text = savedText(saved, 'Открыта копия с объединением по свойствам')
      await changed(text, { page: 'campaign', tab: 'packs', layer: null, resource: null })
      message(text)
      return true
    } finally { busy = false }
  }
  async function validate() {
    ctx.state.log = 'errors'
    const draft = ctx.source
    const ok = await inspect()
    if (draft === ctx.source && !ctx.checking) message(ok ? 'Проверка пройдена' : 'Нажмите на ошибку в журнале справа.', !ok)
  }
  function launch(exporting) {
    if (finishInputFirst(ctx)) return
    return exclusive(async () => {
      const value = ctx.source
      const valid = await (ctx.checking ? pending : inspect())
      if (destroyed || value !== ctx.source) return
      if (!valid) { message('Исправьте ошибки в журнале. Черновик можно сохранить.', true); return }
      const result = await (exporting ? api.exportProject(value) : api.preview(value))
      if (result === null || destroyed || ctx.source !== value) return
      const text = exporting ? savedText(result, 'Экспорт для NP Runner') : 'Открыта пробная игра на копии черновика в NP Maker'
      history(text)
      if (exporting) message(text)
      refresh()
    })
  }
  function discard(run) {
    if (ctx.draft.dirty || hasInspectorInput(ctx)) confirmEdit(ctx, 'Заменить проект без сохранения?', 'При замене проекта несохранённые изменения будут потеряны.',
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
  function blankProject() {
    discard(() => exclusive(async () => {
      const old = ctx.source
      const source = await api.blankProject(old)
      if (source && !destroyed && ctx.source === old) await load(source, true)
    }))
  }
  function fileMenu() {
    const entries = [
      ['new', 'Создать проект', 'plus', create, 'Ctrl + N'],
      ...(api.blankProject ? [['blank-project', 'Пустая кампания', 'map', blankProject]] : []),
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
      edit('Изменены правила', s => {
        if (!own(value, 'grid') && own(s.rules, 'grid')) value.grid = s.rules.grid
        s.rules = value
      }, { page: 'rules', field: null })
    }, 'Редактируйте правила или выберите файл .npscript. Если в нём нет настройки сеток, сохранится текущая настройка проекта. Проверьте связи с остальными слоями.', true)
  }
  function sourceJSON() {
    jsonDialog(ctx, 'NP Project · исходник', ctx.source, next => {
      validateShape(next)
      validateSourceTransition(ctx.source, next)
      edit('Изменён исходник', s => {
        for (const key of names(s)) delete s[key]
        Object.assign(s, next)
      }, { layer: null })
    }, 'Файлы хранятся отдельно. Добавляйте и заменяйте их в разделе «Кампания → Изображения». Сохраняйте порядок свойств, ID и пути ресурсов.')
  }
  function help() {
    dialog(ctx, 'Клавиши и инструменты', stack(...[
      ['Alt + 1 … 4', 'Правила, сущности, карта, кампания'], ['Ctrl + N / O', 'Создать или открыть проект'],
      ['Ctrl + S', 'Сохранить черновик'], ['Ctrl + Shift + S', 'Сохранить копию'],
      ['Ctrl + Z / Y', 'Отменить или повторить изменение'],
      ['Ctrl + E', 'Экспортировать проект в .npprj. Запустите NP Runner.exe и откройте этот файл через «Библиотека» → «Своя кампания».'],
      ['F5', 'Открыть пробную игру в NP Maker на копии черновика. Для выхода нажмите Esc или «В черновик». Ходы пробы не сохраняются.'],
      ['F7', 'Проверить проект. Нажмите на ошибку в журнале, чтобы перейти к её источнику.'],
      ['1 … 9', 'Инструмент карты. 7 — зоны, 8 — рельеф, 9 — зрение'],
      ['Правила', 'В «Общих правилах» находятся сетки карт, функции, списки выбора, структуры и приоритеты. У каждого типа есть свои поля, действия и статусы.'],
      ['Вылазки', 'Откройте «Кампания» → «Вылазки». Создайте шаблон или импортируйте .npgen. Укажите рельеф, фоны и объекты. На вкладке «Область» кисть 0 исключает сектор. Проверьте пример и нажмите «Применить».'],
      ['Запуск вылазки', 'Экспортируйте проект (Ctrl + E) и откройте его в NP Runner. В меню «Ведущий» выберите «Вне плана · создать локацию» → «Шаблоны стола». Укажите шаблон и нажмите «Открыть вылазку».'],
      ['Проверить действие', 'Кубик у действия запускает одну пробу на копии. В форме можно проверить изменения до сохранения.'],
      ['N', 'Числовой слой правил. Выберите поле у объекта сетки цен'],
      ['Колесо, + / −, 0', 'Масштаб под указателем, приблизить или отдалить, вписать карту'],
      ['Пробел + мышь', 'Сдвинуть карту с любой кистью. Также работает перетаскивание средней или правой кнопкой'],
      ['ПКМ, Shift + F10', 'Открыть меню клетки. Двойной щелчок по фигуре открывает карточку.'],
      ['7 · Зоны', 'Логическая зона без оформления имеет непрозрачность 0 %. При первом включении оформления выбрано 50 %. Повторное включение в той же форме вернёт ваше значение.'],
      ['G, Shift + стрелки', 'Перейти к координатам или сдвинуть фокус на десять клеток'],
      ['Home, M', 'Найти выбранную фигуру, свернуть или показать мини-карту'],
      ['Shift + мазок, Alt + щелчок', 'Прямоугольник или образец значения текущего слоя'],
      ['Стрелки, Enter', 'Выбрать клетку и применить инструмент'], ['Esc', 'Закрыть диалог или вернуться к обзору'],
      ['Ctrl + Enter', 'Применить форму'],
    ].map(([keys, text]) => pair(el('kbd', '', keys), span('', text))),
    pair(el('kbd', '', 'F2'), literal(word(
      'Дважды щёлкните по имени фигуры, сущности или шаблона. Enter сохраняет подпись, Esc отменяет. ID и связи сохраняются.',
      'Double-click a piece, entity or template name. Enter saves the label, Esc cancels. IDs and links stay the same.'))),
    pair(literal(word('Сетка', 'Grid')), literal(word(
      'При выборе фона нажмите «По образцу». Для квадратов отметьте два пересечения, для гексов два центра. Панель можно передвинуть. Перед применением проверьте результат.',
      'After choosing a background, click Measure. Mark two intersections for squares or two centres for hexes. Move the panel by its title. Check Result before applying.'))),
    pair(el('kbd', '', word('Shift + ЛКМ', 'Shift + drag')), literal(word(
      'В обзоре протяните рамку и отметьте слои в инспекторе. Тяните выделение для переноса или с Shift для копии.',
      'In View, draw a box and choose layers in the inspector. Drag the selection to move or Shift-drag to duplicate.'))),
    pair(el('kbd', '', 'Ctrl + C / V / D'), literal(word(
      'Скопировать, вставить или дублировать. Укажите место мышью или стрелками и Enter. Для нескольких слоёв проверьте флажки. «Запомнить выбор» действует, пока в выделении есть все отмеченные слои. Остальные слои не включаются автоматически. Ctrl+Enter применяет, Esc отменяет.',
      'Copy, paste or duplicate. Pick a location with the mouse or arrows and Enter. Review multiple layers. Remember selection keeps only your checked layers as long as they are all present. Ctrl+Enter confirms and Esc cancels.'))),
    pair(el('kbd', '', 'Delete'), literal(word(
      'Убрать выделенное с карты. Фигуры останутся в каталоге.',
      'Clear the selection from the board. Pieces stay in the catalogue.'))),
    inspectorUI(pair(el('kbd', '', 'Ctrl + щелчок'), span('',
      'Добавить фигуру к выбору или убрать. На карте работает и Ctrl + Enter.'))),
    hint('В обзоре перетащите фигуру левой кнопкой мыши. Чтобы сдвинуть карту, тяните за пустое место. Esc отменяет перенос или мазок.'),
    hint('В разделе «Фигуры и шаблоны» перетащите образец на карту или выберите его и укажите свободную клетку. Пустую фигуру можно заполнить позже через меню клетки.')))
  }
  function keydown(event) {
    if (destroyed || root.closest('[hidden]') || document.querySelector('dialog[open]') ||
      event.defaultPrevented || event.isComposing || event.repeat) return
    const editing = event.target.closest?.('input,textarea,select,[contenteditable]')
    if (ctx.board?.busy) {
      if (event.key === 'Escape') ctx.board.cancel()
      event.preventDefault()
      return
    }
    const ctrl = event.ctrlKey || event.metaKey
    // Layer checkboxes retain focus after the inspector redraws.
    if ((!editing || ctrl && editing.matches('[data-fragment-layer]')) && ctx.board?.fragments?.key(event)) {
      event.preventDefault()
      return
    }
    const index = event.code === 'KeyN' ? tools.findIndex(([id]) => id === 'numbers') :
      Number(event.code.replace(/^(Digit|Numpad)/, '')) - 1
    let run
    if (ctrl) {
      if (editing && !editing.matches('select') && ['KeyZ', 'KeyY'].includes(event.code)) return
      run = { KeyS: () => save(event.shiftKey), KeyN: create, KeyO: open, KeyE: ctx.exportProject,
        KeyZ: () => travel(event.shiftKey), KeyY: () => travel(true) }[event.code]
    } else if (!editing && !event.altKey && !event.shiftKey && event.key === 'F2') {
      if (renameSelection(ctx)) event.preventDefault()
      return
    } else if (event.key === 'Escape') {
      const { state } = ctx
      if (state.page === 'map' && (state.tool !== 'select' || state.visionId))
        run = () => go({ tool: 'select', visionId: null })
      else if (state.page === 'map' && (state.cursor || state.readyToPlace || state.inspectedZone != null) ||
               ['map', 'entities'].includes(state.page) && (state.id || state.multiple))
        run = () => go({ ...clearSelection(), multiple: false })
    } else if (event.altKey && pages[index]) run = () => go({ page: pages[index][0] })
    else if (['F1', 'F5', 'F7'].includes(event.code)) run = { F1: help, F5: ctx.preview, F7: validate }[event.code]
    else if (!editing) {
      if (ctx.board) {
        const zoom = ctx.board.zoom
        if (['Equal', 'NumpadAdd'].includes(event.code)) run = () => zoom(1.25)
        if (['Minus', 'NumpadSubtract'].includes(event.code)) run = () => zoom(0.8)
        if (['Digit0', 'Numpad0'].includes(event.code)) run = () => zoom(0)
        if (event.code === 'KeyG') run = ctx.board.jump
        if (event.code === 'Home') run = ctx.board.home
        if (event.code === 'KeyM') run = ctx.board.toggleMini
      }
      if (ctx.state.page === 'map' && tools[index]) run = () => {
        go({ tool: tools[index][0] })
        ctx.board?.restoreFocus()
      }
    }
    if (run) { event.preventDefault(); run() }
  }
  document.addEventListener('keydown', keydown)
  render()
  return {
    load: (source, guide) => load(source, false, guide), loadBlank: source => load(source, true),
    name: () => ctx.source.name,
    source: () => ctx.draft.document(), dirty: () => ctx.draft.dirty || hasInspectorInput(ctx), markSaved,
    destroy() {
      destroyed = true
      stopRename(ctx)
      forgetInspector(ctx)
      ctx.draft.registry.close()
      token++
      clearTimeout(toastTimer)
      for (const dispose of ctx.dispose.splice(0)) dispose()
      document.removeEventListener('keydown', keydown)
      root.replaceChildren()
      root.classList.remove('np-maker')
    },
  }
}
