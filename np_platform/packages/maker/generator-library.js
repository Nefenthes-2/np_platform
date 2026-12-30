// Maker owns the library and stages picked/imported assets until Apply.
// The embedded editor can also be used from Runner without this module.
import { gridKind } from '../engine/grid.js'
import { presetGenerator } from '../engine/wilderness.js'
import { validateGenerator } from '../project/generators.js'
import { catalogue, check, entityInfo, entries, get, group, list, own, record, sceneBoards, set, valuesOf, visibleAssets } from './model.js'
import { badge, box, button, confirmEdit, dialog, el, heading, hint, input, mini, recordRow, row, section, stack } from './ui.js'
import { generatorEditor } from '../shared/generator-editor.js'
import { freeName, generatorAssets, groups, layouts } from '../shared/generator-model.js'
import { uniqueId } from './pack-model.js'

const presets = [['forest', 'Лес', 'leaf'], ['ruins', 'Руины', 'wall'], ['cave', 'Пещера', 'stairs'], ['blank', 'С нуля', 'plus']]
const limit = 24

export function generatorContext(source, inspection, key) {
  const { scene } = source.campaign
  const policy = source.rules.grid || 'square'
  const board = key == null ? scene : get(scene?.atlas?.boards, key) ?? scene
  const hidden = new Set(list(scene?.hidden))
  const all = catalogue(source)
  // Match the GM catalog for the board being previewed. Unplaced campaign
  // objects are available, but a piece must be present on this very board.
  const local = new Set(list(board?.map?.pieces))
  for (const [, part] of sceneBoards(scene)) {
    for (const id of list(part?.map?.pieces)) if (!local.has(id)) hidden.add(id)
  }
  for (const [id, field] of entries(board?.map?.presence)) {
    if (get(valuesOf(source, inspection, id, all.get(id)?.entity), field) !== true) hidden.add(id)
  }
  const entities = Object.fromEntries([...all.keys()].map(id => {
    const meta = entityInfo(source, id)
    // Keep an existing reference valid when its source becomes private.
    // No label, portrait or icon from such a source is offered for reuse.
    if (hidden.has(id) || meta?.ownerField) return [id, { hidden: true }]
    const { label = id, portrait, icon } = meta || {}
    return [id, { label, ...(portrait && { portrait }), ...(icon && { icon }) }]
  }))
  return { policy, grid: gridKind(policy, board?.map), assets: visibleAssets(source), entities }
}

function nameIssue(library, name, index) {
  const other = library.findIndex((entry, i) => i !== index &&
    String(entry?.name || '').trim().toLowerCase() === name.trim().toLowerCase())
  return other < 0 ? '' : 'Шаблон с таким именем уже есть. Измените название во вкладке «Карта».'
}

export function storeGenerator(source, value, index, added, context) {
  const campaign = source.campaign
  const library = campaign.generators ?? []
  check(Array.isArray(library), 'Проверьте список шаблонов вылазок в исходнике.')
  check(index < 0 ? library.length < limit : !!library[index], 'В одной кампании может быть до 24 шаблонов.')
  if (source.pack_format === 2) {
    const ids = [...library, ...list(source.packs).flatMap(p => list(p?.generators))].map(g => g?.id)
    const current = index < 0 ? value.id : library[index].id
    const id = !current || index < 0 && ids.includes(current) ? uniqueId(ids, 'generator-') : current
    value = { ...value, id }
  }
  const needed = [...generatorAssets(value)].filter(id => own(added, id))
  const assets = visibleAssets(source)
  for (const id of needed) check(!own(assets, id), 'Изображение с таким ID уже есть в проекте.')
  validateGenerator(value, { ...context, assets: { ...assets, ...added } })
  const duplicate = nameIssue(library, value.name, index)
  check(!duplicate, duplicate)
  for (const id of needed) set(group(source, 'assets'), id, added[id])
  if (index < 0) (campaign.generators ??= []).push(value)
  else library[index] = value
}

