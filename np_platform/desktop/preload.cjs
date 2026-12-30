const { contextBridge, ipcRenderer } = require('electron')

const author = process.argv.includes('--np-component=maker')
const commands = author ? [
  'importGenerator', 'exportGenerator', 'exportEntity', 'pickEntity', 'importEntity',
  'startupReview', 'importPack', 'exportPack', 'inspectPacks', 'packReport', 'makePack',
  'example', 'blankDocument', 'blank', 'open', 'saveDraft', 'exportProject', 'pickImage', 'preview', 'probe',
  'tryAction', 'inspect', 'parse', 'readJSON', 'format', 'discard',
] : [
  'exchange', 'generators', 'editionInfo', 'compareFile', 'compareSample', 'comparePrevious',
  'applyEdition', 'saveEdition', 'blankGame', 'example', 'openGame', 'saveGame', 'loadGame',
  'status', 'dispatch', 'check', 'host', 'join', 'reconnect', 'leave', 'sendChat',
]
const suite = process.argv.includes('--np-platform')
if (suite && typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => {
    const root = document.documentElement
    const send = () => ipcRenderer.send('np:guide-theme', root.dataset.npTheme)
    new MutationObserver(send).observe(root, { attributes: true, attributeFilter: ['data-np-theme'] })
    send()
  }, { once: true })
}
commands.push('fullscreen')
if (suite) commands.push('platform', ...(author ? ['recentDocument', 'draftName'] : ['recentGame']))
const api = Object.fromEntries(commands.map(name => [name, async (...args) => {
  const result = await ipcRenderer.invoke('np:call', name, args)
  if (!result.success) throw new Error(result.error.message)
  return result.value
}]))
api.onFullscreen = listener => {
  const update = (_event, full) => listener(full)
  ipcRenderer.on('np:full', update)
  return () => ipcRenderer.off('np:full', update)
}
if (author) api.modified = value => ipcRenderer.send('np:modified', !!value)
api.onQuestion = listener => {
  const handler = async (_event, id, question) => {
    let accepted = false
    try { accepted = await listener(question) === true }
    finally { ipcRenderer.send('np:answer', id, accepted) }
  }
  ipcRenderer.on('np:question', handler)
  return () => ipcRenderer.off('np:question', handler)
}
if (!author) api.onStatus = listener => {
  const handler = (_event, status) => listener(status)
  ipcRenderer.on('np:status', handler)
  return () => ipcRenderer.off('np:status', handler)
}
if (suite) {
  let pending, show
  ipcRenderer.on('np:show', (_event, data) => {
    if (show) show(data)
    else pending = data
  })
  api.onShow = listener => {
    show = listener
    if (pending) {
      const data = pending
      pending = undefined
      listener(data)
    }
  }
}
contextBridge.exposeInMainWorld('np', api)
