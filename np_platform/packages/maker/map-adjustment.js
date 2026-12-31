import { boardPatch } from './atlas.js'
import { rectangular, terrainOf, verifyPositions } from './board.js'
import { calibrate, changeNotes, resizeSummary } from './calibration-panel.js'
import { decodeBackdrop } from './calibration-stage.js'
import { paintResult } from './calibration-paint.js'
import { mapBasis, planResize, writeResize } from './map-resize.js'
import { word as w } from './map-words.js'
import { check, copy } from './model.js'
import { box, button, el, hint, row, stack, toggle } from './ui.js'

export function mapAdjustment(ctx, fields) {
  const { shape, background, width, height, input } = fields
  const world = ctx.world || ctx
  const { source, inspection } = world
  const key = ctx.world ? ctx.state.boardKey : null
  const basis = mapBasis(source, inspection, key)
  const map = ctx.source.campaign.scene.map
  const policy = source.rules.grid ?? 'square'
  let modal, loaded, current, generation = 0, opening = false
  const preview = el('canvas')
  preview.width = 460
  preview.height = 226
  const title = el('strong')
  const note = hint('')
  const invalid = box('mk-alert')
  const review = box('mk-fit-preview', preview, stack(title, note))
  const reposition = toggle(w('Пересчитать позиции и зоны', 'Reposition pieces and zones'), true)
  reposition.control.dataset.maker = 'map-reposition'
  const numbers = toggle(w('Пересчитать числовые слои', 'Resize numeric layers'), true)
  numbers.control.dataset.maker = 'map-resize-numbers'
  const choices = stack(reposition.node, numbers.node)
  const align = button(w('Подогнать сетку', 'Align grid'), 'frame', open)
  align.dataset.maker = 'align-grid'
  const summary = hint('')
  const node = stack(row(align, summary), choices, review, invalid)
  node.setAttribute('translate', 'no')

  function parameters() {
    return { width: width.valueAsNumber, height: height.valueAsNumber, grid: shape.value,
      reposition: reposition.value, numbers: numbers.value }
  }
  function transform() {
    return map?.background === background.id ? map?.backgroundFit : undefined
  }
  function base() {
    const { useTarget, ref } = input()
    if (!useTarget) {
      // The new destination for prices may itself be one of the old auxiliary layers.
      const numbers = basis.numbers.filter(layer => ref && layer.id === ref.id && layer.field !== ref.field)
      return { ...basis, numbers }
    }
    const target = terrainOf(ctx.source, inspection, { terrain: ref })
    return { ...basis, numbers: [], replacement: rectangular(target) ? target : [] }
  }
  function update() {
    const settings = parameters()
    const changed = settings.width !== basis.width || settings.height !== basis.height
    const resize = !!basis.height && changed
    const view = resize || basis.height && settings.grid !== basis.grid
    const ticket = ++generation
    summary.textContent = transform() ? w('Привязка сохранена', 'Alignment saved') :
      background.id ? w('По рисунку или вручную', 'Measure or adjust manually') :
        w('Предпросмотр размера', 'Preview dimensions')
    invalid.textContent = ''
    review.hidden = !view
    choices.hidden = !resize
    current = null
    if (!view) return
    try {
      const start = base()
      numbers.node.hidden = !start.numbers.length
      const plan = planResize(start, settings)
      title.textContent = resizeSummary(plan, basis)
      const notes = changeNotes(plan)
      note.textContent = notes.slice(0, 3).join(' · ')
      note.dataset.npHint = notes.join('\n')
      current = plan
      const asset = background.asset
      paintResult(preview, plan, loaded?.asset === asset ? loaded?.image : null, transform())
      if (asset && loaded?.asset !== asset) decodeBackdrop(asset).then(image => {
        if (generation !== ticket || !modal?.open) return
        loaded = { asset, image }
        paintResult(preview, plan, image, transform())
      }).catch(e => { if (generation === ticket) invalid.textContent = e.message })
    } catch (e) {
      review.hidden = true
      invalid.textContent = e.message
    }
  }

  async function apply(plan, fit, live) {
    check(source === world.source && live(), w('Карта изменилась. Откройте настройки снова.',
      'The board changed. Open the settings again.'))
    const candidate = { ...source, campaign: copy(source.campaign), rules: { ...source.rules } }
    if (source.assets) candidate.assets = { ...source.assets }
    const params = input()
    writeResize(candidate, inspection, key, plan, { ...params, background, fit, expandPolicy: true })
    const checked = await world.api.inspect(candidate)
    if (!live() || source !== world.source || !ctx.root.isConnected) return false
    check(checked?.errors?.length === 0, checked?.errors?.[0]?.message || w('Проверьте карту.', 'Check the board.'))
    verifyPositions(checked, params, plan.pieces)
    const patch = { ...boardPatch(ctx.state, key), page: 'map', tool: 'select', visionId: null,
      camera: {}, mapFocus: null, id: null, cursor: null, multiple: false }
    world.edit(w('Подгонка сетки', 'Grid alignment') + ' · ' + plan.width + ' × ' + plan.height, draft => {
      draft.campaign = candidate.campaign
      draft.rules = candidate.rules
      if (candidate.assets) draft.assets = candidate.assets
    }, patch, checked)
    return true
  }
  async function open() {
    if (!modal.open || opening) return
    try {
      align.disabled = opening = true
      const settings = parameters()
      const valid = Number.isSafeInteger(settings.width) && settings.width > 0 &&
        Number.isSafeInteger(settings.height) && settings.height > 0
      if (!valid) { settings.width = basis.width || 8; settings.height = basis.height || 5 }
      await calibrate(ctx, { parent: modal, basis: base(), ...settings, policy, asset: background.asset,
        existing: transform(), locked: width.readOnly, apply })
    } catch (e) {
      invalid.textContent = e.message
    } finally { align.disabled = opening = false }
  }

  function mount(dialog) {
    modal = dialog
    width.oninput = height.oninput = update
    for (const field of [reposition.control, numbers.control, shape.control, background.control])
      field.addEventListener('change', update)
    background.onPick = () => { update(); return open() }
    update()
  }
  return { node, mount, update, open,
    get previewing() {
      return !!basis.height && (width.valueAsNumber !== basis.width || height.valueAsNumber !== basis.height)
    },
    async commit() {
      check(current && !invalid.textContent, invalid.textContent || w('Проверьте размер.', 'Check the size.'))
      const token = generation
      return apply(current, transform(), () => modal.open && generation === token)
    } }
}
