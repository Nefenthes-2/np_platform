import { mountSound } from './sound.js'
import { shell, $ } from './shell.js'
import { mountRunner } from '../packages/runner/view.js'

const bridge = window.np
const ui = shell(bridge)
const selected = ui.selected
const sound = mountSound($('.np-context'))
let status = await bridge.status()

function context() {
  sound.update(status, ui.tab === 'runner')
  const name = ui.tab === 'runner' ? status.view?.name : ''
  $('#context').textContent = name || ''
  const mode = { local: 'За столом', host: 'Ведущий', client: 'Игрок', disconnected: 'Связь прервана' }[status.connection]
  const state = $('#session-state')
  state.hidden = !mode
  state.textContent = status.practice ? 'Игрок · тренировка' : mode || ''
  document.title = 'NP Runner · ' + (name || (ui.tab === 'library' ? 'Библиотека' : 'Стол'))
}

function show(next) {
  ui.show(next)
  if (next === 'runner') runner.update(status)
  context()
}

let received = 0
function receive(s) {
  const frame = ++received
  if (s.reuseArt) {
    if (!status.portraits || !s.view || status.view?.sessionId !== s.view.sessionId) {
      bridge.status().then(next => { if (frame === received) receive(next) }, ui.note)
      return
    }
    s = { ...s, portraits: status.portraits }
  }
  status = s
  if (ui.tab === 'runner') runner.update(s)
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

const runner = mountRunner($('#runner'), {
  generators: bridge.generators,
  status: bridge.status, dispatch: bridge.dispatch, check: bridge.check, host: bridge.host,
  join: bridge.join, reconnect: bridge.reconnect, sendChat: bridge.sendChat, leave: bridge.leave,
  openGame: () => start(bridge.openGame()), saveGame: bridge.saveGame,
  editionInfo: bridge.editionInfo, compareFile: bridge.compareFile, saveEdition: bridge.saveEdition,
  compareSample: bridge.compareSample, comparePrevious: bridge.comparePrevious, applyEdition: bridge.applyEdition,
  loadGame: () => start(bridge.loadGame()), library: () => show('library'),
})
bridge.onStatus(receive)

show(status.connection !== 'offline' ? 'runner' : 'library')
ui.ready({
  library: () => show('library'),
  play: () => start(bridge.example(selected().key, 'play')),
  practice: () => start(bridge.example(selected().key, 'practice')),
  local: () => start(bridge.openGame()),
  runner: () => show('runner'),
  join: () => { show('runner'); return runner.showJoin() },
})
