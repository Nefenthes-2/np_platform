import { library } from './catalog.js'

const artwork = story => new URL('../examples/art/' + story.cover, import.meta.url).href

const normalize = value => value.toLowerCase().replaceAll('ё', 'е').replace(/(\d)\s*[xх×]\s*(?=\d)/g, '$1×')

// Reveal the selected entry without scrolling the surrounding page on a phone.
function reveal(list, active) {
  if (!active || list.scrollHeight <= list.clientHeight) return
  const panel = list.getBoundingClientRect(), item = active.getBoundingClientRect()
  if (item.top < panel.top) list.scrollTop += item.top - panel.top - 2
  else if (item.bottom > panel.bottom) list.scrollTop += item.bottom - panel.bottom + 2
}

function shelfSearch(list, entries, translate, select) {
  const box = document.createElement('label')
  box.className = 'np-shelf-search'
  const input = document.createElement('input')
  input.type = 'search'
  input.autocomplete = 'off'
  input.placeholder = translate('Поиск кампаний')
  input.setAttribute('aria-label', input.placeholder)
  const count = document.createElement('output')
  count.setAttribute('aria-live', 'polite')
  const empty = document.createElement('p')
  empty.className = 'np-shelf-none'
  empty.textContent = translate('Совпадений нет. Текущий выбор сохранён.')
  empty.hidden = true
  box.append(input, count)
  list.before(box, empty)
  const available = '[data-story]:not([hidden])'
  function filter() {
    const words = normalize(input.value).split(/\s+/).filter(Boolean)
    let first, total = 0
    for (const [story, button] of entries) {
      const fields = [story.kind, story.party, story.map, story.time, story.description]
      const text = normalize([story.key, story.title, story.rules, story.since, story.tags, ...fields,
        ...fields.map(value => translate(value))].join(' '))
      button.hidden = !words.every(word => text.includes(word))
      if (!button.hidden) {
        first ??= story
        total++
      }
    }
    count.textContent = total + ' / ' + entries.length
    empty.hidden = total > 0
    const active = list.querySelector(available + '[aria-pressed=true]')
    if (!active && first) select(first)
    else reveal(list, active)
  }
  input.addEventListener('input', filter)
  box.parentElement.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return
    if (event.key === 'Escape' && input.value) {
      event.preventDefault()
      input.value = ''
      filter()
    } else if (event.target === input && ['ArrowDown', 'Enter'].includes(event.key)) {
      event.preventDefault()
      list.querySelector(available)?.focus()
    }
  })
  count.textContent = entries.length + ' / ' + entries.length
}

export function mountLibrary(root, translate = text => text) {
  const $ = selector => root.querySelector(selector)
  let selected
  function select(story) {
    selected = story
    if ($('[data-operation=practice]')) {
      const training = story.key !== 'workshop'
      $('[data-operation=practice]').hidden = !training
      $('[data-operation=play]').classList.toggle('np-primary', !training)
      $('#story-hint').textContent = translate({
        loot: 'За Иру выберите «Взять алую» и укажите находку (2, 3). Львом возьмите синюю там же.',
        farhex: 'Выберите «Шаг» и дважды нажмите на веху (14, 4). Координаты следующих остановок есть на вкладке «Путь».',
        watch5: 'Выберите «Дуэль» за Раду и «Стойкость» за Мирона. Вернитесь к Раде и нажмите «Осмотреть настил».',
        tidegate: 'Начните с Иры. Идите по мосту к отметке «Двор» (20, 8). В тренировке вы управляете обоими героями.',
        parcel: 'В тренировке вы курьер. Для сохранения откройте стол за ведущего.',
        arena: 'Тренировка за Иру. Лев ответит после вашего хода.',
        outpost: 'Вы за Иру и Льва. Передайте ход напарнику или завершите ход всей команды. Противник ответит через четыре секунды.',
        relay: 'В тренировке вы играете за обе стороны. Для игры вдвоём откройте стол за ведущего и назначьте каждому по два героя.',
        workshop: 'Передачей пропуска в этой мастерской управляет ведущий.',
      }[story.key] ?? 'В тренировке вы управляете группой. Для сохранения откройте стол за ведущего.')
    }
    for (const button of root.querySelectorAll('[data-story]'))
      button.setAttribute('aria-pressed', String(button.dataset.story === story.key))
    revealSelection()
    $('#scene-art').src = artwork(story)
    for (const field of ['title','description','party','map','time'])
      $('#story-' + field).textContent = field === 'title' ? story.title : translate(story[field])
    $('#rules').textContent = story.rules
  }

  const list = $('.np-shelf-list'), entries = []
  for (const story of library) {
    const button = document.createElement('button')
    button.dataset.story = story.key
    const img = document.createElement('img')
    img.src = artwork(story)
    img.alt = ''
    const lines = document.createElement('span')
    const title = document.createElement('b')
    title.textContent = story.title
    const small = document.createElement('small')
    small.textContent = translate(story.kind)
    lines.append(title, small)
    button.append(img, lines)
    button.onclick = () => select(story)
    list.append(button)
    entries.push([story, button])
  }
  const revealSelection = () => reveal(list, list.querySelector('[data-story][aria-pressed=true]'))
  shelfSearch(list, entries, translate, select)
  // Reflow can move a selected game to a different row in landscape.
  new ResizeObserver(revealSelection).observe(list)
  select(library[0])
  return () => selected
}
