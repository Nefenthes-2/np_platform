const artwork = id => new URL('../examples/art/' + id + '.png', import.meta.url).href
const library = [
  {
    key: 'crossing', title: 'Мост в тумане', rules: 'Переправа', kind: 'Путешествие и бой',
    description: 'Проведите Иру и Льва через мост. На привале зарядите пращу, в бою сбейте щит гоблина и зажгите фонарь на другом берегу.',
    party: '2 путника', map: '11 × 6 клеток', time: 'Три режима',
  },
  {
    key: 'lighthouse', title: 'Маяк перед туманом', rules: 'Вахта', kind: 'Совместная игра',
    description: 'Ира несёт ключ, Лев дежурит у щита. Пройдите по настилу, передайте ключ и дважды настройте свет, пока туман не скрыл берег.',
    party: '2 техника', map: '5 × 3 клетки', time: 'Один раунд',
  },
  {
    key: 'barfight', title: 'Barfight', rules: 'Драка в таверне', kind: 'Тактический бой',
    description: 'Человек, гоблин и бармен сходятся у стойки. Подойдите вплотную и атакуйте. У каждого четыре очка действия за ход.',
    party: '3 участника', map: '5 × 10 клеток', time: 'По ходам',
  },
  {
    key: 'workshop', title: 'Общая мастерская', rules: 'Мастерская', kind: 'Свободный режим',
    description: 'Пропуск открывает новое действие. Передайте его другому мастеру через поле owner и проследите, как меняются уровень и доступные умения.',
    party: '2 мастера', map: 'Без карты', time: 'Без очереди',
  },
]

export function mountLibrary(root) {
  const $ = selector => root.querySelector(selector)
  let selected
  function select(story) {
    selected = story
    const training = story.key !== 'workshop'
    $('[data-operation=practice]').hidden = !training
    $('[data-operation=play]').classList.toggle('np-primary', !training)
    $('#story-hint').textContent = training
      ? 'За игрока вы управляете всей группой. Тренировка без сохранения.'
      : 'Передачей пропуска в этой мастерской управляет ведущий.'
    for (const button of root.querySelectorAll('[data-story]'))
      button.setAttribute('aria-pressed', String(button.dataset.story === story.key))
    $('#scene-art').src = artwork(story.key)
    for (const field of ['title','description','party','map','time'])
      $('#story-' + field).textContent = story[field]
    $('#rules').textContent = story.rules
  }

  for (const story of library) {
    const button = document.createElement('button')
    button.dataset.story = story.key
    const img = document.createElement('img')
    img.src = artwork(story.key)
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
