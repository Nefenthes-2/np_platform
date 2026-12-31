// A route lists the first step of each chapter, in teaching order. The
// order inside a chapter always comes from the source booklet.
export const topics = [
  ['start', 'Первые шаги', 'Выберите сторону стола и сыграйте первую партию.',
    'np9-start np9-profile bridge studio-copy studio-open cargo-save 13-settings'],
  ['adventure', 'Приключения', 'Маршруты, торговля, посылки и разные исходы заданий.',
    'lt51-open travel-one travel-two trade travel-three delivery watch cargo-one'],
  ['map', 'Карта и движение', 'Сетка, путь, общая клетка и переход в бой.',
    'fh51-start v51-file t95-wall map-north library pick group-start share-aim gate-shelf gate-d travel/library travel/fight travel/contest'],
  ['combat', 'Бой и очередь', 'Ходите по одному, ведите команду и выбирайте цели на поле.',
    'tu60-outpost tu60-relay tn7-status w551-open outpost two-choices round pushed combat-outpost combat-rescue arena-options combat-arena host-duel combat-duel bar relay-shelf'],
  ['table', 'Игровой стол', 'Панели, рисование и совместная работа на карте.',
    'dk60-start pm7-start pm7-cell pm7-scale qs7-outpost t95-import ir60-start mt60-speaker mt60-import ps9-open desk orders pencil free-mode'],
  ['lead', 'Ведущему', 'Правьте мир, меняйте правила и управляйте видимостью.',
    'qp60-blank we7-start we7-workshop mo7-open t95-open pv60-start pv60-room np9-new np9-damage pa94-open 00-play 05-stamp host-scout host-check story grant signal'],
  ['room', 'Комната и связь', 'Приглашения, роли, совместная игра и восстановление стола.',
    'np9-online t95-players tp7-start 08a-host host-room host-chat remote-wait relay-rights server-open server-play server-impact server-disconnected lan travel/for-gm'],
  ['trips', 'Вылазки', 'Создайте место встречи, наполните его и вернитесь к кампании.',
    'tpl-open-sample tpl-shelf tpl-objects tpl-on-map tpl-active tpl-delete tpl-author trip-shelf detour-shelf'],
  ['maker', 'Правила в NP Maker', 'Типы, формулы, эффекты и действия в визуальном редакторе.',
    'pm9-blank pm9-capture badge ability formula types function priority initiative volley inside'],
  ['world', 'Карты в NP Maker', 'Подгоните сетку, скопируйте часть карты, расставьте героев и свяжите зоны порталами.',
    'in60-loot in60-outpost ed7-project ed7-objects mk51-open mk51-cell fr61-outpost fr61-expedition ca61-open ca61-grid ca61-sample ca61-fixed ca61-apply zl51-start pg51-library pg51-keys-reset maker-north maker-gate maker-travel maker-shelf editor-tract editor-bridge editor-beacon travel/modes'],
  ['packs', 'Пакеты и обмен', 'Сравните цены маяка, передайте правки и смените владельца комнаты.',
    'pg51-packs-library pm-open pm-history pm-north pr-file pr-paid pr-tools pw-room pw-give pw-owner'],
  ['sound', 'Звук и события', 'Настройте музыку, реплики и сигнал по условию.',
    'mt60-story mt60-mode mt60-handoff t95-music audio signal-rule sound-mix sound-event sound-set sound-every sound-twice'],
  ['observatory', 'Обсерватория', 'Соберите собственную игру без боя и карты и проверьте оба исхода.',
    'observatory-counter observatory-button observatory-variant observatory-night observatory-endings'],
  ['performance', 'Проверка отклика', 'Сравните работу камеры, длинные маршруты и управление с клавиатуры.',
    'perf-map perf-route perf-control'],
]

const buttonGroups = {
  mk: ['Правила и сущности', 'Автор'],
  pr: ['Проекты и карты', 'Автор'],
  rn: ['Игровой стол', 'Ведущий и игрок'],
  au: ['Звук', 'Ведущий и игрок'],
}

const order = new Map()
for (const [id, , , first] of topics) {
  first.split(' ').forEach((key, index) => order.set(key, { topic: id, index }))
}

function audience(role) {
  const who = role.toLowerCase()
  const roles = []
  if (/автор|maker/.test(who)) roles.push('author')
  if (/ведущ|владел/.test(who)) roles.push('host')
  if (/игрок|гост|трениров|получател|обычная партия/.test(who)) roles.push('player')
  return roles
}

