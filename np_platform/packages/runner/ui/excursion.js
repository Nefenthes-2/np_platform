import { generateLocation, presetGenerator } from '../../engine/wilderness.js'
import { boardOutline } from './terrain.js'
import { gridSize, cellCenter, hexHeight } from '../../engine/grid.js'
import { box, button, el, head, input, label, note, select, span } from './widgets.js'

const grids = [['square', 'Квадраты'], ['hex', 'Шестиугольники']]
const biomes = [['forest', 'Лес'], ['ruins', 'Руины'], ['cave', 'Пещера']]
const sizes = [['small', '17 × 11'], ['medium', '27 × 17'], ['large', '41 × 25']]
const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, '0').toUpperCase()
const check = (text, control) => el('label', 'rn-trip-check', control, span('', text))

const active = (view, id) => !!view.assignments?.[id] && !view.pending?.includes(id)
const identity = name => name.trim().toLowerCase()
const fileNote = 'Файл .npgen включает заметки ведущего.'
const layouts = { river: 'Река', rooms: 'Комнаты', tunnels: 'Тоннели', open: 'Открытая местность' }

function control(id, text, glyph, click, cls = '') {
  const b = button(text, glyph, click, cls)
  b.dataset.trip = id
  return b
}

// The home roster can contain heroes who were left behind at the start of
// the current trip. Their names and availability come from the GM catalog.
export function tripActors(view, home) {
  if (home) return home.map(actor => view.roster.includes(actor.id)
    ? { ...actor, assigned: active(view, actor.id) } : actor)
  return view.roster.map(id => view.entities[id]).filter(e => e && !e.hidden && (!view.map || e.position))
    .map(({ id, label }) => ({ id, label, assigned: active(view, id) }))
}

export function tripSelection(actors, previous) {
  if (previous) return previous.filter(id => actors.some(actor => actor.id === id))
  const assigned = actors.filter(actor => actor.assigned)
  return (assigned.length ? assigned.slice(0, 8) : actors.slice(0, 2)).map(actor => actor.id)
}

