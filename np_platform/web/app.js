import { chooseBlank } from '/desktop/blank-dialog.js'
import { library as examples } from '/desktop/catalog.js'
import { installHints } from '/desktop/hints.js'
import { freeEscape } from '/desktop/escape.js'
import { lineIcon } from '/desktop/launch-icons.js'
import { mountSound } from '/desktop/sound.js'
import { mountQuestion } from '/desktop/question.js'
import { mountLibrary } from '/desktop/library.js'
import { mountRunner } from '/packages/runner/view.js'
import { mountPreferences } from '../packages/runner/ui/preferences.js'
import { t, readLanguage, setLanguage } from '../packages/runner/locale.js'
import { connect } from './bridge.js'
import { serverControls } from './controls.js'
import { mountRecovery } from './recovery.js'

installHints()
const $ = selector => document.querySelector(selector)
document.documentElement.lang = readLanguage()
// Only the marked static shell is translated here, before any project or player data is mounted.
for (const node of document.querySelectorAll('[data-i18n]')) node.textContent = t(node.textContent)
for (const node of document.querySelectorAll('[data-i18n-aria]'))
  node.setAttribute('aria-label', t(node.getAttribute('aria-label')))

const selected = mountLibrary($('#library'), t)
const ask = mountQuestion(t, { pretranslated: true })
const parent = $('.np-context')
const sound = mountSound(parent, {
  exchange: (op, payload, sessionId) => bridge.invoke('exchange', { op, payload, sessionId }),
})
mountPreferences(parent, {
  sound, language: readLanguage(),
  onLanguage(next, pack) {
    if (!bridge?.canReload() || !setLanguage(next, pack, true)) return false
    location.reload()
  },
})

