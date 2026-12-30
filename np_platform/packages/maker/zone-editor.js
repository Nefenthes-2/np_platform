import { isPortalZone } from '../shared/zone-layers.js'
import { check, copy, entries, get, list, names, own, projectKey, record, set, visibleAssets } from './model.js'
import { palette, validColor } from './landscape.js'
import { previewURL } from './asset-registry.js'
import { terrainOf } from './board.js'
import { materialTile } from './zone-render.js'
import { writeLayer } from './zone-paint.js'
import {
  box, button, dialog, el, heading, hint, input, labeled, mini, pair, row, select, stack, toggle,
} from './ui.js'

function tag(control, key) {
  control.dataset.zoneField = key
  return control
}

export function layerFlags(logic, visual) {
  const effects = toggle('Логическая зона', logic)
  const art = toggle('Визуальная зона', visual)
  tag(effects.control, 'logic')
  tag(art.control, 'visual')
  return { effects, art, node: box('mk-zone-flags', effects.node, art.node) }
}

function textureEditor(ctx, original = {}) {
  const assets = visibleAssets(ctx.source)
  const materials = entries(palette(ctx.source.campaign.scene.map)).filter(([, m]) => record(m))
  const color = tag(input(validColor(original.color) ? original.color : '#42af9b', '', 'color'), 'color')
  const opacity = tag(input(original.opacity ?? 0.5, '', 'number'), 'opacity')
  opacity.min = 0
  opacity.max = 1
  const range = input(opacity.value, '', 'range')
  range.min = 0
  range.max = 1
  range.step = 0.01
  range.value = opacity.value
  range.setAttribute('aria-label', 'Регулятор непрозрачности')
  const selectTexture = tag(select([['', 'Только цвет'],
    ...entries(assets).map(([id, asset]) => ['asset:' + id, (asset?.name || id) + ' · ' + id]),
    ...materials.map(([id, entry]) => ['tile:' + id, 'Материал · ' + (entry.label || id)])],
  original.texture ? 'asset:' + original.texture : ''), 'texture')
  const thumb = box('mk-zone-thumb')
  const caption = hint('')
  const layer = box('mk-zone-sample')
  thumb.append(layer)
  const problem = box('mk-alert')
  let pending, tile
  function updateImage() {
    const value = selectTexture.value
    layer.replaceChildren()
    tile = null
    if (value.startsWith('tile:')) {
      const entry = materials.find(([id]) => id === value.slice(5))?.[1]
      tile = materialTile(entry)
      layer.append(tile)
    } else if (value) {
      const asset = value === 'new' ? pending : get(assets, value.slice(6))
      const url = previewURL(asset)
      if (url) {
        const image = el('img')
        image.alt = ''
        image.onerror = () => { if (image.isConnected) problem.textContent = 'Не удалось прочитать текстуру.' }
        image.src = url
        layer.append(image)
      } else problem.textContent = 'Выберите доступную текстуру.'
    }
  }
  let savedOpacity
  function preview(enabled = true) {
    // Disabled controls also read zero. Keep the author's previous setting
    // only inside this form, including an explicit visual opacity of zero.
    if (!enabled && savedOpacity === undefined) {
      savedOpacity = opacity.value
      opacity.value = range.value = '0'
    } else if (enabled && savedOpacity !== undefined) {
      opacity.value = savedOpacity
      range.value = savedOpacity
      savedOpacity = undefined
    }
    layer.style.backgroundColor = color.value
    const alpha = enabled ? Math.max(0, Math.min(1, Number(opacity.value))) : 0
    layer.style.opacity = String(alpha)
    caption.textContent = enabled ? 'Непрозрачность · ' + Math.round(alpha * 100) + ' %' : 'Без оформления · 0 %'
  }
  const add = button('Из файла', 'image', async () => {
    add.disabled = true
    try {
      const file = await ctx.api.pickImage('background')
      if (!file || !add.isConnected) return
      check(/^image\/(?:png|jpeg|webp|gif)$/.test(file.mime), 'Поддерживаются PNG, JPEG, WebP и GIF.')
      pending = file
      selectTexture.querySelector('[value=new]')?.remove()
      selectTexture.add(new Option(file.name, 'new', false, true))
      selectTexture.onchange()
    } catch (error) { problem.textContent = error.message }
    finally { add.disabled = false }
  })
  add.dataset.maker = 'zone-image'
  selectTexture.onchange = () => { problem.textContent = ''; updateImage() }
  color.oninput = () => preview()
  opacity.oninput = () => { range.value = opacity.value; preview() }
  range.oninput = () => { opacity.value = range.value; preview() }
  updateImage()
  const node = el('fieldset', 'mk-zone-settings', heading('Оформление'),
    pair(labeled('Цвет', color), labeled('Непрозрачность', opacity)), range,
    labeled('Текстура', selectTexture), row(add, hint('Или выберите материал в списке.')), problem)
  return {
    node, sample: box('mk-zone-example', thumb, caption), preview,
    async read() {
      check(!add.disabled, 'Дождитесь загрузки файла.')
      check(opacity.value !== '', 'Укажите непрозрачность от 0 до 1.')
      const visual = { ...original, opacity: Number(opacity.value) }
      if (String(original.color).toLowerCase() !== color.value) visual.color = color.value
      let file
      const value = selectTexture.value
      if (value === 'new' || value.startsWith('tile:')) {
        const texture = value === 'new' ? pending : await ctx.draft.registry.stage({
          mime: 'image/png', data: tile.toDataURL('image/png').split(',')[1],
          name: 'material.png',
        })
        const existing = names(assets).find(id => !assets[id]?.missing && assets[id]?.path === texture.path)
        if (existing) visual.texture = existing
        else {
          let n = 1
          while (own(assets, 'texture_' + n)) n++
          visual.texture = 'texture_' + n
          file = texture
        }
      } else set(visual, 'texture', value ? value.slice(6) : undefined)
      return { visual, file }
    },
  }
}

