import { t } from '../locale.js'
import { box, el, input, optionFinder, select, span } from './widgets.js'
import { materialPrice, materialsOf, paintOptions, toolsOf } from './world-tools.js'
import { pinLimit, presetOf, samePreset } from './palette-preferences.js'

const hint = text => el('p', 'rn-world-hint', text)
const line = (...children) => box('rn-world-line', ...children)

function shapeNames() {
  return { free: t('Кисть'), line: t('Линия'), rect: t('Рамка'), area: t('Область') }
}

function materialName(view, code) {
  // Translate only the engine's built-in palette. The author's legend can
  // use the very same codes and labels and must remain intact.
  if (Object.hasOwn(toolsOf(view).materialCosts ?? {}, code)) {
    const title = { f: t('Пол'), x: t('Стена'), g: t('Трава'), p: t('Дорога'),
      h: t('Подлесок'), w: t('Глубокая вода'), v: t('Брод'), b: t('Мост') }[code]
    if (title) return title
  }
  return materialsOf(view)[code]?.label || code
}

function fogNames() {
  return { hide: t('Скрыть клетки'), show: t('Раскрыть клетки'), auto: t('Авто') }
}

export function brushName(view, { shape, material, cost, radius, visibility }, preset = false) {
  if (visibility) return fogNames()[visibility]
  const price = cost ?? materialPrice(view, material)
  return [shape !== 'free' && shapeNames()[shape], material !== undefined && materialName(view, material),
    price !== undefined && t('Цена {n}', { n: price }), preset && radius > 0 && t('Радиус {n}', { n: radius })]
    .filter(Boolean).join(' · ')
}

function choice(tool, id, key, label, active, pick, glyph) {
  const b = tool(id, label, pick, glyph, label)
  b.dataset.id = key
  b.setAttribute('aria-pressed', String(active))
  return b
}