export function generatorFile(source, inspection, template, key) {
  const context = generatorContext(source, inspection, key)
  validateGenerator(template, context)
  const entities = Object.fromEntries(entries(context.entities).filter(([, info]) => !info.hidden))
  const ids = generatorAssets(template)
  for (const entry of template.entities) {
    const source = entry.source && get(entities, entry.source)
    if (source?.portrait && !entry.icon && !entry.portrait) ids.add(source.portrait)
  }
  const assets = Object.fromEntries([...ids].map(id => [id, get(context.assets, id)]))
  return { template, assets, entities }
}

export function generatorDialog(ctx, index = -1, incoming) {
  const { source } = ctx
  const library = list(source.campaign.generators)
  const initial = incoming?.template ?? library[index]
  if (!record(initial) || !Object.keys(groups).every(key => Array.isArray(initial[key]) && initial[key].every(record)))
    return ctx.sourceJSON()
  const template = structuredClone(initial)
  if (index < 0) template.name = freeName(String(template.name || ''), library.map(entry => entry?.name))
  const added = { ...incoming?.assets }
  const context = generatorContext(source, ctx.inspection, ctx.state.boardKey)
  // The shared editor expects the desktop image shape. It keeps only template
  // values in its own local history. The project still receives descriptors.
  const registry = ctx.draft.registry
  context.assets = registry.restoreAssets({ ...context.assets, ...added })
  const members = list(source.campaign.scene?.participants).length
  const party = input(Math.min(8, members || 1), '', 'number')
  party.min = 1
  party.max = 8
  party.step = 1
  const seed = input('1')
  const roll = mini('Другой код карты', 'dice', () => {
    seed.value = crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, '0').toUpperCase()
    update()
  })
  const samples = box('mk-gen-sample', el('span', '', 'Пример'), el('label', '', 'Героев', party),
    el('label', '', 'Код карты', seed), roll)
  samples.dataset.npHint = 'Группа и код меняют только пример. В партии их выбирает ведущий.'
  let modal, apply
  const pickImage = ctx.api.pickImage && (async () => {
    const asset = await ctx.api.pickImage('background')
    if (!asset || !modal.open || source !== ctx.source) return null
    let n = 1
    while (own(context.assets, 'image' + n) || own(added, 'image' + n)) n++
    const id = 'image' + n
    added[id] = asset
    return { id, asset: registry.restoreAsset(asset) }
  })
  const editor = generatorEditor({
    template, context, pickImage, count: party.valueAsNumber, seed: seed.value,
    onChange(draft, error) {
      apply.disabled = !!error
      const feedback = modal.querySelector('.mk-form > .mk-alert')
      feedback.textContent = error ? '' : nameIssue(library, draft.name, index)
    },
  })
  function update() {
    editor.setParty(party.valueAsNumber, seed.value.trim())
  }
  party.oninput = seed.oninput = update
  modal = dialog(ctx, index < 0 ? 'Новый шаблон вылазки' : 'Шаблон вылазки', editor.node, () => {
    check(source === ctx.source, 'Кампания изменилась. Откройте шаблон заново.')
    const next = editor.read()
    ctx.edit('Шаблон вылазки · ' + next.name, s => storeGenerator(s, next, index, added, context))
  }, { cls: 'mk-generators', extra: samples, focus: editor.node.querySelector('[data-gen-field=name]') })
  modal.querySelector('form').noValidate = true
  apply = modal.querySelector('button[type=submit]')
  // The shared field error already explains what to fix. Avoid also
  // emitting the identical message in the outer dialog on submit.
  try { editor.read() } catch { apply.disabled = true }
  modal.addEventListener('close', () => editor.destroy(), { once: true })
}