export function templateName(name, templates) {
  const used = new Set(templates.map(t => identity(t.name)))
  if (!used.has(identity(name))) return name
  for (let n = 2; ; n++) {
    const suffix = ' · ' + n
    const base = name.slice(0, 80 - suffix.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd()
    if (!used.has(identity(base + suffix))) return base + suffix
  }
}

// Only include files picked or imported for this draft. Unused images,
// source portraits and the rest of the GM catalog stay off the wire.
export function tripImages(template, additions) {
  const ids = new Set([...template.backgrounds.map(b => b.asset), ...template.entities.map(e => e.portrait)])
  return Object.fromEntries(Object.entries(additions).filter(([id]) => ids.has(id)))
}

export function withTemplate(templates, template, index = -1) {
  if (index < 0 && templates.length >= 24) throw Error('В библиотеке уже 24 шаблона. Удалите один или сохраните этот в файл.')
  if (templates.some((t, i) => i !== index && identity(t.name) === identity(template.name)))
    throw Error('Шаблон с таким именем уже есть. Укажите другое имя.')
  const list = templates.slice()
  list[index < 0 ? list.length : index] = template
  return list
}

// A failed optimistic write may coincide with another edit removing an
// illustration. Keep only the draft's referenced files, with new keys if
// a different picture now occupies a previously valid id.
export function recoverTripDraft(template, images, next) {
  const copy = structuredClone(template)
  copy.name = templateName(copy.name, next.templates)
  const files = new Map()
  for (const [id, file] of Object.entries(tripImages(copy, images))) {
    const existing = Object.hasOwn(next.assets, id) && next.assets[id]
    if (!existing) files.set(id, file)
    else if (existing.data !== file.data || existing.mime !== file.mime) {
      let key
      do { key = 'image-' + randomSeed() + randomSeed() }
      while (Object.hasOwn(next.assets, key) || Object.hasOwn(images, key) || files.has(key))
      for (const row of copy.backgrounds) if (row.asset === id) row.asset = key
      for (const row of copy.entities) if (row.portrait === id) row.portrait = key
      files.set(key, file)
    }
  }
  return { template: copy, images: Object.fromEntries(files) }
}

export function templateOptions(template, context, seed, actors) {
  const grid = template.grid === 'auto' ? context.grid : template.grid
  if (context.policy !== 'both' && grid !== context.policy) throw Error('Эта сетка недоступна по правилам кампании.')
  return { template, grid, seed: seed.trim(), actors }
}

const objectTag = index => 'АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШ'[index]

// The preview and the host use the same generator and grid coordinates.
// There is no canvas on the wire, and previewing never touches the session.
function paint(canvas, map, area, art) {
  const { rows, legend } = area.landscape
  const size = 40, hex = map.grid === 'hex'
  const { width, height } = gridSize(map, rows[0].length, rows.length, size)
  canvas.width = Math.ceil(width)
  canvas.height = Math.ceil(height)
  const ctx = canvas.getContext('2d')
  const h = size * hexHeight / 2
  for (let y = 0; y < rows.length; y++) {
    for (let x = 0; x < rows[y].length; x++) {
      const p = cellCenter(map, { x, y }, size)
      ctx.fillStyle = legend[rows[y][x]].color
      ctx.beginPath()
      if (hex) {
        for (const [dx, dy] of [[0,-1],[.5,-.5],[.5,.5],[0,1],[-.5,.5],[-.5,-.5]])
          ctx.lineTo(p.x + dx * size, p.y + dy * h)
        ctx.closePath()
      } else ctx.rect(p.x - 20, p.y - 20, size, size)
      if (art) ctx.globalAlpha = area.terrain[y][x] ? .13 : .64
      ctx.fill()
      ctx.globalAlpha = 1
      ctx.strokeStyle = '#061d2260'
      ctx.stroke()
    }
  }
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = 'bold 34px sans-serif'
  for (const [i, site] of area.sites.entries()) {
    const { x, y } = cellCenter(map, site, size)
    ctx.beginPath()
    ctx.arc(x, y, 23, 0, Math.PI * 2)
    ctx.fillStyle = '#172423'
    ctx.fill()
    ctx.strokeStyle = '#ffd588'
    ctx.lineWidth = 3
    ctx.stroke()
    ctx.fillStyle = '#ffeabb'
    ctx.fillText(String(i + 1), x, y + 2)
  }
  for (const [i, spawn] of (area.spawns ?? []).entries()) {
    const p = cellCenter(map, spawn, size)
    ctx.fillStyle = '#442522'
    ctx.strokeStyle = '#ff9f91'
    ctx.fillRect(p.x - 19, p.y - 19, 38, 38)
    ctx.lineWidth = 3
    ctx.strokeRect(p.x - 19, p.y - 19, 38, 38)
    ctx.fillStyle = '#ffe4df'
    ctx.fillText(objectTag(i), p.x, p.y + 2)
  }
  for (const start of area.starts) {
    const p = cellCenter(map, start, size)
    ctx.fillStyle = '#afffe5'
    ctx.strokeStyle = '#0a2423'
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.arc(p.x, p.y, 14, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }
  canvas.setAttribute('aria-label', area.title + '. Стартовых клеток · ' + area.starts.length +
    '. Места · ' + area.sites.length + '. Объекты · ' + (area.spawns?.length ?? 0))
}

function imageSource(asset) {
  if (typeof asset === 'string' && /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(asset)) return asset
  if (asset && typeof asset.data === 'string' && /^image\/(?:png|jpeg|webp|gif)$/i.test(asset.mime) && /^[a-z0-9+/=\s]+$/i.test(asset.data))
    return 'data:' + asset.mime + ';base64,' + asset.data.replace(/\s/g, '')
}

function describe(area, template) {
  function item(feature, tag, isObject = false) {
    const { x, y } = feature
    const source = isObject ? template?.entities[feature.index] : feature
    const secret = feature.secret ?? source?.secret
    return box(isObject ? 'rn-trip-object' : 'rn-trip-site', span('rn-trip-index', tag),
      box('', el('strong', '', feature.label ?? source?.label), span('rn-muted', ' · ' + x + ', ' + y),
        secret && note(secret)))
  }
  const sites = area.sites.map((site, i) => item(site, String(i + 1)))
  const objects = (area.spawns ?? []).map((spawn, i) => item(spawn, objectTag(i), true))
  return [...sites, ...objects]
}

function mapPreview() {
  const canvas = el('canvas', 'rn-trip-canvas')
  const name = head('')
  const summary = span('rn-muted')
  const node = box('rn-trip-preview', name, canvas, summary)
  let lastImage, backdrop, shape
  function draw(options, area, asset) {
    name.textContent = area.title
    // Parsing the same multi-megabyte data URL on every keystroke is
    // expensive. Only change the actual image when the weighted pick changes.
    if (asset !== lastImage) {
      lastImage = asset
      backdrop = imageSource(asset)
      if (backdrop) canvas.style.backgroundImage = 'url("' + backdrop + '")'
      else canvas.style.removeProperty('background-image')
    }
    const key = [options.grid, area.terrain.length, area.terrain[0].length, !!backdrop].join('/')
    if (shape !== key) {
      shape = key
      canvas.style.clipPath = backdrop ? boardOutline({ grid: options.grid, tiles: area.terrain }) : ''
    }
    paint(canvas, options, area, !!backdrop)
    summary.textContent = ['Бирюзовым отмечен старт', area.sites.length && 'цифрами места',
      area.spawns?.length && 'буквами объекты'].filter(Boolean).join(', ') + '.'
    canvas.hidden = false
  }
  function clear() {
    name.textContent = 'Предпросмотр'
    canvas.hidden = true
    summary.textContent = ''
  }
  return { node, draw, clear }
}

// Keep one dialog for the entire workflow. A new status should never
// rebuild the editor, close the preview or take focus away from a field.
export function showExcursion({ show, dispatch, status, back, generators }) {
  const { view, excursion, gridPolicy = 'square' } = status()
  if (view?.role !== 'gm') return
  const sessionId = view.sessionId
  const tab = (id, text, glyph) => control(id, text, glyph, () => navigate(id))
  const tabs = box('rn-trip-tabs', excursion && tab('live', 'Текущая вылазка', 'map'),
    tab('quick', 'Быстрый старт', 'compass'), tab('library', 'Шаблоны стола', 'book'))
  tabs.hidden = !generators
  const content = box('rn-trip-content')
  const feedback = box('rn-trip-feedback')
  feedback.setAttribute('role', 'status')
  const footer = box('rn-trip-actions')
  const shell = box('rn-trip-shell', tabs, content, feedback, footer)
  const seed = input(excursion?.options.seed ?? randomSeed())
  seed.setAttribute('aria-label', 'Код карты')
  seed.maxLength = 64
  seed.spellcheck = false
  const reroll = button('', 'dice', () => {
    seed.value = randomSeed()
    refresh()
  }, '', 'Другой вариант')
  reroll.dataset.runner = 'reroll'
  const glance = control('preview', 'Карта', 'eye', () => {
    const target = content.querySelector('.rn-trip-preview')
    target.tabIndex = -1
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'start' })
  }, 'rn-trip-glance')
  const code = box('rn-form-row rn-trip-code', label('Код карты', seed), reroll, glance)
  const people = box('rn-trip-people')
  const party = new Map()
  const heading = span('rn-trip-count')
  const group = box('rn-trip-group', heading, people)
  const invited = () => [...party].filter(([, field]) => field.checked).map(([id]) => id)
  let catalog, selected = 0, page, lastParty, refresh = () => {}
  let busy = false, editor, prompt
  let quick = excursion?.options.biome ? { ...excursion.options } : {
    grid: view.map?.grid ?? (gridPolicy === 'hex' ? 'hex' : 'square'),
    biome: 'forest', size: 'medium', density: 45, fog: true,
  }
  seed.addEventListener('input', () => refresh())
  people.addEventListener('change', () => { count(); refresh() })
  function count() { heading.textContent = 'Группа · ' + invited().length + ' из 8' }

  show('trip', excursion ? 'Вылазка · ' + excursion.origin : 'Вне плана', shell)
  const panel = shell.closest('.rn-dialog')
  const overlay = panel.parentElement
  const cross = panel.querySelector('.rn-dialog-title button')
  const current = () => shell.isConnected && status().view?.sessionId === sessionId && status().view?.role === 'gm'
  const watcher = new MutationObserver(() => {
    if (shell.isConnected) return
    watcher.disconnect()
    overlay.removeEventListener('click', intercept, true)
    editor?.destroy()
  })
  watcher.observe(overlay, { childList: true })

  function tell(text = '', error = false) {
    feedback.textContent = text
    feedback.classList.toggle('rn-trip-error', error)
  }
  function error(e) { tell(e.message || 'Не удалось выполнить действие.', true) }

  async function run(task) {
    if (busy || !current()) return
    busy = true
    const focus = document.activeElement
    const locked = [...content.children]
    for (const part of locked) part.inert = true
    shell.setAttribute('aria-busy', 'true')
    tell()
    try { await task() }
    catch (e) { if (current()) error(e) }
    finally {
      for (const part of locked) part.inert = false
      if (current() && focus?.isConnected && document.activeElement === document.body) focus.focus({ preventScroll: true })
      busy = false
      shell.removeAttribute('aria-busy')
    }
  }

  function present(key, parts, buttons) {
    editor?.destroy()
    editor = null
    refresh = () => {}
    page = key
    panel.dataset.tripPage = key
    tabs.hidden = !generators || key === 'editor'
    for (const btn of tabs.children) btn.setAttribute('aria-pressed', btn.dataset.trip === key)
    content.replaceChildren(...parts)
    content.scrollTop = 0
    footer.replaceChildren(...buttons)
    tell()
    if (document.activeElement === document.body) (content.querySelector('input,select,button') ?? cross).focus({ preventScroll: true })
  }

  function ask(title, text, caption, accept, cancel = 'Отмена') {
    if (prompt || !current()) return
    const before = document.activeElement
    const no = control('cancel', cancel, 'back', () => boxDialog.close())
    const yes = control('confirm', caption, 'check', () => {
      boxDialog.close()
      accept()
    }, 'rn-primary')
    const boxDialog = prompt = el('dialog', 'rn-trip-confirm', head(title), note(text), box('rn-trip-actions', no, yes))
    boxDialog.setAttribute('aria-label', title)
    boxDialog.addEventListener('close', () => {
      if (prompt === boxDialog) prompt = null
      boxDialog.remove()
      if (before?.isConnected && document.activeElement === document.body) before.focus()
    }, { once: true })
    boxDialog.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); boxDialog.close() }
      if (e.key === 'Tab') {
        e.preventDefault()
        ;(e.target === no ? yes : no).focus()
      }
    })
    shell.append(boxDialog)
    boxDialog.showModal()
    no.focus()
  }

  // The Runner layer has its own Esc, close button and backdrop handlers.
  // Intercept only a dirty draft or a pending write, never the game itself.
  function intercept(event) {
    if ((event.target !== overlay && !cross.contains(event.target)) || (!busy && !editor?.dirty())) return
    event.preventDefault()
    event.stopPropagation()
    if (!busy) leaveDraft(() => { editor?.destroy(); editor = null; cross.click() })
  }
  overlay.addEventListener('click', intercept, true)
  panel.addEventListener('keydown', e => {
    if (e.defaultPrevented || prompt || e.isComposing) return
    const toggle = panel.querySelector('.rn-trip-party[aria-expanded=true]')
    if (e.key === 'Escape' && toggle) {
      e.preventDefault()
      toggle.setAttribute('aria-expanded', 'false')
      toggle.focus()
      return
    }
    if (e.key === 'Escape' && (editor || busy)) {
      e.preventDefault()
      if (!busy) editor.cancel()
    }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS' && editor) {
      e.preventDefault()
      if (!e.repeat) editor.save()
    }
  })
  shell.addEventListener('click', e => {
    if (busy) { e.preventDefault(); e.stopPropagation() }
  }, true)

  function leaveDraft(done) {
    if (!editor?.dirty()) return done()
    ask('Закрыть черновик?', 'Несохранённые изменения и добавленные сюда изображения будут потеряны. Текущая партия останется без изменений.',
      'Закрыть без сохранения', done, 'Продолжить правку')
  }
  function synchronize() {
    if (!current() || (excursion && !catalog)) return
    const actors = tripActors(status().view, excursion && catalog.actors)
    const signature = JSON.stringify(actors)
    if (signature === lastParty) return
    const ids = tripSelection(actors, lastParty ? invited() : excursion?.options.actors)
    const focused = document.activeElement?.dataset.tripActor
    lastParty = signature
    party.clear()
    people.replaceChildren()
    for (const { id, label, assigned } of actors) {
      const field = input(id, 'checkbox')
      field.checked = ids.includes(id)
      field.dataset.tripActor = id
      party.set(id, field)
      people.append(check(label + (assigned ? ' · игрок' : ''), field))
    }
    if (focused && party.has(focused)) party.get(focused).focus({ preventScroll: true })
    count()
    refresh()
  }

  async function loadCatalog() {
    if (!catalog) catalog = await generators('catalog')
    if (!current()) return false
    synchronize()
    return true
  }

  function navigate(key) {
    if (busy || key === page) return
    if (key === 'live') return live()
    if (key === 'quick' && !excursion) return simple()
    run(async () => {
      if (!await loadCatalog()) return
      if (key === 'quick') simple()
      else library()
    })
  }
  function send(command) {
    run(async () => {
      const result = await dispatch(command)
      if (current() && !result?.ok) tell(result?.message || 'Проверьте состояние стола.', true)
    })
  }
  function launch(options, assets) {
    const command = { kind: excursion ? 'replaceTrip' : 'excursion', options }
    if (options.template) command.assets = assets ?? {}
    if (!excursion) return send(command)
    const revision = status().view.revision
    const name = options.template?.name ?? biomes.find(([id]) => id === options.biome)[1]
    const once = editor ? ' Изменения черновика не попадут в библиотеку.' : ''
    ask('Заменить текущую вылазку?', 'Вместо «' + excursion.title + '» откроется «' + name +
      '». Текущие позиции, находки и рисунки вылазки будут потеряны. Комната и приостановленная кампания сохранятся.' + once + ' Для возврата к этой карте сначала сохраните партию.',
      'Заменить вылазку', () => {
        if (status().view.revision !== revision) return tell('Пока окно было открыто, партия изменилась. Проверьте группу и подтвердите замену заново.', true)
        send(command)
      }, 'Оставить текущую')
  }
  function startButton(read, once = false) {
    const start = control('launch', excursion ? 'Заменить вылазку…' : once ? 'Открыть разово' : 'Открыть вылазку',
      'check', () => {
        try {
          const { options, assets } = read()
          launch(options, assets)
        } catch (e) { error(e) }
      }, 'rn-primary')
    start.dataset.runner = 'openTrip'
    return start
  }
  const tools = () => button('К инструментам', 'back', back, 'rn-flat')

  function preset(id, settings) {
    const template = presetGenerator(id)
    if (settings) {
      const { size, density, grid, fog } = settings
      Object.assign(template, { size, density, fog, grid: grid === catalog.grid ? 'auto' : grid })
    }
    return { template }
  }

  function live() {
    const { options, origin, sites, spawns } = excursion
    const map = mapPreview()
    const generated = generateLocation({ ...options, count: options.actors.length })
    // Always use the active trip's snapshot, never a library entry of the same name.
    const area = { ...generated, sites: sites ?? generated.sites, spawns: spawns ?? generated.spawns }
    const clues = describe(area, options.template)
    const overview = box('rn-trip-config', head('Только ведущему'),
      box('rn-trip-clues', ...clues, !clues.length && note('В этой вылазке нет точек и объектов.')))
    const image = excursion.background && status().portraits?.[excursion.background]
    map.draw(options, area, image)
    map.node.append(note('Карта на старте · код ' + options.seed))
    const end = control('return', 'К кампании', 'back', () => {
      ask('Вернуться в «' + origin + '»?',
        'Вернутся прежние позиции, ход и назначения. Результаты вылазки внесите в кампанию вручную. Чат останется, рисунки и временная карта закроются. Чтобы сохранить вылазку, сначала сохраните партию.',
        'Завершить вылазку', () => send({ kind: 'returnTrip' }), 'Остаться')
    }, 'rn-primary')
    const copy = generators && control('adapt', 'Взять за основу', 'edit', () =>
      openEditor(() => options.template ? { template: options.template } : preset(options.biome, options)))
    present('live', [box('rn-trip-body', overview, map.node)], [tools(), ...(copy ? [copy] : []), end])
  }

  function checkGroup() {
    if (!party.size) throw Error('Нет открытых участников. Выберите в кампании сцену с героями.')
    const actors = invited()
    if (!actors.length || actors.length > 8) throw Error('Выберите от одного до восьми участников вылазки.')
    return actors
  }

  function setup(params, read, toolbar, noteText, extras = []) {
    group.replaceChildren(heading, people)
    const map = mapPreview()
    const clues = box('rn-trip-sites')
    const details = el('details', 'rn-trip-notes', el('summary', '', 'Зацепки для ведущего'), clues)
    const start = startButton(() => ({ options: read() }))
    const parts = [toolbar, box('rn-trip-body', params, map.node), details, note(noteText)].filter(Boolean)
    present(toolbar ? 'library' : 'quick', parts, [tools(), ...extras, start])
    refresh = () => {
      tell()
      try {
        const options = read()
        const area = generateLocation({ ...options, count: options.actors.length })
        map.draw(options, area, area.background && catalog?.assets[area.background])
        clues.replaceChildren(...describe(area, options.template))
        details.hidden = !clues.childElementCount
        start.disabled = glance.disabled = false
      } catch (e) {
        map.clear()
        glance.disabled = true
        start.disabled = details.hidden = true
        error(e)
      }
    }
    refresh()
  }

  function simple() {
    const policy = catalog?.policy ?? gridPolicy
    const choices = grids.filter(([key]) => policy === 'both' || key === policy)
    const grid = select(choices, choices.some(([id]) => id === quick.grid) ? quick.grid : choices[0][0])
    grid.disabled = choices.length === 1
    const biome = select(biomes, quick.biome), size = select(sizes, quick.size)
    grid.setAttribute('aria-label', 'Сетка')
    biome.setAttribute('aria-label', 'Местность')
    size.setAttribute('aria-label', 'Размер')
    const density = input(quick.density, 'range')
    density.min = 0
    density.max = 100
    const densityText = span('')
    const fog = input('yes', 'checkbox')
    fog.checked = quick.fog
    const fields = box('rn-trip-fields', box('rn-trip-pair', label('Местность', biome), label('Размер', size)),
      label('Сетка', grid), label(densityText, density), check('Туман войны с памятью', fog))
    function change() {
      const next = { grid: grid.value, size: size.value, biome: biome.value, density: density.valueAsNumber, fog: fog.checked }
      const changed = Object.keys(next).some(key => next[key] !== quick[key])
      quick = next
      densityText.textContent = 'Преграды · ' + quick.density + ' %'
      if (page === 'quick' && changed) refresh()
    }
    fields.addEventListener('input', change)
    fields.addEventListener('change', change)
    change()
    const read = () => ({ ...quick, seed: seed.value.trim(), actors: checkGroup() })
    const extra = generators ? [control('adapt', 'Настроить шаблон', 'edit', () => openEditor(() => preset(quick.biome, quick)))] : []
    setup(box('rn-trip-config', fields, code, group), read, null,
      excursion ? 'Сначала проверьте новую карту. Текущая вылазка продолжится до подтверждения замены.' :
        'Кампания останется на паузе. Перейдут имена, портреты и подтверждённое управление. При смене карты рисунки стираются.', extra)
  }

  function exportFile(read) {
    const download = control('export', 'Экспорт', 'save', () => run(async () => {
      const result = await generators('export', read())
      if (current() && result) tell('Шаблон передан для сохранения. ' + fileNote)
    }))
    download.title = 'Экспорт шаблона. ' + fileNote
    download.setAttribute('aria-description', fileNote)
    return download
  }
  async function write(templates, assets = {}, message, index) {
    const payload = { stamp: catalog.stamp, reuseAssets: true }
    if (templates) Object.assign(payload, { templates, assets })
    let next
    try { next = await generators(templates ? 'write' : 'reset', payload) }
    catch (e) {
      if (!current()) return
      // Read back on failure, never resubmit a command automatically.
      let latest
      try { latest = await generators('catalog') } catch { throw e }
      if (!current()) return
      if (latest.stamp === catalog.stamp) throw e
      tell('Библиотека изменилась. Сначала сверьте изменения.', true)
      feedback.append(control('recover', editor ? 'Оставить правки в новой копии' : 'Обновить список', 'load', () => {
        if (editor) return editor.recover(latest)
        catalog = latest
        selected = 0
        synchronize()
        library()
      }))
      return
    }
    if (!current()) return
    if (Array.isArray(next.assetIds)) {
      next.assets = Object.fromEntries(next.assetIds.map(id => [id, Object.hasOwn(assets, id) ? assets[id] : catalog.assets[id]]))
    }
    catalog = next
    selected = Math.max(0, Math.min(index, catalog.templates.length - 1))
    synchronize()
    library()
    tell(message + (excursion ? ' Открытая вылазка не изменилась.' : ' Сохраните партию, чтобы оставить библиотеку.'))
  }
  function library() {
    const { templates } = catalog
    const create = control('new', 'С нуля', 'plus', () => openEditor(() => preset('blank')))
    const fromFile = control('import', 'Импорт', 'open', () => openEditor(() => generators('import')))
    fromFile.title = 'Импорт шаблона. ' + fileNote
    fromFile.setAttribute('aria-description', fileNote)
    const reset = control('reset', 'Вернуть из проекта…', 'load', () =>
      ask('Вернуть библиотеку проекта?', 'Все изменения библиотеки этого стола будут потеряны. Экспортируйте нужные шаблоны заранее. Карты и исходный проект останутся без изменений.',
        'Вернуть из проекта', () => run(() => write(null, {}, 'Библиотека проекта восстановлена.', 0))), 'rn-flat')
    const infoBar = box('rn-trip-meta', span('', 'В партии · ' + templates.length + ' из 24'), span('rn-muted', fileNote))
    const toolbar = box('rn-trip-tools', infoBar, create, fromFile, catalog.customized && reset)
    if (!templates.length) {
      const examples = biomes.map(([id, title]) => control(id, title, 'map', () => openEditor(() => preset(id))))
      present('library', [toolbar, box('rn-trip-empty', head('Возьмите за основу пример'),
        note('Измените местность, фон, точки интереса и объекты. Можно начать с пустой площадки или импортировать файл .npgen.'),
        box('rn-trip-tools', ...examples))], [tools()])
      return
    }
    const pick = select(templates.map((item, index) => [String(index), item.name]), String(selected))
    pick.dataset.trip = 'template'
    pick.setAttribute('aria-label', 'Шаблон стола')
    const choice = () => templates[selected]
    const edit = control('edit', 'Изменить', 'edit', () => openEditor(() => ({ template: choice() }), selected))
    const copy = control('copy', 'Копия', 'plus', () => openEditor(() => ({ template: choice() })))
    const remove = control('delete', 'Удалить', 'close', () =>
      ask('Удалить «' + choice().name + '»?', 'Изменится только библиотека этой партии. Сохраните шаблон в файл, если хотите перенести его за другой стол.',
        'Удалить шаблон', () => run(() => write(templates.filter((_, i) => i !== selected), {},
          'Шаблон удалён.', selected))), 'rn-flat')
    const info = note('')
    function describeSelection() {
      const t = choice()
      info.textContent = [layouts[t.layout], sizes.find(([key]) => key === t.size)?.[1],
        (t.grid === 'auto' ? catalog.grid : t.grid) === 'hex' ? 'гексы' : 'квадраты',
        t.fog ? 'обзор ' + t.radius : 'без тумана', 'точек ' + t.siteCount, 'объектов ' + t.entityCount].join(' · ')
    }
    pick.addEventListener('change', () => {
      selected = Number(pick.value)
      describeSelection()
      refresh()
    })
    describeSelection()
    const buttons = box('rn-trip-tools', edit, copy, remove)
    const controls = box('rn-trip-config', label('Шаблон стола', pick), info, buttons, code, group)
    setup(controls, () => templateOptions(choice(), catalog, seed.value, checkGroup()), toolbar,
      'Шаблоны хранятся в сохранении партии. Изменения здесь не затронут исходный проект.',
      [exportFile(() => ({ template: choice(), assets: {} }))])
  }

  function openEditor(source, index = -1) {
    run(async () => {
      if (!await loadCatalog()) return
      const input = await source()
      if (!input || !current()) return
      const { generatorEditor } = await import('../../shared/generator-editor.js')
      if (!current()) return
      const template = structuredClone(input.template)
      if (index < 0) template.name = templateName(template.name, catalog.templates)
      editDraft({ template, images: input.assets ?? {}, index, from: page, generatorEditor })
    })
  }

  function editDraft({ template, images, index, from, generatorEditor, recovered = false }) {
    const { policy, grid, assets, entities } = catalog
    const additions = { ...images }
    const context = { policy, grid, assets: { ...assets, ...additions }, entities: { ...entities } }
    // A project may already reference a now-hidden source. Preserve that
    // valid reference without offering the source for any new selection.
    for (const { source } of template.entities) {
      if (source && !Object.hasOwn(entities, source))
        Object.defineProperty(context.entities, source, { value: { hidden: true }, enumerable: true })
    }
    const version = JSON.stringify(template)
    let instance, closed = false
    const read = () => {
      const value = instance.read()
      return { template: value, assets: tripImages(value, additions) }
    }
    const cancel = () => leaveDraft(() => navigate(from))
    const save = () => run(async () => {
      const { template: value, assets: extra } = read()
      const list = withTemplate(catalog.templates, value, index)
      await write(list, extra, '«' + value.name + '» сохранён в библиотеке.', list.indexOf(value))
    })
    async function pickImage() {
      if (busy || !current() || closed) return null
      let picked = null
      await run(async () => {
        const image = await generators('pickImage')
        if (!image || !current() || closed) return
        if (Object.hasOwn(context.assets, image.id)) throw Error('Такое изображение уже есть. Выберите файл заново.')
        additions[image.id] = image.asset
        picked = image
      })
      return picked
    }
    const start = startButton(() => {
      const { template: value, assets } = read()
      const options = templateOptions(value, context, seed.value, checkGroup())
      generateLocation({ ...options, count: options.actors.length })
      return { options, assets }
    }, true)
    const apply = control('save', index < 0 ? 'Сохранить в библиотеке' : 'Сохранить изменения', 'save', save, 'rn-primary')
    apply.title = 'Сохранить шаблон в этой партии (Ctrl+S). Открытая карта не изменится.'
    start.classList.remove('rn-primary')
    start.title = 'Открыть этот вариант без сохранения изменений в библиотеке'
    const exportDraft = exportFile(read)
    const toggle = control('party', '', 'group', () =>
      toggle.setAttribute('aria-expanded', toggle.getAttribute('aria-expanded') !== 'true'), 'rn-trip-party')
    toggle.append(heading)
    toggle.title = 'Показать или скрыть участников вылазки'
    toggle.setAttribute('aria-expanded', 'false')
    const bar = box('rn-trip-editor-bar', head(index < 0 ? 'Новый шаблон' : 'Правка шаблона'),
      span('rn-muted', excursion ? 'Сохранение не меняет открытую карту.' : 'Сохранение действует только в этой партии.'), code, toggle, people)
    let invalid = false
    function checkLaunch() {
      const count = invited().length
      const partyError = !count || count > 8 || !seed.value.trim()
      apply.disabled = exportDraft.disabled = invalid
      start.disabled = invalid || partyError
      if (partyError) tell(count && count <= 8 ? 'Введите код карты.' : 'Для запуска выберите от одного до восьми героев.', true)
      else tell()
    }
    instance = generatorEditor({
      template: structuredClone(template), context, count: invited().length, seed: seed.value.trim(),
      pickImage, onChange(_draft, issue) {
        invalid = !!issue
        if (instance && !closed) checkLaunch()
      },
    })
    try { instance.read() } catch { invalid = true }
    const edit = box('rn-trip-editor', instance.node)
    present('editor', [bar, edit], [control('discard', 'Отмена', 'back', cancel, 'rn-flat'), exportDraft, start, apply])
    editor = {
      save, cancel,
      recover(latest) {
        const draft = recoverTripDraft(instance.read(), context.assets, latest)
        catalog = latest
        selected = 0
        synchronize()
        editDraft({ ...draft, index: -1, from: 'library', generatorEditor, recovered: true })
        tell('Ваши правки в новом черновике. Проверьте имя и сохраните копию.')
      },
      dirty() {
        if (recovered) return true
        try { return version !== JSON.stringify(instance.read()) }
        catch { return true }
      },
      destroy() { closed = true; instance.destroy() },
    }
    refresh = () => {
      checkLaunch()
      instance.setParty(invited().length, seed.value.trim())
    }
    checkLaunch()
    const first = edit.querySelector('input:not([type=hidden]),select')
    first?.focus({ preventScroll: true })
  }

  synchronize()
  if (excursion) live()
  else simple()
  return synchronize
}