export function terrainPanel({ body, view, draft, shape, tool, control, availability, message, redraw,
  brushFooter, arm, prefs, saveSettings, background }) {
  const materials = materialsOf(view)
  const entries = Object.entries(materials)
  const tools = toolsOf(view)
  const brushes = prefs.pins.brushes
  const editingShape = shape !== 'free'
  const costOf = () => draft.changeCost ? (draft.cost.trim() ? Number(draft.cost) : NaN) : undefined
  const current = () => ({ cost: costOf(), material: draft.material, kind: materials[draft.material]?.kind,
    radius: draft.radius, shape })
  function update(patch) {
    Object.assign(draft, patch)
    message('')
    redraw()
  }
  function start(brush) {
    const options = paintOptions(view, brush.cost, brush.material)
    if (brush.material !== undefined && brush.kind !== materials[brush.material]?.kind)
      throw Error(t('Покрытие недоступно на этой карте.'))
    arm({ mode: 'paint', ...options, shape: brush.shape, radius: brush.radius })
  }

  const zones = view.map.zones
  const canPaint = entries.length || tools.canPaintCost
  if (zones?.length && canPaint) {
    body.append(box('rn-world-segments',
      choice(tool, 'terrain', 'terrain', t('Покрытие'), !draft.zones, () => update({ zones: false }), 'paint'),
      choice(tool, 'zones', 'zones', t('Зоны'), draft.zones, () => update({ zones: true }), 'map')))
  }

  if (editingShape) {
    const names = shapeNames()
    const choices = ['line', 'rect', 'area'].map(key =>
      choice(tool, 'shape', key, names[key], key === shape, () => update({ shape: key }), key))
    body.append(box('rn-world-shapes', ...choices), hint(shape === 'line' ?
      t('Протяните линию между двумя клетками.') : shape === 'rect' ?
        t('Отметьте два угла прямоугольника. Изменится только контур.') :
        t('Протяните от угла до угла, чтобы заполнить прямоугольник.')))
  }

  if (zones?.length && (draft.zones || !canPaint)) {
    const current = zones.find(layer => layer.id === draft.zone) ?? zones[0]
    draft.zone = current.id
    const names = zones.map(zone => [zone.id, [zone.label, zone.label !== zone.id && zone.id,
      zone.hidden && t('Скрыта')].filter(Boolean).join(' · ')])
    const target = control('zone', t('Зона'), select(names, current.id), zone => update({ zone }))
    const label = current.portal ? t('Портал') : t('Зона')
    const info = [label, t('Клеток · {n}', { n: current.cells.length }), current.hidden && t('Скрыта')].filter(Boolean)
    body.append(optionFinder(target, 'zone', label, el('label', 'rn-world-field', span('', info.join(' · ')), target)),
      hint(current.label), box('rn-world-segments',
        choice(tool, 'zone-add', 'add', t('Добавить'), !draft.eraseZone, () => update({ eraseZone: false }), 'plus'),
        choice(tool, 'zone-erase', 'erase', t('Стереть'), draft.eraseZone, () => update({ eraseZone: true }), 'erase')),
      hint(draft.eraseZone ? t('Сотрите часть зоны. Оставьте хотя бы одну клетку.') :
        t('Добавьте клетки к зоне. Перекрытия с другими зонами сохранятся.')))
    brushFooter(() => arm({ mode: 'zone', id: current.id, erase: !!draft.eraseZone, shape }))
    return
  }

  if (brushes.length) {
    const pins = box('rn-world-presets')
    for (const [i, brush] of brushes.entries()) {
      if ((brush.shape !== 'free') !== editingShape) continue
      const valid = (brush.cost === undefined || tools.canPaintCost) &&
        (brush.material === undefined || materials[brush.material]?.kind === brush.kind)
      const title = valid ? brushName(view, brush, true) : t('Недоступно · {code}', { code: brush.material ?? brush.cost })
      const use = tool('use-brush', title, () => {
        Object.assign(draft, { radius: brush.radius, material: brush.material, changeCost: brush.cost !== undefined,
          cost: String(brush.cost ?? 1), ...(editingShape && { shape: brush.shape }) })
        start(brush)
      }, brush.shape === 'free' ? 'paint' : brush.shape, title, 'rn-flat')
      availability(use, !valid && t('Эта кисть недоступна на текущей карте.'))
      const remove = tool('unpin-brush', t('Открепить {name}', { name: title }), () => {
        brushes.splice(i, 1)
        saveSettings(prefs.savePins())
        redraw()
      }, 'star', '', 'rn-flat')
      use.dataset.id = remove.dataset.id = String(i)
      remove.setAttribute('aria-pressed', 'true')
      pins.append(box('rn-world-candidate', use, remove))
    }
    if (pins.childElementCount) body.append(pins)
  }

  if (entries.length) {
    const reset = tool('keep-material', t('Не менять'), () => update({ material: undefined, showPrice: true }),
      null, t('Не менять'), 'rn-flat')
    reset.setAttribute('aria-pressed', String(draft.material === undefined))
    const tiles = box('rn-world-materials')
    body.append(line(span('rn-world-label', t('Покрытие')), reset), tiles)
    for (const [code, material] of entries) {
      const name = materialName(view, code)
      const price = materialPrice(view, code)
      const title = [name, code, price !== undefined && t('Цена {n}', { n: price })].filter(Boolean).join(' · ')
      const b = tool('material', title, () => update({ material: code }), 'land-' + material.kind, name)
      b.dataset.id = code
      b.setAttribute('aria-pressed', String(draft.material === code))
      if (/^#[0-9a-f]{6}$/i.test(material.color)) b.style.setProperty('--swatch', material.color)
      tiles.append(b)
    }
  }
  const pin = tool('pin-brush', t('Закрепить кисть'), () => {
    const brush = presetOf(current())
    try { paintOptions(view, costOf(), draft.material) }
    catch (error) { return message(error.message, true) }
    if (!brush) return message(t('Проверьте параметры кисти.'), true)
    const index = brushes.findIndex(row => samePreset(row, brush))
    if (index >= 0) brushes.splice(index, 1)
    else if (brushes.length < pinLimit) brushes.unshift(brush)
    else return message(t('Уже закреплено {n}. Снимите одну звезду.', { n: pinLimit }), true)
    saveSettings(prefs.savePins())
    redraw()
  }, 'star')
  function refreshPin() {
    const pinned = brushes.some(row => samePreset(row, current()))
    const label = pinned ? t('Открепить кисть') : t('Закрепить кисть')
    pin.setAttribute('aria-pressed', String(pinned))
    pin.dataset.npHint = label
    pin.setAttribute('aria-label', label)
  }
  refreshPin()

  if (tools.canPaintCost) {
    const enabled = control('change-cost', t('Цена шага'), input('', 'checkbox'), () => {
      draft.changeCost = enabled.checked
      if (!draft.changeCost) draft.cost = String(materialPrice(view, draft.material) ?? 1)
      refreshPrice()
      refreshPin()
      message('')
      if (draft.changeCost) cost.focus()
    })
    enabled.checked = draft.changeCost
    const cost = control('cost', t('Цена шага'), input(draft.cost, 'number'), value => {
      draft.cost = value
      refreshPin()
      message('')
    }, 'input')
    cost.min = '0'
    cost.step = 'any'
    const help = hint('')
    const summary = el('summary')
    summary.dataset.world = 'price-settings'
    function refreshPrice() {
      const price = materialPrice(view, draft.material)
      availability(cost, !draft.changeCost && t('Включите «Цена шага», чтобы изменить стоимость.'))
      if (!draft.changeCost) {
        cost.value = price === undefined ? '' : String(price)
        if (price !== undefined) draft.cost = cost.value
        cost.placeholder = '—'
      } else cost.value = draft.cost
      summary.textContent = draft.changeCost ? t('Своя цена шага') :
        price === undefined ? t('Цена шага') : t('Цена шага · {n}', { n: price })
      help.textContent = draft.changeCost ? t('Ноль закрывает проход. Указанная цена важнее покрытия.') :
        price === 0 ? t('Это покрытие закрывает проход.') :
          price !== undefined ? t('Цена берётся из покрытия. Поставьте галочку, чтобы задать свою.') :
            t('Ноль закрывает проход. Покрытие само по себе цену не меняет.')
    }
    refreshPrice()
    // Standard wall and floor tiles already set the movement price. For
    // authored legends make both shortcuts explicit, even without wall art.
    if (!tools.materialCosts) {
      const wall = entries.find(([, row]) => row.kind === 'wall')?.[0]
      const floor = entries.find(([, row]) => row.kind === 'floor')?.[0]
      const block = tool('wall', t('Стена · цена 0'), () => update({ material: wall, changeCost: true, cost: '0' }),
        'wall', t('Стена'))
      const pass = tool('pass', t('Проход · цена 1'), () => update({ material: floor, changeCost: true, cost: '1' }),
        'route', t('Проход'))
      body.append(box('rn-world-segments', block, pass))
    }
    const row = box('rn-world-cost', el('label', '', enabled, t('Цена шага')), cost)
    if (tools.materialCosts) {
      const details = el('details', 'rn-world-price', summary, row, help)
      details.open = draft.showPrice ?? draft.changeCost
      details.addEventListener('toggle', () => { if (details.isConnected) draft.showPrice = details.open })
      body.append(details)
    } else body.append(row, help)
  } else body.append(hint(t('Эта карта не поддерживает изменение цены.')))
  brushFooter(() => start(current()), t('Включить кисть'), refreshPin, pin)
  if (background && !editingShape) body.append(background)
}

export function visibilityPanel({ body, view, draft, tool, arm, redraw, brushFooter, message, operations }) {
  function choose(patch) {
    Object.assign(draft, patch)
    message('')
    redraw()
  }
  body.append(box('rn-world-segments',
    choice(tool, 'visibility-pieces', 'pieces', t('Фигуры'), !draft.cells, () => choose({ cells: false }), 'group'),
    choice(tool, 'visibility-cells', 'cells', t('Туман'), draft.cells, () => choose({ cells: true }), 'map')))
  if (!draft.cells) return operations()
  const labels = fogNames()
  const icons = { hide: 'blind', show: 'eye', auto: 'load' }
  const options = box('rn-world-choices')
  for (const [key, name] of Object.entries(labels))
    options.append(choice(tool, 'fog', key, name, key === draft.sight, () => choose({ sight: key }), icons[key]))
  body.append(options, hint(draft.sight === 'auto' ? t('Вернуть обычную видимость по правилам карты.') :
    draft.sight === 'hide' ? t('Клетки будут закрыты туманом для игроков, пока вы не вернёте «Авто».') :
      t('Клетки станут видны всем игрокам. Права на объекты сохраняются.')))
  brushFooter(() => {
    const options = paintOptions(view, undefined, undefined, draft.sight)
    arm({ mode: 'paint', ...options })
  })
}
