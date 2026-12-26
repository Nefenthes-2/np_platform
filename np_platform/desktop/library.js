import { library } from './catalog.js'

const artwork = story => new URL('../examples/art/' + story.cover, import.meta.url).href

export function mountLibrary(root) {
  const $ = selector => root.querySelector(selector)
  let selected
  function select(story) {
    selected = story
    const training = story.key !== 'workshop'
    $('[data-operation=practice]').hidden = !training
    $('[data-operation=play]').classList.toggle('np-primary', !training)
    $('#story-hint').textContent = training
      ? (story.key === 'parcel' ? 'В тренировке вы курьер. Для сохранения откройте стол за ведущего.' : story.key === 'arena' ? 'Тренировка за Иру. Лев ответит после вашего хода.' :
        'В тренировке вы управляете группой. Для сохранения откройте стол за ведущего.')
      : 'Передачей пропуска в этой мастерской управляет ведущий.'
    for (const button of root.querySelectorAll('[data-story]'))
      button.setAttribute('aria-pressed', String(button.dataset.story === story.key))
    $('#scene-art').src = artwork(story)
    for (const field of ['title','description','party','map','time'])
      $('#story-' + field).textContent = story[field]
    $('#rules').textContent = story.rules
  }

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
    small.textContent = story.kind
    lines.append(title, small)
    button.append(img, lines)
    button.onclick = () => select(story)
    $('.np-shelf-list').append(button)
  }
  select(library[0])
  return () => selected
}
