// No file access or application bridge is exposed to the offline book.
const { ipcRenderer } = require('electron')
ipcRenderer.on('np:guide-theme', (_event, theme) => {
  if (['night', 'garnet', 'emerald', 'daylight'].includes(theme))
    window.dispatchEvent(new CustomEvent('np-guide-theme', { detail: theme }))
})