function propertyEditor(properties) {
  const fields = []
  const rows = stack()
  function append(name = '', initial = 0) {
    const key = tag(input(name, 'сила'), 'property-name')
    const kind = tag(select([['number', 'Число'], ['boolean', 'Да или нет'], ['string', 'Текст']], typeof initial),
      'property-type')
    const holder = box('')
    const record = { key, kind }
    function show() {
      const value = typeof initial === kind.value ? initial : kind.value === 'number' ? 0 : ''
      const field = kind.value === 'boolean' ?
        select([['true', 'Да'], ['false', 'Нет']], String(!!value)) :
        kind.value === 'number' ? input(value, '', 'number') : el('textarea')
      if (kind.value === 'string') { field.rows = 1; field.value = value }
      record.value = tag(field, 'property-value')
      holder.replaceChildren(labeled('Значение', field))
    }
    kind.onchange = show
    show()
    const node = box('mk-zone-prop', labeled('Свойство', key), labeled('Тип значения', kind), holder,
      mini('Убрать свойство', 'trash', () => {
        fields.splice(fields.indexOf(record), 1)
        node.remove()
      }))
    fields.push(record)
    rows.append(node)
    return key
  }
  for (const [key, value] of entries(properties)) append(key, value)
  const add = button('Добавить свойство', 'plus', () => append().focus())
  add.dataset.maker = 'add-zone-property'
  return {
    node: stack(heading('Параметры слоя', add), rows, hint('В триггере зоны функция zoneValue("сила", 0) читает параметр «сила». Если его нет, используется 0.')),
    read() {
      const values = {}
      for (const { key, kind, value } of fields) {
        const name = projectKey(key.value)
        check(!own(values, name), 'Свойство «' + name + '» повторяется.')
        if (kind.value === 'number') check(value.value !== '' && Number.isFinite(value.valueAsNumber), 'Укажите число для «' + name + '».')
        set(values, name, kind.value === 'number' ? value.valueAsNumber : kind.value === 'boolean' ? value.value === 'true' : value.value)
      }
      if (fields.length || properties && !names(properties).length) return values
    },
  }
}

function logicEditor(ctx, original = {}) {
  const pass = tag(select([['', 'Как под слоем'], ['yes', 'Разрешить'], ['no', 'Запретить']],
    original.passable == null ? '' : original.passable ? 'yes' : 'no'), 'passable')
  const cost = tag(input(original.cost, 'Как под слоем', 'number'), 'cost')
  cost.min = 1
  cost.step = 1
  const visibility = tag(select([
    ['', 'Как под слоем'], ['auto', 'Обычный обзор'], ['show', 'Открыть'], ['hide', 'Скрыть'],
  ], original.visibility || ''), 'visibility')
  const portal = toggle('Портал', original.portal)
  tag(portal.control, 'portal')
  const note = hint('')
  function update() {
    cost.disabled = pass.value === 'no'
    note.textContent = portal.value && !original.portal ? 'После применения откроется граф для настройки перехода.' :
      pass.value === 'no' ? 'Пока проход закрыт, цена не действует.' :
        'Пустые поля сохраняют значения нижних слоёв.'
  }
  pass.onchange = update
  portal.control.onchange = update
  update()
  const node = el('fieldset', 'mk-zone-settings', heading('Правила клетки'),
    pair(labeled('Проход', pass), labeled('Цена шага', cost)), labeled('Обзор игроков', visibility), portal.node, note)
  const events = []
  const suggestions = new Set()
  for (const [, type] of entries(ctx.inspection?.schema?.types || ctx.source.rules.types)) {
    for (const owner of [type, ...Object.values(type?.statuses || {})]) {
      for (const trigger of Object.values(owner?.triggers || {}))
        if (trigger?.event) suggestions.add(trigger.event)
    }
  }
  const options = el('datalist', '', [...suggestions].map(name => new Option(name, name)))
  options.id = 'mk-layer-events'
  for (const [phase, label] of [['enter', 'При входе'], ['leave', 'При выходе'], ['stay', 'После шага внутри'], ['turn', 'В начале хода']]) {
    const field = tag(input(get(original.events, phase), 'Без события'), phase)
    field.setAttribute('list', options.id)
    events.push({ phase, field, node: labeled(label, field) })
  }
  const properties = propertyEditor(original.properties)
  const details = el('fieldset', 'mk-zone-settings', heading('События NP Script'), options,
    pair(events.slice(0, 2).map(e => e.node)), pair(events.slice(2).map(e => e.node)),
    hint('Укажите имена событий в триггерах фигур. В обработчике доступны event.value.zone и event.value.label.'),
    properties.node)
  return {
    node, details,
    read() {
      const logic = copy(original)
      set(logic, 'passable', pass.value ? pass.value === 'yes' : undefined)
      set(logic, 'cost', cost.value === '' ? undefined : Number(cost.value))
      set(logic, 'visibility', visibility.value || undefined)
      set(logic, 'portal', portal.value || undefined)
      const triggers = { ...original.events }
      for (const { phase, field } of events) set(triggers, phase, field.value.trim() || undefined)
      set(logic, 'events', names(triggers).length || original.events && !names(original.events).length ? triggers : undefined)
      set(logic, 'properties', properties.read())
      return logic
    },
  }
}

