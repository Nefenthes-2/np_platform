const { ipcRenderer, contextBridge } = require('electron')

// The menu never has the Maker or the Runner command bridge.
const api = {}
for (const name of ['state','open','forget','clear','quit','guide','fullscreen']) {
  api[name] = async (...args) => {
    const result = await ipcRenderer.invoke('np:menu', name, args)
    if (!result.success) throw new Error(result.error.message)
    return result.value
  }
}
api.onFullscreen = listener => {
  const update = (_event, full) => listener(full)
  ipcRenderer.on('np:full', update)
  return () => ipcRenderer.off('np:full', update)
}
api.onShow = listener => {
  const handle = (_event, data) => listener(data)
  ipcRenderer.on('np:show', handle)
  return () => ipcRenderer.off('np:show', handle)
}
api.onQuestion = listener => {
  const handle = async (_event, id, question) => {
    let accepted = false
    try { accepted = await listener(question) === true }
    finally { ipcRenderer.send('np:answer', id, accepted) }
  }
  ipcRenderer.on('np:question', handle)
  return () => ipcRenderer.off('np:question', handle)
}
contextBridge.exposeInMainWorld('npMenu', api)
