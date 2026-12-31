// Display names only. IDs, relations, permissions and the game's random
// sequence never participate in a suggestion.
const lists = {
  ru: ['Алда', 'Берис', 'Веста', 'Горин', 'Дорта', 'Елика', 'Жанис', 'Зор', 'Илен', 'Кора',
    'Лив', 'Мерта', 'Норис', 'Олвин', 'Пелла', 'Рен', 'Сивер', 'Тая', 'Ульма', 'Фарен', 'Энна', 'Яр'],
  en: ['Aldis', 'Bryn', 'Cora', 'Dorin', 'Elna', 'Fenn', 'Garin', 'Helda', 'Iven', 'Jora',
    'Kern', 'Linn', 'Mera', 'Norvin', 'Olva', 'Perrin', 'Rena', 'Sil', 'Tavis', 'Ulla', 'Wen', 'Yara'],
}

export const npcEnglish = {
  'Имена': 'Names',
  'Подобрать имя': 'Suggest a name',
  'Имя': 'Name',
  'С номера': 'Start at',
  'Нумеровать': 'Number',
  'Другие имена': 'Roll names',
  'Другое имя': 'Roll a name',
  'Словарь': 'Name list',
  'Проверяйте имена до создания. ID и связи задаются отдельно.': 'Review names before creating. IDs and links are separate.',
  'Нумерация пропускает занятые имена.': 'Numbering skips names already in use.',
  'По одному имени в строке. Список хранится только на этом устройстве.':
    'One name per line. This list stays on this device.',
  'Сохранить список': 'Save list',
  'Вернуть исходный': 'Restore defaults',
  'Список сохранён': 'List saved',
  'Список сброшен': 'List reset',
  'Этот список можно использовать до закрытия формы. Хранилище недоступно.':
    'The list is usable until this form closes. Local storage is unavailable.',
  'Введите от 1 до 2048 имён, по одному в строке.': 'Enter 1 to 2048 names, one per line.',
  'Укажите имя до 256 символов без переносов строк.': 'Enter a name of up to 256 characters without line breaks.',
  'Начните с целого числа от 1 до 9999999.': 'Start with a whole number from 1 to 9999999.',
  'Укажите целое количество от 1 до 64.': 'Enter a whole number from 1 to 64.',
  'Персонаж': 'Character',
}

const key = value => String(value).trim().normalize('NFC').toLowerCase()
const usedKeys = values => new Set(Array.from(values, key))
const short = (s, n) => s.slice(0, n).replace(/[\uD800-\uDBFF]$/, '').trimEnd()

export function checkedLabel(value, t = s => s) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 256 || /[\0-\x1f\x7f-\x9f\u2028\u2029]/.test(value))
    throw Error(t('Укажите имя до 256 символов без переносов строк.'))
  return value.trim()
}

export function dictionary(text, t = s => s) {
  const values = new Map()
  for (const line of text.split(/\r\n?|\n/)) {
    if (!line.trim()) continue
    const name = checkedLabel(line, t)
    if (!values.has(key(name))) values.set(key(name), name)
    if (values.size > 2048) break
  }
  if (!values.size || values.size > 2048)
    throw Error(t('Введите от 1 до 2048 имён, по одному в строке.'))
  return [...values.values()]
}

// An unnumbered first instance occupies slot 1. Keep digits which are part of
// an authored name unless that name is already in a numbered family.
function family(base, taken) {
  const head = base.replace(/ [1-9]\d*$/, '')
  return head && head !== base && (taken.has(key(head)) || taken.has(key(head + ' 1'))) ? head : base
}

function reserve(base, taken, index = 1) {
  if (index === 1 && taken.has(key(base))) index++
  for (;;) {
    const suffix = ' ' + index++
    const next = short(base, 256 - suffix.length) + suffix
    const id = key(next)
    if (!taken.has(id)) { taken.add(id); return [next, index] }
  }
}

export function numberedNames(base, count, used = [], start = 1, t = s => s) {
  if (!Number.isSafeInteger(start) || start < 1 || start > 9999999)
    throw Error(t('Начните с целого числа от 1 до 9999999.'))
  const taken = usedKeys(used)
  const root = family(checkedLabel(base, t), taken)
  return Array.from({ length: count }, () => {
    const [label, next] = reserve(root, taken, start)
    start = next
    return label
  })
}