export function editLayer(ctx, index, error, openGraph) {
  const { source, inspection } = ctx
  const scene = source.campaign.scene
  const zone = scene.zones[index]
  const label = tag(input(zone.label), 'label')
  const id = tag(input(zone.id), 'id')
  const hidden = toggle('Скрыть от игроков', zone.hidden)
  tag(hidden.control, 'hidden')
  const { effects, art, node: flags } = layerFlags(zone.logic, zone.visual)
  const logical = logicEditor(ctx, zone.logic)
  const visual = textureEditor(ctx, zone.visual)
  const warning = hint('')
  const settings = box('mk-zone-parts', logical.node, visual.node)
  const rows = terrainOf(source, inspection)
  const used = new Set()
  const valid = list(zone.cells).filter(p => {
    if (!Number.isSafeInteger(p?.x) || !Number.isSafeInteger(p?.y) || rows?.[p.y]?.[p.x] == null) return false
    const key = p.x + ',' + p.y
    if (used.has(key)) return false
    used.add(key)
    return true
  })
  const cleanup = valid.length > 0 && valid.length < list(zone.cells).length &&
    toggle('Убрать недопустимые клетки · ' + (zone.cells.length - valid.length))
  const body = stack(error && box('mk-alert', error.message),
    pair(labeled('Название зоны', label), labeled('ID зоны', id)), row(flags, hidden.node), warning,
    visual.sample, settings, logical.details, cleanup?.node,
    hint('Если измените ID, проверьте его упоминания в формулах inZone(). Связи графа обновятся автоматически.'))
  function update() {
    logical.node.hidden = logical.node.disabled = logical.details.hidden = logical.details.disabled = !effects.value
    visual.node.hidden = visual.node.disabled = !art.value
    visual.preview(art.value)
    warning.textContent = !art.value && !effects.value ? 'Включите логику или оформление зоны.' :
      hidden.value ? 'Оформление и портал скрыты. Цена, проходимость и события продолжают действовать.' :
      !effects.value && zone.logic ? 'При применении логические настройки этой зоны будут удалены.' :
      !art.value && zone.visual ? 'При применении оформление этой зоны будет удалено.' : ''
    warning.hidden = !warning.textContent
  }
  for (const item of [hidden, effects, art]) item.control.onchange = update
  update()
  const modal = dialog(ctx, 'Свойства зоны', body, async () => {
    check(effects.value || art.value, 'Включите логику или оформление зоны.')
    const next = { ...zone, label: label.value, id: projectKey(id.value) }
    if (cleanup?.value) next.cells = valid
    set(next, 'hidden', hidden.value ? true : zone.hidden === false ? false : undefined)
    set(next, 'logic', effects.value ? logical.read() : undefined)
    const result = art.value ? await visual.read() : {}
    if (!modal.open) return false
    set(next, 'visual', result.visual)
    check(ctx.source === source, 'Карта изменилась. Откройте настройки заново.')
    ctx.edit('Настроена зона · ' + next.label, draft => {
      if (result.file) set(draft.assets ??= {}, next.visual.texture, result.file)
      writeLayer(draft.campaign.scene, index, next, rows, visibleAssets(draft))
    }, { zoneIndex: index, zonePattern: null })
    if (!isPortalZone(zone) && isPortalZone(next)) {
      modal.close()
      openGraph(ctx, next.id)
    }
  }, { cls: 'mk-wide mk-layer-form', focus: label })
  return modal
}