const notes = {
  loot: [
    'Ирой выберите «Взять алую» и укажите «Находку» в (2, 3). Львом возьмите синюю на той же клетке. В каждой сумке одно место.',
    'На вкладке «Вахта» можно выложить линзу на сушу или передать её напарнику рядом, если его сумка свободна.',
    'Выберите «Идти» и проведите обоих через мост (5, 3). С (8, 2) зажгите алый фонарь (9, 2), с (8, 4) — синий (9, 4).',
    'Когда паром придёт, проверьте итог на вкладке «Вахта». Для повтора оба героя выбирают «Новая вахта».',
  ],
  farhex: [
    'Выберите Аду и «Шаг». Дважды нажмите на веху (14, 4), затем на (24, 12). Сдвигайте карту зажатым колесом мыши.',
    'На вкладке «Путь» смотрите следующую остановку. У родника (36, 20) нажмите «Набрать». У ловца ветра (72, 42) нажмите «Поймать».',
    'Идите по золотой тропе или сверните за пыльцой на (90, 46). Если сил мало, выберите «Привал», затем снова «Шаг».',
    'В дальнем углу (127, 95) нажмите «Посеять». Если собрали пыльцу, сад зацветёт серебром.',
  ],
  watch5: [
    'В тренировке вы играете за двоих. Выберите для Рады «Дуэль» или «Оборона», для Мирона «Стойкость» или «Реакция».',
    'За Раду нажмите «Осмотреть настил». Договоритесь, кто ходит первым при равной инициативе героев. Этим героем нажмите «Начать бой».',
    'Радой выберите «Удар мечом», Мироном «Священное пламя». Укажите налётчика. Пока бой идёт, завершайте ход после действия. Налётчик действует сам.',
    'Проверьте результаты на вкладке «Броски». Мирон может потратить ячейку на «Лечение ран». После победы решите за каждого, тратить ли кость хитов, затем выберите «Устроить ночлег».',
  ],
  tidegate: [
    'Ведите Иру по мосту к отметке «Двор» (20, 8). Нажмите «Войти во двор». Оба дозорных перейдут на поле боя с шестиугольными клетками.',
    'Ирой дойдите до (5, 4), затем правой кнопкой нажмите на стража (9, 4) и выберите «Выстрел». Передайте ход Льву.',
    'Львом встаньте на (5, 5) и выстрелите ещё раз. После снятия печати нажмите «Выйти к воротам». На лестнице (30, 7) откройте ворота.',
  ],
  'travel-five': [
    'В тренировке вам доступны все пять путников. За сетевым столом ведущий назначает героев. Щёлкните по своему герою на карте или по его портрету в отряде.',
    'Выберите Иру и дважды нажмите стрелку вниз. Ира встанет рядом со Львом на одной клетке (2, 4). Оба шага учтены, энергия восстановлена до 1000. Число на фишке показывает размер группы.',
    'Щёлкните по группе, выберите Льва и нажмите вправо. Для длинного пути перетащите Льва на другую клетку. Проверьте цену и нажмите «Пройти маршрут». Esc отменяет выбор.',
    'Откройте журнал клавишей J и раскройте строку «Путь». Чат и журнал можно перетаскивать за заголовки. В путешествии ходы передавать не нужно.',
    'Соберите группу снова. Выберите «Путешествие» → «Бой» или дойдите до (33, 2). В начале боя герои разойдутся без затрат. Ходит Ира. Нажмите «Завершить ход» или T (Е), чтобы передать ход Льву.',
  ],
  expedition: [
    'Сдвигайте карту за фон, меняйте масштаб колесом. Под картой нажмите «Aa» и выберите подписи. В «Авто» мелкие числа при отдалении исчезают.',
    'На вкладке «Застава» поговорите со смотрителем и примите заказ. Для мирного пути купите грамоту отряду. В «Рюкзаке» можно взять трубу для разведки.',
    'Двигайтесь вправо по ряду 47. Если начался бой, сбейте щит и выберите «Путешествие».',
    'С соседней клетки зажгите башню в (33, 46). Откройте «Путь», вернитесь на заставу и сдайте заказ. Оставшиеся четыре вехи доступны в любое время.',
  ],
  arena: [
    'В тренировке Ира действует первой. Выберите атаку или манёвр и укажите цель на поле.',
    'После завершения хода противник примет решение. Следите за журналом, оставшимися ресурсами и здоровьем.',
    'Для игры вдвоём ведущий может сменить режим на дуэль и назначить каждого бойца своему игроку.',
  ],
  parcel: [
    'Откройте «Бланк». Выберите Проводника или Механика, вложите два очка и начните смену.',
    'Встаньте рядом со входом (10, 4) и пройдите в дверь. На складе обогните стеллажи снизу. Вскройте ячейку (8, 4).',
    'Вернитесь через дверь у левого края склада. Передайте посылку мастеру на западе двора (2, 3).',
  ],
  outpost: [
    'За Иру нажмите правой кнопкой на Разведчика, выберите «Залп», добавьте Метателя и подтвердите действие под картой.',
    'Передайте ход Льву. Используйте «Заслон» и «Таран» по Метателю. Завершите ход команды. В тренировке через 4 секунды появится итог ответа. Его можно перечитать в журнале.',
    'Следите за количеством зарядов защиты и за резервистом. Поднять товарища можно один раз за схватку.',
  ],
  relay: [
    'В тренировке вы играете за обе стороны. Выберите «За игрока». Ира и Лев идут на золотые посты Запада, Нина и Борис — на голубые посты Востока.',
    'Правой кнопкой нажмите на (4, 1), выберите «Идти» и подтвердите маршрут Иры. Нажмите «Передать ход · Лев» и проведите Льва на (4, 5).',
    'Нажмите «Завершить ход команды». Проведите Нину на (6, 1), передайте ход Борису и отправьте его на (6, 5). Завершите ход Востока.',
    'Во втором раунде поднимите флаг за Иру, передайте ход Льву и поднимите второй флаг. Итог появится в листе отряда.',
  ],
  crossing: [
    'Начните за игрока. В меню режима выберите «Привал», зарядите пращу Иры и вернитесь в «Путешествие».',
    'Переместите Иру на мост в клетку (4, 2). Начнётся бой. Дважды выберите «Бросок камня» и гоблина. С заряженной пращой этого хватит, чтобы сбить щит.',
    'Без привала передайте ход Льву. Он может подойти на (3, 3) и сделать третий бросок.',
    'Вернитесь в «Путешествие». Проведите Иру на (8, 2), нажмите «Зажечь фонарь» и выберите фонарь.',
  ],
  lighthouse: [
    'Выберите «Шаг». Отведите Иру на (1, 1), затем на (2, 1). Для каждого шага нажмите «Сделать шаг».',
    'Передайте ключ Льву и завершите ход Иры.',
    'Лев выбирает «Настроить» и щит маяка. Повторите настройку, чтобы зажечь свет.',
  ],
  barfight: [
    'Шагните человеком на (2, 2), затем на (2, 3). По диагонали тоже можно.',
    'Выберите удар и гоблина. После удара завершите ход и попробуйте укус гоблина.',
    'При нуле здоровья ведущий убирает бойца из очереди через его лист. Фигура остаётся на месте.',
  ],
  workshop: [
    'Здесь нет карты и очереди. Выберите первого мастера и действие «Показать пропуск».',
    'В «Объектах» откройте лист пропуска. Поменяйте владельца на второго мастера.',
    'Проверьте, кому теперь доступно действие пропуска.',
  ],
}
let panel = 'library', status, runner, bridge, busy = false
const notice = $('#np-note')
const interrupted = $('#transport')

