// Из корня пакета: node qa/smoke.js [--guest | --web-panel] [--shots].
// Этот вход не содержит статических импортов приложения. Ошибки разрешения
// модулей попадают в stderr до инициализации окна и протокола Electron.
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

function fail(error) {
  console.error('NP Runner · ошибка проверки интерфейса', error?.stack || error)
  process.exit(1)
}

process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)

async function main() {
  const { runSmoke } = await import('./smoke-suite.js')
  await import('./mount.js')
  if (process.versions.electron) {
    const electron = await import('electron')
    electron.dialog.showErrorBox = (title, message) => fail(new Error(title + '\n' + message))
    runSmoke(electron)
    return
  }
  const electronPath = createRequire(import.meta.url)('electron')
  console.log('NP Runner · импорты QA, хоста и интерфейса проверены')
  if (process.argv.includes('--preflight')) return
  const args = [fileURLToPath(import.meta.url), ...process.argv.slice(2)]
  const child = spawnSync(electronPath, args, { stdio: 'inherit', windowsHide: true, timeout: 105000 })
  if (child.error) throw child.error
  process.exitCode = child.status ?? 1
}

await main().catch(fail)
