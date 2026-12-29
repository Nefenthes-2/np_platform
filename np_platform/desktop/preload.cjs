const { contextBridge, ipcRenderer } = require('electron')

const author = process.argv.includes('--np-component=maker')
const commands = author ? [
  'importGenerator', 'exportGenerator', 'exportEntity', 'pickEntity', 'importEntity',
  'startupReview', 'importPack', 'exportPack', 'inspectPacks', 'packReport', 'makePack',
  'example', 'blank', 'open', 'saveDraft', 'exportProject', 'pickImage', 'preview', 'probe',
  'tryAction', 'inspect', 'parse', 'readJSON', 'format', 'discard',
] : [
  'exchange', 'generators', 'editionInfo', 'compareFile', 'compareSample', 'comparePrevious',
  'applyEdition', 'saveEdition', 'example', 'openGame', 'saveGame', 'loadGame',
  'status', 'dispatch', 'check', 'host', 'join', 'reconnect', 'leave', 'sendChat',
]
const api = Object.fromEntries(commands.map(name => [name, async (...args) => {
  const result = await ipcRenderer.invoke('np:call', name, args)
  if (!result.success) throw new Error(result.error.message)
  return result.value
}]))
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
contextBridge.exposeInMainWorld('np', api)