function notify(reason, info = false) {
  notice.toggleAttribute('data-info', info === true)
  $('#np-note span').textContent = reason?.message || String(reason)
  notice.hidden = false
}
$('#np-note button').onclick = () => { notice.hidden = true }
window.addEventListener('unhandledrejection', event => notify(event.reason))

function stopped() {
  sound.reset()
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close()
  document.body.dataset.stopped = 'true'
  $('#lost-title').textContent = t('Сервер остановлен')
  $('#transport p').textContent = t('Эту вкладку можно закрыть. Чтобы снова открыть библиотеку, запустите NP Runner Web.')
  $('#transport button').hidden = true
  interrupted.showModal()
  document.title = t('NP Runner · Сервер остановлен')
}

function network(error) {
  if (document.body.dataset.stopped) return
  if (error) {
    const closed = error.status === 410
    const state = runner?.transport(closed ? 'closed' : 'retry')
    $('#lost-title').textContent = state?.[1] ?? (closed ? t('Связь прервана') : t('Восстанавливаем связь…'))
    $('#transport p').textContent = state?.[2] ?? (closed ? t('Стол закрыт для этой вкладки. Откройте его заново.')
      : t('Ждём восстановления связи.'))
    if (!interrupted.open) interrupted.showModal()
  } else if (interrupted.open) {
    interrupted.close()
    runner?.transport('back')
  }
}
interrupted.oncancel = event => event.preventDefault()
$('#transport button').onclick = () => location.reload()

async function latestBackup() {
  const button = $('#np-recover')
  const guest = () => !status.practice && ['client', 'disconnected'].includes(status.connection)
  if (!bridge?.recover || guest()) { button.hidden = true; return }
  try {
    const { items } = await bridge.manage('backupList')
    if (guest()) return
    const latest = items[0]
    button.hidden = !latest
    if (latest) $('#np-recover small').textContent = latest.name + ' · ' + new Date(latest.time).toLocaleString(t('ru-RU'))
  } catch (error) {
    if (!guest() && !document.body.dataset.stopped) notify(error)
  }
}

async function recover(item) {
  const before = bridge.marker()
  if (status.connection !== 'offline' && !await ask({
    message: t('Восстановить партию «{name}»?', { name: item.name }), action: t('Восстановить'),
    detail: status.practice ? t('Тренировка завершится. Её прогресс будет потерян.') :
      t('Текущая партия будет сохранена и заменена выбранной копией. Игроки этой комнаты отключатся.'),
  })) return false
  await bridge.recover(item.id, before)
  $('#server-panel').close()
  show('runner')
  if (item.room) {
    notify(t('Создайте комнату с новым паролем, пригласите игроков и заново подтвердите персонажей.'), true)
    requestAnimationFrame(() => runner.showRoom())
  } else notify(t('Партия восстановлена. Вы можете продолжать игру.'), true)
  return true
}