const migration = {
  start: 'В главном меню NP Platform выберите «Runner» → «Библиотека». Для тренировки выберите «За игрока». Проекты создают в разделе NP Maker.',
  adventure: 'Для этих маршрутов откройте «За игрока» в NP Runner. Силы в свободном пути теперь восстанавливаются после шага. Расходники и награды сохраняются.',
  map: 'В свободном путешествии можно остановиться на видимом товарище. Перед боем отряд займёт свободные клетки. Учитывайте запреты прохода в правилах автора.',
  combat: 'Цель на карте теперь можно выбрать правой кнопкой мыши. Ход передаётся по правилам очереди текущей кампании.',
  table: 'Откройте настройки Runner, чтобы изменить раскладку, тему и вид фигур. Правый щелчок по клетке открывает меню, в котором можно добавить фигуру или оставить отметку.',
  lead: 'Запустите NP Runner за ведущего. Параметры, разрешённые автором, доступны в «Ведущий» → «Параметры партии». Определения редактируются в NP Maker.',
  room: 'Ведущего назначают в комнате. Смена роли сохраняет компьютер владельца. Для переноса самой комнаты есть отдельная передача хоста.',
  trips: 'Шаблоны вылазок можно подготовить в NP Maker и использовать в NP Runner. Держите сохранение основной партии для возврата.',
  maker: 'В NP Maker используйте «Проекты» → «Открыть копию». Для пробы черновика нажмите F5.',
  world: 'Откройте «Проекты» в NP Maker. Форма карты доступна на вкладке «Карта», настройки движения и очереди — в «Кампания».',
  packs: 'Для изменения порядка в партии откройте «Комната» → «Пакеты». Предложение удалённого ведущего подтверждает владелец.',
  sound: 'Ведущий выбирает общую музыку и записи всех режимов через ноту. Динамик регулирует местную громкость. Прежние шаги о выборе музыки каждым игроком можно пропустить.',
  observatory: 'Для сборки откройте отдельный NP Maker. Готовую «Обсерваторию» можно скачать в уроке и открыть через «Своя кампания» в NP Runner.',
  performance: 'Для собственного сравнения используйте один размер окна и один компьютер. Прежние замеры не характеризуют эту версию.',
}

export function adjustment(chapter, step, version) {
  if (step.version === version || step.photoVersion) return ''
  if (chapter.buttons) return 'Это проверка прежнего интерфейса. Названия и расположение кнопок могли измениться. Используйте копию проекта.'
  if (chapter.key === 'travel/library' || chapter.key === 'travel/fight' || step.id === 'travel/guest') {
    return 'В нынешних «Пяти путниках» после каждого шага в путешествии снова 1000 энергии. Сверяйте расход по цене и числу шагов. В бою энергия тратится до начала нового хода.'
  }
  if (chapter.key === 'travel/contest')
    return 'Два намерения на свободную клетку по-прежнему проверяет ведущий. Если товарищ уже виден на клетке, в свободном режиме можно намеренно остановиться на одной клетке с ним.'
  if (chapter.key === 'lan')
    return 'На обоих компьютерах нужен NP Runner одной версии. Адрес и пароль берите у хозяина своей комнаты. Используйте отдельную учебную партию.'
  if (chapter.key === 'studio-copy' || chapter.key === 'studio-open')
    return 'Начинайте в NP Maker. Для игры в NP Runner перенесите файл .npprj. Между приложениями можно переключаться независимо.'
  if (chapter.key === '08a-host')
    return 'Команда «Передать роль» меняет ведущего. Для передачи комнаты другому компьютеру откройте отдельный урок «Передача хоста».'
  if (chapter.key === '13-settings') return 'Язык, оформление и клавиши выбираются для вашего окна.'
  if (chapter.key.startsWith('server-')) return 'Работайте с отдельной учебной комнатой. После остановки сервера и восстановления сохранения проверьте назначения персонажей.'
  if (chapter.key === 'cargo-save') return 'Для сохранения откройте «За ведущего». Чтобы продолжить, используйте тот же проект .npprj и сохранение .npsave.'
  return migration[chapter.topic] || ''
}