function operation(ctx, id, name, glyph, run, large = false) {
  const control = large ? button(name, glyph) : mini(name, glyph)
  control.dataset.generatorAction = id
  control.onclick = async () => {
    if (control.disabled) return
    control.disabled = true
    try { await run() }
    catch (error) { ctx.message(error.message || 'Не удалось прочитать шаблон.', true) }
    finally { control.disabled = false }
  }
  return control
}

export function generatorPage(ctx) {
  const { source, api } = ctx
  const library = list(source.campaign.generators)
  const full = library.length >= limit
  if (own(source.campaign, 'generators') && !Array.isArray(source.campaign.generators)) {
    return stack(heading('Шаблоны вылазок'), hint('В исходнике нужен список шаблонов.'),
      button('Исправить исходник', 'code', ctx.sourceJSON))
  }
  const create = presets.map(([id, name, glyph]) => {
    const b = button(name, glyph, () => generatorDialog(ctx, -1, { template: presetGenerator(id) }))
    b.dataset.generatorPreset = id
    b.disabled = full
    return b
  })
  const load = api.importGenerator && operation(ctx, 'import', 'Импорт .npgen', 'open', async () => {
    const incoming = await api.importGenerator(visibleAssets(source))
    if (incoming && source === ctx.source && ctx.state.page === 'campaign' && ctx.state.tab === 'generators')
      generatorDialog(ctx, -1, incoming)
  }, true)
  if (load) load.disabled = full
  const rows = library.map((template, index) => {
    const name = template?.name || 'Шаблон № ' + (index + 1)
    const type = layouts.find(([key]) => key === template?.layout)?.[1] || 'Проверьте планировку'
    const copy = operation(ctx, 'copy', 'Создать копию', 'copy', () => generatorDialog(ctx, -1, { template }))
    copy.disabled = full
    const download = api.exportGenerator && operation(ctx, 'export', 'Экспорт .npgen', 'export', async () => {
      const exported = await api.exportGenerator(generatorFile(source, ctx.inspection, template, ctx.state.boardKey))
      if (exported && ctx.source === source) ctx.message('Шаблон вылазки экспортирован.')
    })
    const remove = operation(ctx, 'delete', 'Удалить шаблон', 'trash', () =>
      confirmEdit(ctx, 'Удалить шаблон?', '«' + name + '» исчезнет из библиотеки кампании. Изображения останутся в проекте.',
        'Удалить', () => ctx.edit('Удалён шаблон · ' + name, s => s.campaign.generators.splice(index, 1))))
    const item = recordRow(name, (template?.id ? template.id + ' · ' : '') + type + ' · Точек ' + (template?.siteCount ?? '—') + ' · Объектов ' +
      (template?.entityCount ?? '—'), 'map', () => generatorDialog(ctx, index), copy, download, remove)
    item.dataset.generatorIndex = index
    item.querySelector('.mk-item').dataset.generatorAction = 'edit'
    return item
  })
  return stack(heading('Шаблоны вылазок', badge(library.length + ' / ' + limit)),
    hint('Возьмите готовый пример или начните с пустой площадки. Все настройки можно менять.'),
    row(create, load),
    full && hint('В библиотеке 24 шаблона. Чтобы добавить новый, освободите место.'),
    (api.importGenerator || api.exportGenerator) && hint('Файл .npgen содержит заметки ведущего. Передавайте его только авторам и ведущим.'),
    section('В этой кампании', rows.length ? rows : hint('Примените первый шаблон, чтобы он стал доступен ведущему в новой партии.')))
}

export function generatorInspector() {
  return stack(heading('Вылазки'), hint('Ведущий выбирает шаблон, героев и код карты. Повторите код с теми же настройками для той же вылазки.'),
    section('Перед игрой', hint('Сохраните проект и запустите пробную партию. Ведущий может менять свою библиотеку за столом. Уже открытая карта и проект при этом сохраняются.')),
    section('Как распределить объекты', hint('Вес задаёт частоту, минимум гарантирует количество. В «Области» закрасьте секторы, где объекту можно появиться. Нулевое значение исключает сектор.')))
}