function context() {
  sound.update(status,panel === 'runner')
  const title = status.view?.name || ''
  const mode = {
    local: t('За столом'), disconnected: t('Связь прервана'),
    host: status.view?.role === 'player' ? t('Владелец · игрок') : t('Ведущий'),
    client: status.view?.role === 'gm' ? t('Ведущий · в гостях') : t('Игрок'),
  }
  $('#context').textContent = panel === 'runner' ? title : ''
  $('#session-state').textContent = status.practice ? t('Игрок · тренировка') : mode[status.connection] || t('Этот компьютер')
  const guest = !status.practice && ['client', 'disconnected'].includes(status.connection)
  $('#np-server').hidden = !bridge?.manage || guest
  const projectHint = $('#server-project-hint')
  if (projectHint) {
    projectHint.hidden = !status.needsProject
    $('#server-save').setAttribute('aria-describedby', projectHint.hidden ? 'server-advice' : 'server-advice server-project-hint')
  }
  $('[data-operation=blank]').hidden = guest || !!bridge?.api.web.joinPort
  if (guest) $('#np-recover').hidden = true
  $('#guest-options').hidden = !guest
  $('#library .np-options:not(#guest-options)').hidden = guest
  $('#library').classList.toggle('np-joined', guest)
  $('#session-state').toggleAttribute('data-offline', status.connection === 'disconnected')
  $('[data-operation=resume]').hidden = !status.view && status.connection !== 'disconnected'
  $('[data-operation=resume] small').textContent = title || t('Вернуться в комнату')
  document.title = 'NP Runner · ' + (panel === 'library' ? t('Кампании') : title || t('Игровой стол'))
}

function show(next) {
  panel = next
  for (const section of document.querySelectorAll('body > main > section')) section.hidden = section.id !== next
  for (const tab of document.querySelectorAll('.np-head [data-tab]')) {
    if (tab.dataset.tab === next) tab.setAttribute('aria-current', 'page')
    else tab.removeAttribute('aria-current')
  }
  if (next === 'runner') runner.update(status)
  else void latestBackup()
  context()
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
}

function change(next) {
  if (next.autosaveError && next.autosaveError !== status?.autosaveError) notify(t(next.autosaveError))
  if (notice.hasAttribute('data-info') && (next.connection === 'host' || next.view?.revision !== status?.view?.revision))
    notice.hidden = true
  if (panel === 'library' && next.message && next.connection === 'offline' &&
    ['client', 'host'].includes(status?.connection)) notify(t(next.message))
  const replaced = status?.view?.sessionId !== next.view?.sessionId
  status = next
  if ((panel === 'runner' || replaced) && runner) runner.update(status)
  context()
}

function confirmReplacement() {
  if (status.connection === 'offline' || (status.connection === 'local' && !status.editedSetup &&
      !status.excursion && !status.editedGenerators && !status.view?.revision)) return true
  const hosting = status.connection === 'host'
  return ask({
    message: status.practice ? t('Завершить тренировку?') : t('Сменить партию?'),
    detail: status.practice ? t('Прогресс этой тренировки не сохраняется. Открыть другую партию?') :
      (hosting ? t('Комната закроется. Игроки отключатся.') + ' ' : '') +
      (status.excursion ? t('Будут заменены вылазка и приостановленная кампания. Сначала сохраните партию, если хотите к ним вернуться.') :
        t('Прогресс на этом столе будет заменён. Если он нужен, сначала сохраните партию.')),
  })
}

function pick(save, accept) {
  const chooser = document.createElement('input')
  chooser.type = 'file'
  chooser.accept = accept ?? (save ? '.npsave,.bak' : '.npprj,.json,.npscript,.bak')
  return new Promise(resolve => {
    chooser.onchange = () => resolve(chooser.files[0])
    chooser.oncancel = () => resolve(null)
    chooser.click()
  })
}

function library() {
  // Navigating away releases an invited guest's seat after the reload grace period.
  if (bridge.api.web.joinPort && status.connection === 'offline') location.replace('/')
  else show('library')
}

async function leaveRoom() {
  if (!['client', 'disconnected'].includes(status.connection) || status.practice) return
  const before = status.me
  if (!await ask({ message: t('Выйти из комнаты?'), action: t('Выйти'),
    detail: t('Чтобы вернуться, придётся снова войти и получить персонажа у ведущего.') }) || status.me !== before) return
  await bridge.api.leave()
  library()
}

