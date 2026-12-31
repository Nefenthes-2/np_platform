import { t } from '../locale.js'
import { box, button, el, head, note, span } from './widgets.js'
import { isHex } from '../../engine/grid.js'

// Настройки живут только в браузере или оболочке. Идентификаторы комнаты,
// адрес, билет подключения и данные листа в клавишах не используются.
const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const russian = 'ФИСВУАПРШОЛДЬТЩЗЙКЫЕГМЦЧНЯ'
const straight = { north: [0,-1], west: [-1,0], south: [0,1], east: [1,0] }
export const directions = {
  ...straight, northwest: [-1,-1], northeast: [1,-1], southwest: [-1,1], southeast: [1,1],
}
const hexDefaults = { northwest: 'KeyQ', northeast: 'KeyE', southwest: 'KeyZ', southeast: 'KeyC' }
const diagonal = id => Object.hasOwn(hexDefaults, id)

// Старые профили могли назначить Q/E/Z/C любым собственным действиям.
// Свободные клавиши подставляем только на гексах, пустое назначение
// сохраняем. Переключение карт не переписывает настройки на устройстве.
export function hexKeys(keys) {
  const used = new Set(Object.values(keys))
  return Object.fromEntries(Object.entries(hexDefaults).map(([id, code]) =>
    [id, keys[id] ?? (used.has(code) ? '' : code)]))
}

export function hexKeyHint(keys) {
  const arrows = { northwest: '↖', northeast: '↗', southwest: '↙', southeast: '↘' }
  return Object.entries(hexKeys(keys)).filter(([, code]) => code)
    .map(([id, code]) => arrows[id] + ' ' + keyLabel(code, true)).join('  ')
}

const signs = {
  F8: 'F8',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  Minus: '−', Equal: '+', Home: 'Home', End: 'End', PageUp: 'PgUp', PageDown: 'PgDn',
  Backquote: 'Ё', BracketLeft: '[ · Х', BracketRight: '] · Ъ', Semicolon: '; · Ж',
  Quote: "' · Э", Comma: ', · Б', Period: '. · Ю', Slash: '/', Backslash: '\\',
}

export function keyLabel(code, brief = false) {
  if (!code) return ''
  if (/^Key[A-Z]$/.test(code)) {
    const letter = code[3]
    return brief ? letter : letter + ' · ' + russian[letters.indexOf(letter)]
  }
  if (/^Digit\d$/.test(code)) return code[5]
  if (/^Numpad\d$/.test(code)) return (brief ? '№' : 'Num ') + code[6]
  if (!Object.hasOwn(signs, code)) return ''
  return brief ? signs[code].split(' · ')[0] : signs[code]
}

export function defaults(role, count = 9) {
  const keys = { north: 'ArrowUp', west: 'ArrowLeft', south: 'ArrowDown', east: 'ArrowRight',
    walk: 'KeyW', next: 'KeyN', center: 'Home', minimap: 'KeyM', focusMode: 'F8',
    zoomOut: 'Minus', zoomIn: 'Equal', objects: 'KeyO', journal: 'KeyJ', dice: 'KeyD',
    endTurn: 'KeyT', endTeam: '', bindings: 'KeyK' }
  if (role === 'gm') keys.place = 'KeyP'
  for (let i = 1; i <= Math.max(9, count); i++) keys['slot' + i] = i <= 9 ? 'Digit' + i : ''
  return keys
}

// В ключе настроек оставляем прежнее имя. В окне переводим системную
// подпись, а своё имя участника показываем точно так, как он его ввёл.
function profile(status, translate) {
  if (status.practice) return translate('Тренировка')
  return status.members.find(member => member.id === status.me)?.name ||
    translate(status.view.role === 'gm' ? 'Ведущий' : 'Игрок')
}

export function profileName(status) {
  return profile(status, value => value)
}

export function profileKey(role, profile = '') {
  return 'np.runner.keys.v2.' + JSON.stringify([role, profile.normalize('NFC').trim().toLowerCase()])
}

export function actionKey(view, actor, action) {
  // Индекс кнопки может измениться при смене режима, экипировки и прав.
  return 'action:' + JSON.stringify([view.name, actor.type, actor.id, action.name])
}

function actionBinding(id) {
  if (!id.startsWith('action:')) return false
  const path = JSON.parse(id.slice(7))
  return Array.isArray(path) && path.length === 4 && path.every(part => typeof part === 'string')
}

