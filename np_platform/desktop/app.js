import { topBar, blankChoice } from './top-bar.js'
import { readLanguage, setLanguage, t } from '../packages/runner/locale.js'
import { mountPreferences } from '../packages/runner/ui/preferences.js'
import { mountSound } from './sound.js'
import { shell, $ } from './shell.js'
import { mountRunner } from '../packages/runner/view.js'

const bridge = window.np
// Translate the static shell before attaching any author or player content.
document.documentElement.lang = readLanguage()
for (const node of document.querySelectorAll('.np-head *, #library *, #np-note *')) {
  if (node.hasAttribute('aria-label')) node.setAttribute('aria-label', t(node.getAttribute('aria-label')))
  for (const child of node.childNodes)
    if (child.nodeType === Node.TEXT_NODE && child.data.trim()) child.data = t(child.data)
}
const ui = shell(bridge, t)
const selected = ui.selected
const sound = mountSound($('.np-context'), { exchange: bridge.exchange })
const languageKey = () => {
  try { return localStorage.getItem('np.runner.language.v1') } catch { return '' }
}
const initialLanguage = languageKey()
const preferences = mountPreferences($('.np-context'), { sound, heading: bridge.platform ? 'Настройки NP Platform' : undefined, language: readLanguage(), onLanguage(code, pack) {
  if (!setLanguage(code, pack, true)) return false
  // Rebuild every UI module with the same language. The table lives in main.
  location.reload()
} })
let status = await bridge.status()
let hostAfter = false
const bar = topBar({ bridge, t, ui, blank: () => beginBlank(hostAfter) })

function context() {
  bar.update(status)
  sound.update(status, ui.tab === 'runner')
  const name = ui.tab === 'runner' ? status.view?.name : ''
  $('#context').textContent = name || ''
  const mode = { local: 'За столом', disconnected: 'Связь прервана',
    host: status.view?.role === 'player' ? 'Владелец · игрок' : 'Ведущий',
    client: status.view?.role === 'gm' ? 'Ведущий · в гостях' : 'Игрок' }[status.connection]
  const state = $('#session-state')
  state.hidden = !mode
  state.textContent = t(status.practice ? 'Игрок · тренировка' : mode || '')
  document.title = 'NP Runner · ' + (name || t(ui.tab === 'library' ? 'Библиотека' : 'Стол'))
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
  if (ui.tab === 'library' && s.message && s.connection === 'offline' &&
    ['client', 'host'].includes(status.connection)) ui.note(s.message)
  const replaced = status.view?.sessionId !== s.view?.sessionId
  status = s
  if (ui.tab === 'runner' || replaced) runner.update(s)
  context()
}

async function start(result, online = false) {
  const next = await result
  if (next) {
    status = next
    hostAfter = false
    show('runner')
    if (online && next.connection === 'local') await runner.showRoom()
  }
  return next
}

const runner = mountRunner($('#runner'), {
  generators: bridge.generators, exchange: bridge.exchange,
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
  play: () => start(bridge.example(selected().key, 'play'), hostAfter),
  practice: () => start(bridge.example(selected().key, 'practice')),
  local: () => start(bridge.openGame(), hostAfter),
  runner: () => show('runner'),
  join: () => { show('runner'); return runner.showJoin() },
})

async function beginBlank(online) {
  const options = await blankChoice(t)
  if (options) await start(bridge.blankGame(options), online)
}

// Changing the UI language rebuilds the Runner while its game remains alive
// in the main process. Forward one navigation request across that reload.
const forward = 'np.platform.pending.v1'
async function launch(data) {
  if (languageKey() !== initialLanguage) {
    sessionStorage.setItem(forward, JSON.stringify(data))
    location.reload()
    return
  }
  bar.style(data.classic)
  preferences.refresh()
  hostAfter = data.online === true
  const destination = status.view ? 'runner' : 'library'
  switch (data.action) {
    case 'library': show('library'); break
    case 'join': show('runner'); await runner.showJoin(); break
    case 'room': show('runner'); await runner.showRoom(); break
    case 'blank': await beginBlank(hostAfter); break
    case 'recent': await start(bridge.recentGame(data.id)); break
    case 'open': await start(bridge.openGame(), hostAfter); break
    case 'load': {
      if (!status.view && !await start(bridge.openGame())) return
      await start(bridge.loadGame())
      break
    }
    default: show(destination)
  }
}
if (bridge.onShow) {
  const showData = data => launch(data).catch(ui.note)
  bridge.onShow(showData)
  const pending = sessionStorage.getItem(forward)
  if (pending) {
    sessionStorage.removeItem(forward)
    showData(JSON.parse(pending))
  }
}
