const { contextBridge, ipcRenderer } = require('electron')

const commands = [
  'generators', 'importGenerator', 'exportGenerator',
  'exportEntity', 'pickEntity', 'importEntity',
  'editionInfo', 'compareFile', 'compareDraft', 'compareSample', 'comparePrevious', 'applyEdition', 'saveEdition',
  'example', 'blank', 'open', 'saveDraft', 'exportProject', 'pickImage', 'preview', 'tryAction',
  'openGame', 'saveGame', 'loadGame', 'inspect', 'parse', 'readJSON', 'format', 'status', 'dispatch',
  'check', 'host', 'join', 'reconnect', 'leave', 'sendChat', 'discard',
]
const api = Object.fromEntries(commands.map(name => [name, async (...args) => {
  const result = await ipcRenderer.invoke('np:call', name, args)
  if (!result.success) throw new Error(result.error.message)
  return result.value
}]))
api.modified = value => ipcRenderer.send('np:modified', !!value)
api.onQuestion = listener => {
  const handler = async (_event, id, question) => {
    let accepted = false
    try { accepted = await listener(question) === true }
    finally { ipcRenderer.send('np:answer', id, accepted) }
  }
  ipcRenderer.on('np:question', handler)
  return () => ipcRenderer.off('np:question', handler)
}
api.onStatus = listener => {
  const handler = (_event, status) => listener(status)
  ipcRenderer.on('np:status', handler)
  return () => ipcRenderer.off('np:status', handler)
}
contextBridge.exposeInMainWorld('np', api)