export function readKeys(role, storage, profile) {
  try {
    const saved = JSON.parse((storage ?? window.localStorage).getItem(profileKey(role, profile)))
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return defaults(role)
    const keys = defaults(role)
    const used = new Set()
    for (const id of Object.keys(saved)) {
      if (!Object.hasOwn(keys, id) && !/^slot[1-9]\d{1,3}$/.test(id) && !actionBinding(id)) continue
      const code = saved[id]
      if (typeof code !== 'string' || (code && (!keyLabel(code) || used.has(code)))) return defaults(role)
      keys[id] = code
      if (code) used.add(code)
    }
    // Older partial profiles may already use T. Never reset a layout or
    // silently transfer somebody's existing action to End Turn.
    if (!Object.hasOwn(saved, 'endTurn') && used.has(keys.endTurn)) keys.endTurn = ''
    const nonempty = Object.values(keys).filter(Boolean)
    if (nonempty.length !== new Set(nonempty).size) return defaults(role)
    const occupied = new Set(nonempty)
    for (const id of Object.keys(hexDefaults)) {
      if (!Object.hasOwn(saved, id)) continue
      const code = saved[id]
      keys[id] = typeof code === 'string' && keyLabel(code) && !occupied.has(code) ? code : ''
      if (keys[id]) occupied.add(code)
    }
    return keys
  } catch { return defaults(role) }
}

export function writeKeys(role, keys, storage, profile) {
  try {
    const saved = Object.fromEntries(Object.entries(keys).filter(([id, code]) => code || !id.startsWith('action:')))
    const target = storage ?? window.localStorage
    target.setItem(profileKey(role, profile), JSON.stringify(saved))
    return true
  } catch { return false }
}

export function ownerOf(keys, code, map) {
  if (!code) return
  const id = Object.keys(keys).find(key => keys[key] === code)
  if (id) return diagonal(id) && map && !isHex(map) ? undefined : id
  if (isHex(map)) return Object.keys(hexDefaults).find(key => !Object.hasOwn(keys, key) && hexDefaults[key] === code)
}

export function assignKey(keys, id, code, swap = false) {
  if (!Object.hasOwn(keys, id) || (code && !keyLabel(code))) throw Error(t('Эта клавиша зарезервирована.'))
  const conflict = ownerOf(keys, code)
  if (conflict && conflict !== id) {
    if (!swap) return conflict
    keys[conflict] = keys[id]
  }
  keys[id] = code
  return null
}

// Удорожание или новый расход требуют осознанного повторного нажатия.
// Сравниваем только явно сообщённые ведущим цены соседних шагов.
export function higherCost(previous, next) {
  return !!previous && next.some(charge => charge.amount >
    (previous.find(old => old.id === charge.id && old.field === charge.field)?.amount ?? 0))
}

// Нажатие и удержание — одна цепочка. Начатый одиночный шаг переживает
// keyup, но после потери фокуса даже результат его проверки уже не действует.
// Таймер ждёт ответ ведущего и не ставит команды в очередь.
export function stepRepeater(schedule = setTimeout, clear = clearTimeout) {
  let key
  function stop() {
    if (key) clear(key.timer)
    key = null
  }
  function release(code) {
    if (key?.code !== code) return
    key.released = true
    if (!key.first || key.timer != null) stop()
  }
  function press(code, step, fail) {
    stop()
    const active = key = { code, first: true, released: false }
    const current = () => active === key
    async function run() {
      if (!current()) return
      const delay = active.first ? 350 : 165
      const start = performance.now()
      try {
        const more = await step(current)
        if (!current()) return
        if (!more || active.released) return stop()
        active.first = false
        active.timer = schedule(run, Math.max(25, delay - (performance.now() - start)))
      } catch (error) {
        if (current()) { stop(); fail(error) }
      }
    }
    run()
  }
  return { press, release, stop }
}

