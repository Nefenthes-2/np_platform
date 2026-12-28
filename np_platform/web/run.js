import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { launchRunner } from './installation.js'

function portFlag(name, fallback) {
  const value = process.argv.find(arg => arg.startsWith('--' + name + '='))
  if (!value) return fallback
  const port = Number(value.slice(name.length + 3))
  if (!Number.isInteger(port) || port < 0 || port > 65535 || (port > 0 && port < 1024))
    throw Error('Укажите --' + name + '=47831 или другой порт от 1024 до 65535.')
  return port
}

// Wait for the hidden child to verify the instance and launch the browser.
// The short-lived console can report a startup error, then return to Explorer.
async function detach() {
  const args = [fileURLToPath(import.meta.url), ...process.argv.slice(2).filter(s => s !== '--detach')]
  const child = spawn(process.execPath, args, {
    windowsHide: true, detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  const result = await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('message', resolve)
    child.once('exit', () => reject(Error('Не удалось запустить NP Runner.')))
  })
  child.unref()
  if (result.error) throw Error(result.error)
}

async function start() {
  const port = portFlag('port', 47831)
  const desktopPort = portFlag('desktop-port', 47821)
  const open = process.platform === 'win32' && process.argv.includes('--open')
  if (open && process.argv.includes('--detach')) return detach()
  const { url, runner } = await launchRunner({ port, desktopPort })
  if (runner) {
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, runner.close)
  }
  if (open) {
    try {
      const opener = spawn('explorer.exe', [url], { windowsHide: true, stdio: 'ignore' })
      await once(opener, 'spawn')
      opener.unref()
    } catch (error) {
      await runner?.close()
      throw error
    }
  } else {
    console.log('NP Runner · одноразовая ссылка владельца на 2 минуты. Не передавайте её игрокам.')
    console.log(url)
    console.log('Остановить сервер можно в меню «Сервер».' + (runner ? ' В этом окне также работает Ctrl+C.' : ''))
  }
}

try {
  await start()
  process.send?.({ ready: true })
} catch (error) {
  console.error(error.message)
  process.send?.({ error: error.message })
  process.exitCode = 1
} finally {
  if (process.connected) process.disconnect()
}
