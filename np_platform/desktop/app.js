import { mountSound } from './sound.js'
import { mountQuestion } from './question.js'
import { mountLibrary } from './library.js'
import { mountMaker } from '../packages/maker/view.js'
import { mountRunner } from '../packages/runner/view.js'

const bridge = window.np
bridge.onQuestion(mountQuestion())
const $ = selector => document.querySelector(selector)
const selected = mountLibrary($('#library'))

const sound = mountSound($('.np-context'))
let tab = 'library', editorReady = false, running = false
let status = await bridge.status()
let maker, runner, editorName = '', dirtySent = false

function note(error) {
  $('#np-note span').textContent = error.message || String(error)
  $('#np-note').hidden = false
}
$('#np-note button').onclick = () => { $('#np-note').hidden = true }
window.addEventListener('unhandledrejection', event => note(event.reason))

function context() {
  sound.update(status, tab === 'runner')
  const name = tab === 'maker' ? editorName :
    tab === 'runner' ? status.view?.name : ''
  $('#context').textContent = name || ''
  const mode = { local: 'За столом', host: 'Ведущий', client: 'Игрок', disconnected: 'Связь прервана' }[status.connection]
  const state = $('#session-state')
  state.hidden = !mode
  state.textContent = status.practice ? 'Игрок · тренировка' : mode || ''
  const dirty = editorReady && maker.dirty()
  $('#draft-dot').hidden = !dirty
  if (dirty !== dirtySent) {
    dirtySent = dirty
    bridge.modified(dirty)
  }
  document.title = 'NP · ' + (name || (tab === 'library' ? 'Библиотека' : tab === 'runner' ? 'Runner' : 'Maker'))
}

function show(next) {
  tab = next
  for (const section of document.querySelectorAll('body > main > section')) section.hidden = section.id !== next
  for (const t of document.querySelectorAll('.np-head [data-tab]')) {
    if (t.dataset.tab === next) t.setAttribute('aria-current', 'page')
    else t.removeAttribute('aria-current')
  }
  if (next === 'runner') runner.update(status)
  context()
  // Просим карту пересчитать размер при возврате из скрытой панели.
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
}

let received = 0
function receive(s) {
  const frame = ++received
  if (s.reuseArt) {
    if (!status.portraits || !s.view || status.view?.sessionId !== s.view.sessionId) {
      bridge.status().then(next => { if (frame === received) receive(next) }, note)
      return
    }
    s = { ...s, portraits: status.portraits }
  }
  status = s
  if (tab === 'runner') runner.update(s)
  context()
}

async function start(result) {
  const next = await result
  if (next) {
    status = next
    show('runner')
  }
  return next
}

maker = mountMaker($('#maker'), {
  open: bridge.open, saveDraft: bridge.saveDraft, exportProject: bridge.exportProject,
  inspect: bridge.inspect, parse: bridge.parse, readJSON: bridge.readJSON, format: bridge.format,
  tryAction: bridge.tryAction,
  importGenerator: bridge.importGenerator, exportGenerator: bridge.exportGenerator,
  exportEntity: bridge.exportEntity, pickEntity: bridge.pickEntity, importEntity: bridge.importEntity,
  pickImage: bridge.pickImage, preview: source => start(bridge.preview(source)),
  changed() {
    if (editorReady) {
      editorName = maker.source().name
      context()
    }
  },
})
runner = mountRunner($('#runner'), {
  generators: bridge.generators,
  status: bridge.status, dispatch: bridge.dispatch, check: bridge.check, host: bridge.host,
  join: bridge.join, reconnect: bridge.reconnect, sendChat: bridge.sendChat, leave: bridge.leave,
  openGame: () => start(bridge.openGame()), saveGame: bridge.saveGame,
  editionInfo: bridge.editionInfo, compareFile: bridge.compareFile, saveEdition: bridge.saveEdition,
  compareSample: bridge.compareSample, comparePrevious: bridge.comparePrevious, applyEdition: bridge.applyEdition,
  draftName: () => editorReady ? maker.source().name : null,
  compareDraft: () => bridge.compareDraft(maker.source()),
  loadGame: () => start(bridge.loadGame()), library: () => show('library'),
})
bridge.onStatus(receive)

async function edit(getDocument, guide) {
  if (editorReady && maker.dirty() && !await bridge.discard()) return
  const source = await getDocument()
  if (!source) return
  await maker.load(source, guide)
  editorName = source.name
  editorReady = true
  show('maker')
}

const commands = {
  library: () => show('library'),
  edit: () => edit(() => bridge.example(selected().key, 'edit')),
  blank: () => edit(bridge.blank),
  lesson: () => edit(() => bridge.example('guard', 'edit'), {
    type: 'Знак', action: 'Страж.Стойка', group: 'grants',
    title: 'Как работает стойка',
    text: 'Выберите Иру владельцем для пробы и нажмите «Выполнить». В исходном проекте защита вырастет с 7 до 9. В «Герой» → «Стойка» измените прибавку с 2 на 3. Повторите пробу. Должно получиться 10.',
  }),
  open: () => edit(bridge.open),
  maker: () => editorReady ? show('maker') : commands.edit(),
  play: () => start(bridge.example(selected().key, 'play')),
  practice: () => start(bridge.example(selected().key, 'practice')),
  local: () => start(bridge.openGame()),
  runner: () => show('runner'),
  join: () => { show('runner'); return runner.showJoin() },
}

for (const button of document.querySelectorAll('[data-operation], .np-head [data-tab]')) {
  button.onclick = async () => {
    if (running) return
    running = true
    button.setAttribute('aria-busy', 'true')
    try {
      $('#np-note').hidden = true
      await commands[button.dataset.operation || button.dataset.tab]()
    } catch (error) {
      note(error)
    } finally { running = false; button.removeAttribute('aria-busy') }
  }
}
show('library')
document.body.dataset.ready = 'true'