export function bindingPanel(status, current, actor, actionList, apply) {
  const labels = {
    north: t('Шаг вверх'), south: t('Шаг вниз'), west: t('Шаг влево'), east: t('Шаг вправо'),
    northwest: t('Гекс ↖ вверх влево'), northeast: t('Гекс ↗ вверх вправо'),
    southwest: t('Гекс ↙ вниз влево'), southeast: t('Гекс ↘ вниз вправо'),
    walk: t('Ходьба по правилам'), next: t('Выбрать следующую фигуру'), center: t('Вернуться к персонажу'),
    minimap: t('Мини-карта'), focusMode: t('Только карта'), zoomIn: t('Увеличить'), zoomOut: t('Уменьшить'), place: t('Расстановка ведущего'),
    objects: t('Объекты'), journal: t('Журнал'), dice: t('Кубики'), endTurn: t('Передать ход следующему'), endTeam: t('Завершить ход команды'), bindings: t('Настроить клавиши'),
  }
  const { view } = status, role = view.role
  const draft = { ...defaults(role, actionList.length), ...current }
  const hex = isHex(view.map)
  if (hex) Object.assign(draft, hexKeys(draft))
  const specific = new Map(actionList.map(action => [actionKey(view, actor, action), action]))
  for (const id of specific.keys()) draft[id] ??= ''
  const panel = box('rn-keymap')
  const feedback = box('rn-key-feedback')
  feedback.setAttribute('role', 'status')
  const controls = new Map()
  let recording
  const save = button(t('Применить'), 'check', () => apply(draft), 'rn-primary')
  save.dataset.runner = 'saveKeys'

  function name(id) {
    if (Object.hasOwn(labels, id)) return labels[id]
    if (id.startsWith('action:')) return specific.get(id)?.label ?? t('Другое действие вне текущего списка')
    const slot = Number(id.slice(4))
    const action = actionList[slot - 1]
    return t('Действие {slot}', { slot }) + (action ? ' · ' + action.label : '')
  }

  function paint() {
    for (const [id, control] of controls) {
      const caption = recording === id ? t('Нажмите…') : keyLabel(draft[id]) || t('Назначить')
      control.querySelector('.rn-caption').textContent = caption
      control.setAttribute('aria-label', name(id) + ' · ' + caption)
      control.setAttribute('aria-pressed', String(recording === id))
    }
    save.disabled = !!recording
  }

  function finish(message = '') {
    recording = null
    feedback.replaceChildren(message)
    paint()
  }

  function row(id) {
    const bind = button(t('Назначить'), '', () => {
      if (recording === id) return finish()
      recording = id
      feedback.replaceChildren(t('Нажмите клавишу. Delete снимает назначение, Esc отменяет.'))
      paint()
    })
    if (specific.has(id)) bind.dataset.bindAction = specific.get(id).name
    else bind.dataset.bind = id
    controls.set(id, bind)
    const remove = button('', 'close', () => { draft[id] = ''; finish() }, 'rn-flat', t('Снять назначение · {name}', { name: name(id) }))
    if (specific.has(id)) remove.dataset.unbindAction = specific.get(id).name
    else remove.dataset.unbind = id
    return box('rn-key-row', span('', name(id)), bind, remove)
  }

  const reset = button(t('Сбросить'), 'load', () => {
    const base = defaults(role)
    for (const key of Object.keys(draft)) {
      if (diagonal(key)) {
        if (hex) draft[key] = hexDefaults[key]
        else delete draft[key]
      } else draft[key] = base[key] ?? ''
    }
    finish(t('Возвращены исходные клавиши. Нажмите «Применить», чтобы сохранить.'))
  })
  reset.dataset.runner = 'resetKeys'
  const slots = Object.keys(draft).filter(id => id.startsWith('slot')).sort((a,b) => +a.slice(4) - +b.slice(4))
  const list = box('rn-key-list', head(t('Перемещение')), ...Object.keys(straight).map(row), row('walk'),
    ...(role === 'gm' ? [row('place')] : []),
    ...(hex ? [head(t('Диагонали гексов')), ...Object.keys(hexDefaults).map(row)] : []),
    ...(specific.size ? [head(t('По названию · {name}', { name: actor.label })), ...Array.from(specific.keys(), row)] : []),
    head(t('По месту на панели действий')), ...slots.map(row),
    head(t('Карта и стол')), ...Object.keys(draft).filter(id => !controls.has(id) && !diagonal(id) && !id.startsWith('action:')).map(row))
  panel.append(note(t('Локальный профиль · {profile}. RU и EN. Клавиша по названию следует за действием персонажа, по месту — за кнопкой.',
    { profile: profile(status, t) })),
    list, feedback, box('rn-line', reset, span('rn-push'), save))

  panel.addEventListener('keydown', event => {
    if (!recording) return
    if (event.key === 'Tab') return finish()
    event.stopPropagation()
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
      feedback.textContent = t('Выберите одну клавишу без модификаторов.')
      return
    }
    event.preventDefault()
    if (event.repeat || event.isComposing) return
    if (event.key === 'Escape') return finish()
    const code = ['Backspace', 'Delete'].includes(event.key) ? '' : event.code
    if (code !== '' && !keyLabel(code)) {
      feedback.textContent = t('Подойдут стрелка, буква, цифра, знак, Home, End, PgUp или PgDn.')
      return
    }
    const id = recording
    const conflict = assignKey(draft, id, code)
    if (!conflict) return finish()
    recording = null
    paint()
    save.disabled = true
    const exchange = draft[id] && controls.has(conflict)
    const swap = button(exchange ? t('Обменять') : t('Заменить'), 'link', () => {
      if (!exchange) draft[conflict] = ''
      assignKey(draft, id, code, true)
      finish()
      controls.get(id).focus()
    })
    swap.dataset.runner = 'swapKeys'
    const cancel = button(t('Отмена'), '', () => { finish(); controls.get(id).focus() })
    feedback.replaceChildren(t('Клавиша {key} занята · {action}', { key: keyLabel(code), action: name(conflict) }),
      box('rn-line rn-wrap', swap, cancel))
    cancel.focus()
  })
  paint()
  return panel
}
