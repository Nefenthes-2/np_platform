import { t } from '../locale.js'
import { pictureIds } from '../src/picture-ids.js'
import { createBoard } from './board.js'
import { box, button, completePortraits, el, fieldFinder, head, icon, label, meter,
  note, optionFinder, portrait, readable, resources, select, span } from './widgets.js'

const unavailable = () => false
const noop = () => {}

// The GM session stays mounted behind the dialog. Only the server's player
// projection and its own image keys enter this separate board.
function pictures(view, originals) {
  const portraits = Object.create(null)
  for (const id of pictureIds(view)) {
    if (Object.hasOwn(originals ?? {}, id)) portraits[id] = originals[id]
  }
  return portraits
}

function sheet(state, entity) {
  const title = box('rn-line', portrait(state, entity),
    box('rn-look-name', span('rn-type', entity.type), head(entity.label)))
  const parts = [title]
  if (entity.description) parts.push(el('p', 'rn-bio', entity.description))
  const bars = resources(entity)
  const rendered = new Set(bars.flatMap(([field, meta]) => [field, meta.maxField]))
  parts.push(...bars.map((entry, index) => meter(entity, entry, index)))
  const rows = Object.entries(entity.fields).filter(([field]) => !rendered.has(field)).map(([field, value]) => {
    const name = entity.fieldInfo[field].label
    const text = readable(state.view, value)
    const node = box('rn-detail', span('', name), span('', text))
    return { key: [name, field].join(' '), node, text: () => text }
  })
  const filter = fieldFinder('player-view', () => rows)
  parts.push(filter.node, ...rows.map(row => row.node))
  if (entity.actions?.length) parts.push(
    head(t('Действия в листе')),
    box('rn-look-actions', ...entity.actions.map(action => span('', action.label))))
  return parts
}

export function playerView({ player, name, status, api, show, close, back }) {
  const current = status()
  const { sessionId } = current.view
  const audience = current.gmId
  const stage = box('rn-sea')
  const info = box('rn-look-info')
  const hint = note(t('Только просмотр. Выбор на этой карте не двигает фигур.'))
  const inspect = box('rn-look-side', info)
  const mapTools = box('rn-line rn-look-tools',
    button('', 'minus', () => board.scale(.8), 'rn-flat', t('Уменьшить')),
    button('', 'fit', () => board.scale(0), 'rn-flat', t('Исходный масштаб и центр')),
    button('', 'plus', () => board.scale(1.25), 'rn-flat', t('Увеличить')))
  const returnToPlayers = button(t('Игроки'), 'back', back, 'rn-flat')
  const feedback = box('rn-look-notice')
  feedback.setAttribute('role', 'status')
  const content = box('rn-look-content', stage, inspect)
  const page = box('rn-look', box('rn-line rn-look-bar', returnToPlayers, hint, mapTools), feedback, content)
  const labelText = t('Вид игрока · {name}', { name })
  show('player-view', labelText, page)
  const board = createBoard(stage, {
    pick: choose, context: choose, hint: () => null, area: () => null, choosing: unavailable,
    dragKind: unavailable, placing: unavailable, canMark: unavailable,
    mapControls: noop, cancel: noop, inspect: noop,
  })
  stage.addEventListener('keydown', event => {
    if (!event.target.closest('.rn-cell') || !/^Arrow(Left|Right|Up|Down)$/.test(event.key)) return
    event.preventDefault()
    board.step(event.key)
  })
  let retired = false, fetching = false, observed, snapshot, selected, menu, originals
  function choose(target) {
    if (!snapshot || content.inert) return
    const entity = target?.entity
    selected = entity && !entity.anonymous ? entity.id : undefined
    draw(target)
  }

  function draw(target) {
    const { view } = snapshot
    const entity = view.entities[selected]
    board.render(snapshot, selected)
    if (view.map) board.surface.board.setAttribute('aria-label',
      t('Только просмотр. Стрелки выбирают клетку, Enter показывает сведения.'))
    menu.value = selected ?? ''
    info.replaceChildren(...(entity ? sheet(snapshot, entity) :
      [note(target?.label || t('Выберите фигуру на карте или в списке.'))]))
    if (entity?.controlled) info.prepend(box('rn-line rn-look-owner', icon('check'), t('Под управлением')))
    inspect.scrollTop = 0
  }

  function populate(view, state) {
    originals = state.portraits
    snapshot = { view, portraits: pictures(view, originals) }
    const items = Object.values(view.entities).filter(item => !item.anonymous)
    if (!items.some(item => item.id === selected)) selected = items.find(item => item.controlled)?.id
    const title = t('Видимые объекты')
    const choices = [['', t('Выбрать объект')], ...items.map(item => [item.id, item.label])]
    menu = select(choices, selected)
    menu.disabled = !items.length
    menu.dataset.viewObjects = ''
    menu.addEventListener('change', () => {
      selected = menu.value || undefined
      draw()
      if (view.entities[selected]?.position) {
        board.focus(view.entities[selected].position, true)
        menu.focus({ preventScroll: true })
      }
    })
    inspect.replaceChildren(optionFinder(menu, 'player-view', title, label(title + ' · ' + items.length, menu)), info)
    stage.hidden = mapTools.hidden = !view.map
    content.classList.toggle('rn-look-no-map', !view.map)
    content.inert = false
    feedback.hidden = true
    draw()
    if (!items.length) info.replaceChildren(note(t('Видимых объектов пока нет.')))
  }

  function allowed(state) {
    if (!page.isConnected || state?.view?.role !== 'gm' || state.view.sessionId !== sessionId ||
        state.gmId !== audience || !state.extras?.changes) return false
    if (player === null) return true
    if (state.connection !== 'local') return state.members?.some(m => m.id === player && m.online && m.id !== state.gmId)
    return Object.entries(state.view.assignments ?? {}).some(([id, owner]) =>
      owner === player && !state.view.pending?.includes(id))
  }

  async function load(state) {
    const revision = observed = state.view.revision
    fetching = true
    content.inert = true
    feedback.hidden = false
    feedback.textContent = t('Проверяем, что видно игроку…')
    try {
      const result = await api.exchange('player.view', { player, revision }, sessionId)
      const now = status()
      if (retired || !allowed(now) || now.view.revision !== revision) return
      const { view } = result
      if (view?.role !== 'player' || view.sessionId !== sessionId || view.revision !== revision)
        throw Error(t('Представление устарело. Откройте вид игрока заново.'))
      populate(view, now)
    } catch (error) {
      if (retired || !page.isConnected) return
      feedback.replaceChildren(note(error.message),
        button(t('Повторить'), 'undo', () => { observed = undefined; refresh() }))
    } finally {
      fetching = false
      if (!retired) refresh()
    }
  }

  function refresh() {
    if (retired) return
    const state = status()
    if (!allowed(state)) {
      retired = true
      board.destroy()
      snapshot = originals = null
      if (page.isConnected) close()
      return
    }
    if (fetching) return
    if (state.view.revision !== observed) return void load(state)
    if (snapshot && originals !== state.portraits && !content.inert) {
      originals = state.portraits
      snapshot.portraits = pictures(snapshot.view, originals)
      board.art(snapshot)
      completePortraits(content, snapshot)
    }
  }
  refresh()
  return refresh
}