async function startBlank() {
  const before = bridge.marker()
  const choice = await chooseBlank({ t, web: true, language: readLanguage() === 'en' ? 'en' : 'ru',
    examples: examples.map(({ key, title }) => ({ key, name: t(title) })) })
  if (!choice || !await confirmReplacement()) return
  const { file, ...options } = choice
  await bridge.invoke(file ? 'blankFile' : 'blank', file ? { file, options } : options, before)
  show('runner')
}

async function start(kind, key) {
  if (!status.practice && ['client', 'disconnected'].includes(status.connection))
    throw Error(t('Сначала вернитесь к столу и выйдите из комнаты.'))
  const before = bridge.marker()
  let arg = key
  if (kind !== 'example' && kind !== 'practice') {
    arg = await pick(kind === 'restore')
    if (!arg) return null
    if (arg.size > 48 * 1024 * 1024) throw Error(t('Выберите файл до 48 МиБ.'))
    const ext = arg.name.toLowerCase().replace(/\.bak$/, '').split('.').pop()
    if (kind === 'restore') {
      if (ext !== 'npsave') throw Error(t('Выберите сохранение .npsave или .npsave.bak.'))
    } else {
      if (!['npprj', 'json', 'npscript'].includes(ext)) throw Error(t('Выберите .npprj, .json или .npscript.'))
      kind = ext
    }
  }
  if (!await confirmReplacement()) return null
  const next = await bridge.invoke(kind, arg, before)
  if (panel !== 'runner') show('runner')
  return next
}

async function compareFile() {
  const before = bridge.marker()
  const file = await pick(false)
  if (!file) return null
  if (file.size > 48 * 1024 * 1024) throw Error(t('Выберите файл до 48 МиБ.'))
  const ext = file.name.toLowerCase().replace(/\.bak$/, '').split('.').pop()
  const methods = new Map([['npprj', 'editionProject'], ['json', 'editionJSON'], ['npscript', 'editionScript']])
  if (!methods.has(ext)) throw Error(t('Выберите .npprj, .json или .npscript.'))
  return bridge.invoke(methods.get(ext), file, before)
}

async function download(method = 'save') {
  const needsProject = method === 'save' && status.needsProject
  const trip = status.excursion
  const name = trip ? (method === 'save' ? t('{origin} · вылазка {title}', { origin: trip.origin, title: trip.title }) : trip.origin)
    : status.view.name
  const title = name.replace(/[^\p{L}\p{N} _.-]/gu, '-').slice(0, 60).trim()
  const { file, edition } = await bridge.invoke(method)
  const result = offerFile(file, edition + ' ' + (title || 'NP') + ' ' + new Date().toISOString().slice(0, 19).replaceAll(':', '-') +
    (method === 'save' ? '.npsave' : '.npprj'))
  return needsProject ? { ...result, needsProject: true } : result
}

function offerFile(file, name) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
  return { path: link.download }
}

async function generators(op, payload = {}) {
  const before = bridge.marker()
  if (op === 'import') {
    const file = await pick(false, '.npgen,.bak')
    if (!file) return null
    if (file.size > 48 * 1024 * 1024) throw Error(t('Выберите шаблон размером до 48 МиБ.'))
    return bridge.invoke('generatorImport', file, before)
  }
  if (op === 'export') {
    const { file } = await bridge.invoke('generatorExport', payload, before)
    const title = payload.template.name.replace(/[^\p{L}\p{N} _.-]/gu, '-').slice(0, 80).trim()
    offerFile(file, (title || 'NP') + '.npgen')
    return true
  }
  if (op === 'pickImage') {
    const file = await pick(false, '.png,.jpeg,.jpg,.webp,.gif')
    if (!file) return null
    if (file.size > 8 * 1024 * 1024) throw Error(t('Выберите изображение размером до 8 МиБ.'))
    const extension = file.name.split('.').at(-1).toLowerCase()
    const mime = 'image/' + (extension === 'jpg' ? 'jpeg' : extension)
    let data
    try { data = new Uint8Array(await file.arrayBuffer()) }
    catch { throw Error(t('Не удалось прочитать изображение.')) }
    op = 'image'
    payload = { asset: { name: file.name, mime, data } }
  }
  return bridge.invoke('generators', { op, payload }, before)
}

