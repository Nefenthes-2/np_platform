import { spawn } from 'node:child_process'
import { serveRunner } from './server.js'

function portFlag(name, fallback) {
  const value = process.argv.find(arg => arg.startsWith('--' + name + '='))
  if (!value) return fallback
  const port = Number(value.slice(name.length + 3))
  if (!Number.isInteger(port) || port < 0 || port > 65535 || (port > 0 && port < 1024))
    throw Error('Укажите --' + name + '=47831 или другой порт от 1024 до 65535.')
  return port
}

try {
  const port = portFlag('port', 47831)
  const desktopPort = portFlag('desktop-port', 47821)
  const open = process.platform === 'win32' && process.argv.includes('--open')
  const runner = await serveRunner({ port, desktopPort }).catch(error => {
    // A second launch must not send the user to whatever owns an occupied port.
    if (open && error.code === 'EADDRINUSE') return serveRunner({ port: 0, desktopPort })
    throw error
  })
  console.log('NP Runner · ' + runner.url)
  console.log('Только этот компьютер. Для выхода сохраните партию и нажмите Ctrl+C.')
  if (open) {
    const opener = spawn('explorer.exe', [runner.url], { windowsHide: true, stdio: 'ignore' })
    opener.on('error', () => console.log('Откройте адрес в браузере вручную.'))
    opener.unref()
  }
  const stop = () => runner.close().then(() => process.exit(0))
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
} catch (error) {
  console.error(error.code === 'EADDRINUSE'
    ? 'Адрес занят. Проверьте уже открытый Runner или запустите node web/run.js --port=0.'
    : error.message)
  process.exitCode = 1
}