export function freeLabel(label, used = []) {
  const taken = usedKeys(used)
  if (!taken.has(key(label))) return label
  return reserve(family(label, taken), taken)[0]
}

export function pickNames(list, count, used = [], previous = [], random = Math.random) {
  if (!list.length) return []
  const taken = usedKeys(used)
  const pool = list.slice()
  for (let i = pool.length - 1; i > 0; --i) {
    const j = Math.floor(random() * (i + 1))
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  const picked = []
  function add(name) {
    if (taken.has(key(name))) return false
    taken.add(key(name))
    picked.push(name)
    return true
  }
  // Prefer a new name, even when the original list has a single entry.
  const prior = usedKeys(previous)
  for (const name of pool) {
    if (picked.length >= count) break
    if (!prior.has(key(name))) add(name)
  }
  if (count > 1 || pool.length > 1) {
    for (const name of pool) {
      if (picked.length >= count) break
      add(name)
    }
  }
  if (picked.length === count && count > 1 && picked.every((name, i) => name === previous[i]))
    picked.push(picked.shift())
  for (const old of prior) taken.add(old)
  const cursors = new Map()
  for (let i = 0; picked.length < count; ++i) {
    const name = pool[i % pool.length]
    const [label, next] = reserve(name, taken, cursors.get(name))
    cursors.set(name, next)
    picked.push(label)
  }
  return picked
}

// Shared by Maker, the GM workshop and the palette. The unsaved draft lives
// in the form. Only the two explicit dictionary buttons update local storage.
export function namePicker({ field, base, used = [], count, external, initial, marks,
  language = 'ru', translate, buttonClass = '', storageKey = 'np.npcNames.v1' }) {
  const lang = language === 'en' ? 'en' : 'ru'
  const t = translate || (s => lang === 'en' ? npcEnglish[s] : s)
  const storage = storageKey + '.' + lang
  function part(tag, text, cls = '') {
    const item = document.createElement(tag)
    if (text) item.textContent = text
    if (cls) item.className = cls
    return item
  }
  function button(id, title, run) {
    const b = part('button', t(title), buttonClass)
    b.type = 'button'
    b.dataset.npcAction = id
    b.onclick = () => {
      message('')
      try { run() } catch (reason) { message(reason.message, true) }
    }
    return b
  }
  function message(text, bad = false) {
    status.textContent = text
    status.dataset.error = bad ? 'true' : 'false'
  }
  function quantity() {
    if (external) return external.size
    const n = typeof count === 'number' ? count : count && !count.disabled ? count.valueAsNumber : 1
    if (!Number.isInteger(n) || n < 1 || n > 64) throw Error(t('Укажите целое количество от 1 до 64.'))
    return n
  }
  const main = part('details', '', 'np-name-picker')
  main.setAttribute('translate', 'no')
  main.dataset.npcNames = ''
  const caption = part('summary')
  const row = part('div', '', 'np-name-actions')
  const start = part('input')
  start.type = 'text'
  start.inputMode = 'numeric'
  start.dataset.npcStart = ''
  start.value = '1'
  start.maxLength = 7
  const from = part('label', t('С номера'))
  from.append(start)
  const info = part('div', '', 'np-name-help')
  const status = part('div', '', 'np-name-note')
  status.setAttribute('aria-live', 'polite')
  const list = part('div', '', 'np-name-list')
  const settings = part('details', '', 'np-name-settings')
  const prompt = part('label', t('По одному имени в строке. Список хранится только на этом устройстве.'))
  const words = part('textarea')
  words.dataset.npcDictionary = ''
  words.rows = 4
  words.spellcheck = false
  let stored
  try { stored = globalThis.localStorage?.getItem(storage) } catch { /* local-only fallback */ }
  words.value = stored || lists[lang].join('\n')
  prompt.append(words)
  function save(reset) {
    if (reset) words.value = lists[lang].join('\n')
    let values
    try { values = dictionary(words.value, t) }
    catch (error) { words.focus(); throw error }
    try {
      if (reset) globalThis.localStorage.removeItem(storage)
      else globalThis.localStorage.setItem(storage, values.join('\n'))
    } catch { return message(t('Этот список можно использовать до закрытия формы. Хранилище недоступно.'), true) }
    message(t(reset ? 'Список сброшен' : 'Список сохранён'))
  }
  const choices = part('div', '', 'np-name-actions')
  choices.append(button('save', 'Сохранить список', () => save(false)),
    button('reset', 'Вернуть исходный', () => save(true)))
  settings.append(part('summary', t('Словарь')), prompt, choices)

  const edited = new Map()
  if (Array.isArray(initial)) initial.forEach((value, i) => edited.set(i, value))
  const fields = []
  let size = 0
  let previousBase, suggested
  function root() {
    if (suggested && suggested === field?.value) return previousBase
    return field?.value?.trim() || (typeof base === 'function' ? base() : base) || t('Персонаж')
  }
  function refresh() {
    let n
    try { n = quantity() } catch { return }
    const many = n > 1
    if (many && !external && n !== size) main.open = true
    if (n !== size) {
      size = n
      caption.textContent = many ? t('Имена') + ' · ' + n : t('Подобрать имя')
      random.textContent = t(many ? 'Другие имена' : 'Другое имя')
      info.textContent = t(many ? 'Проверяйте имена до создания. ID и связи задаются отдельно.' :
        'Нумерация пропускает занятые имена.')
    }
    if (external) return
    const rows = many ? n : 0
    while (fields.length > rows) fields.pop().wrap.remove()
    while (fields.length < rows) {
      const i = fields.length
      const wrap = part('label'), mark = part('span'), name = part('input')
      name.maxLength = 256
      name.dataset.npcLabel = i
      name.autocomplete = 'off'
      name.addEventListener('input', () => {
        edited.set(i, name.value)
        name.removeAttribute('aria-invalid')
      })
      wrap.append(mark, name)
      list.append(wrap)
      fields.push({ name, wrap, mark })
    }
    if (!rows) return
    const ids = marks?.(n)
    let labels
    try { labels = numberedNames(root(), n, used, 1, t) }
    catch (error) { message(error.message, true); return }
    fields.forEach(({ name, mark }, i) => {
      name.value = edited.get(i) ?? labels[i]
      mark.textContent = ids?.[i] || '#' + (i + 1)
      name.setAttribute('aria-label', t('Имя') + ' · ' + mark.textContent)
    })
  }
  function read() {
    const n = quantity()
    if (external || n === 1) return
    if (fields.length !== n) refresh()
    return fields.map(({ name }) => {
      try { return checkedLabel(name.value, t) }
      catch (reason) {
        main.open = true
        name.setAttribute('aria-invalid', 'true')
        name.focus()
        throw reason
      }
    })
  }
  function generate(random) {
    const n = quantity()
    const previous = external ? external.read() : n === 1 ? [field.value] : fields.map(f => f.name.value)
    let labels
    if (random) {
      try { labels = pickNames(dictionary(words.value, t), n, used, previous) }
      catch (error) { settings.open = true; words.focus(); throw error }
    } else {
      const index = /^\d+$/.test(start.value) ? Number(start.value) : NaN
      try { labels = numberedNames(root(), n, used, index, t) }
      catch (error) { start.focus(); throw error }
    }
    if (external) external.write(labels)
    else if (n === 1) {
      previousBase = root()
      suggested = field.value = labels[0]
      field.dispatchEvent(new Event('input', { bubbles: true }))
    } else {
      edited.clear()
      labels.forEach((value, i) => edited.set(i, value))
      refresh()
    }
  }
  const random = button('random', 'Другое имя', () => generate(true))
  const number = button('number', 'Нумеровать', () => generate(false))
  start.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) number.click()
  })
  row.append(from, number, random)
  main.append(caption, row, info, settings, status, list)
  if (typeof count === 'object' && count) count.addEventListener('input', refresh)
  field?.addEventListener('input', refresh)
  refresh()
  return { node: main, read, refresh,
    snapshot: () => fields.length ? fields.map(f => f.name.value) : undefined }
}