const seeAlso = {
  'pm7-start': 'pm7-cell', 'pm7-cell': 'pm7-scale', 'pm7-scale': 'qs7-outpost',
  'qs7-outpost': 'tu60-outpost', 'tp7-start': 'tu60-relay', 'mo7-open': 't95-open',
  'tu60-outpost': 'tu60-relay', 'tu60-relay': 'tn7-status', 'tn7-status': 'relay-shelf', 'qp60-blank': 'we7-start',
  'we7-start': 'we7-workshop', 'we7-workshop': 't95-open',
  'pv60-start': 'pv60-room', 'pv60-room': 'pa94-open', 'ir60-start': 't95-players',
  'in60-loot': 'in60-outpost', 'in60-outpost': 'ed7-project',
  'ed7-project': 'ed7-objects', 'ed7-objects': 'mk51-open', 'pg51-packs-library': 'pm-open',
  'mt60-story': 'mt60-speaker', 'mt60-speaker': 'mt60-import', 'mt60-import': 'mt60-mode',
  'mt60-mode': 'mt60-handoff', 'mt60-handoff': 't95-music',
  'lt51-open': 'fh51-start', 'fh51-start': 'w551-open', 'w551-open': 'outpost',
  'mk51-open': 'mk51-cell', 'mk51-cell': 'fr61-outpost', 'fr61-outpost': 'fr61-expedition',
  'fr61-expedition': 'ca61-open', 'ca61-open': 'ca61-grid', 'ca61-grid': 'ca61-sample',
  'ca61-sample': 'ca61-fixed', 'ca61-fixed': 'ca61-apply', 'ca61-apply': 'zl51-start', 'zl51-start': 'pg51-library', 'pg51-library': 'pg51-keys-reset', 'pg51-keys-reset': 'v51-file',
  'v51-file': 'np9-online', 't95-open': 't95-wall', 't95-wall': 't95-import', 't95-import': 'ir60-start', 't95-players': 't95-music',
  't95-music': 'np9-online', 'audio': 't95-music', 'np9-start': 't95-open', 'np9-profile': 'dk60-start', 'dk60-start': 'np9-start', 'np9-online': '08a-host',
  'np9-new': 'np9-damage', 'np9-damage': 'pa94-open', 'pa94-open': 'pm9-blank', 'ps9-open': 'np9-online',
  'pm9-blank': 'pm9-capture', 'pm9-capture': 'studio-open',
  'travel/library': 'library', 'travel/fight': 'group-start', 'travel/contest': 'share-aim',
  'travel/for-gm': '08a-host', '08a-host': 'pw-owner', 'host-room': '08a-host', lan: 'server-open',
  'travel/modes': 'maker-travel', 'editor-tract': 'maker-north', 'editor-bridge': 'maker-gate',
  'combat-duel': 'host-duel', 'combat-outpost': 'volley', 'combat-rescue': 'combat-outpost',
  'studio-copy': 'studio-open', 'studio-open': 'pm-open', 'cargo-save': 'server-disconnected',
  'pm-open': 'pr-file', 'pr-paid': 'pr-tools', 'pw-room': '08a-host',
  'observatory-counter': 'observatory-night', 'observatory-night': 'observatory-counter',
  'sound-mix': 'signal-rule', 'signal-rule': 'sound-event', 'maker-travel': 'library',
}

export function catalogue(steps) {
  const bySection = new Map()
  const extra = ['new', 'Новые уроки', 'Дополнительные главы этого выпуска.']
  for (const step of steps) {
    const group = step.buttons ? 'button/' + step.buttons + '/' + step.section
      : step.lesson ? 'lesson/' + step.lesson : 'studio/' + step.section
    if (!bySection.has(group)) {
      const key = step.lesson || step.id
      const { topic, index } = order.get(key) || { topic: extra[0], index: bySection.size }
      const buttons = step.buttons
      const role = buttons ? buttonGroups[buttons][1] : step.role ||
        (topic === 'world' ? 'Автор' : topic === 'room' ? 'Ведущий и игрок' : 'Игрок')
      const chapter = {
        key, topic: buttons ? 'button-' + buttons : topic, index, buttons, title: step.section,
        role, roles: key.startsWith('pw-') ? ['host', 'player'] : audience(role), demo: step.demo, client: step.client,
        intro: step.intro, start: step.start, time: step.time, steps: [],
      }
      bySection.set(group, chapter)
    }
    const chapter = bySection.get(group)
    const { lesson, section, demo, client, buttons, intro, start, time, role, ...row } = step
    if (role && role !== chapter.role) row.role = role
    chapter.steps.push(row)
  }
  const chapters = [...bySection.values()]
  const menu = [extra, ...topics, ...Object.entries(buttonGroups).map(([id, [label]]) =>
    ['button-' + id, label, 'Исторические проверки элементов интерфейса.'])]
    .filter(([id]) => chapters.some(c => c.topic === id))
    .map(([id, label, hint]) => ({ id, label, hint, buttons: id.startsWith('button-') }))
  const positions = new Map(menu.map((g, i) => [g.id, i]))
  chapters.sort((a, b) => positions.get(a.topic) - positions.get(b.topic) || a.index - b.index)
  const links = new Map(chapters.map(c => [c.key, c.steps[0].id]))
  for (const c of chapters) {
    c.related = links.get(seeAlso[c.key])
    delete c.index
  }
  return { menu, chapters }
}