function guide() {
  const { key, title, description } = selected()
  $('#guide-title').textContent = title
  const steps = notes[key]?.map(step => t(step)) ?? [description]
  $('#guide ol').replaceChildren(...steps.map(text => {
    const item = document.createElement('li')
    item.textContent = text
    return item
  }))
  $('#guide').showModal()
}

async function init() {
  bridge = await connect({ change, network, notify, stopped })
  if (bridge.manage) {
    const hint = document.createElement('p')
    hint.id = 'server-project-hint'
    hint.hidden = true
    hint.textContent = t('Для открытия .npsave нужен исходный проект. Скачайте также «Кампания .npprj» в меню «Ведущий» → «Правила партии».')
    $('#server-advice').after(hint)
    $('#np-server').onclick = serverControls({ bridge, ask, download, show, status: () => status, notify })
  }
  if (bridge.recover) {
    const recovery = mountRecovery({
      list: () => bridge.manage('backupList'),
      configure: options => bridge.manage('backupPolicy', { options }), recover,
    })
    $('#np-recover').onclick = () => recovery.open()
    $('#server-backups').hidden = false
    $('#server-backups').onclick = () => recovery.open('settings')
  }
  const guest = bridge.api.web.joinPort
  async function exchange(op, payload, sessionId) {
    if (!sessionId || status.view?.sessionId !== sessionId) throw Error(t('Стол изменился. Проверьте адресата.'))
    const result = await bridge.invoke('exchange', { op, payload, sessionId })
    if (!['copy.receive', 'changes.export'].includes(op)) return result
    if (!result?.file || status.view?.sessionId !== sessionId)
      throw Error(t('Доступ к материалам изменился.'))
    offerFile(result.file, result.name)
    return { ok: true }
  }
  runner = mountRunner($('#runner'), {
    ...bridge.api, library, generators, exchange,
    openGame: () => guest ? library() : start('open'),
    loadGame: () => start('restore'), saveGame: () => download(),
    editionInfo: () => bridge.invoke('editionInfo'), compareFile, saveEdition: () => download('project'),
    compareSample: () => bridge.invoke('compareSample'),
    comparePrevious: () => bridge.invoke('comparePrevious'), applyEdition: token => bridge.invoke('applyEdition', token),
  })
  const full = $('#np-full')
  function fullIcon() {
    const active = !!document.fullscreenElement
    full.setAttribute('aria-pressed', String(active))
    full.dataset.npHint = t(active ? 'Выйти из полного экрана' : 'Полный экран')
    full.setAttribute('aria-label', full.dataset.npHint)
    full.replaceChildren(lineIcon(active ? 'restore' : 'full'))
  }
  full.hidden = !document.fullscreenEnabled
  fullIcon()
  document.addEventListener('fullscreenchange', fullIcon)
  freeEscape(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(notify)
    else if (panel === 'runner') $('.np-brand').click()
  })
  const commands = {
    library, guide, blank: startBlank,
    full: () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(),
    practice: () => start('practice', selected().key), leave: leaveRoom,
    play: () => start('example', selected().key), local: () => start('open'),
    runner: () => show('runner'), resume: () => show('runner'),
    join: () => { show('runner'); runner.showJoin() },
  }
  for (const button of document.querySelectorAll('[data-operation], .np-head [data-tab]')) {
    button.onclick = async () => {
      if (busy) return
      busy = true
      button.setAttribute('aria-busy', 'true')
      try {
        notice.hidden = true
        await commands[button.dataset.operation || button.dataset.tab]()
      } catch (error) { notify(error) }
      finally { busy = false; button.removeAttribute('aria-busy') }
    }
  }
  show(status.connection !== 'offline' || guest ? 'runner' : 'library')
  if (guest && status.connection === 'offline') runner.showJoin()
  document.body.dataset.ready = 'true'
  void bridge.watch()
}
init().catch(network)
