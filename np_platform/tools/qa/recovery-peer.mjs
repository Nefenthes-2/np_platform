// Только для test/host-recovery.test.js. Процесс владеет ровно одним
// временным Web-сервером. Никаких обращений к другим экземплярам Runner.
import { once } from 'node:events'
import { join } from 'node:path'
import { autosaves } from '../../web/autosave.js'
import { backupStore } from '../../web/backup-store.js'
import { serveRunner } from '../../web/server.js'

if (!process.send) throw Error('Запускайте через node --test test/host-recovery.test.js.')
const [start] = await once(process, 'message')
if (!start?.key || start.kind !== 'start') throw Error('Нужна команда родительского теста.')
const { key, storageRoot, desktopPort } = start
const backups = autosaves({ store: backupStore(join(storageRoot, 'autosaves')) })
const server = await serveRunner({ port: 0, desktopPort, storageRoot, backups })

// Обычная очистка, в том числе при неудаче родительской проверки.
process.once('disconnect', () => { void server.close() })
if (!process.connected) await server.close()
else {
  process.on('message', message => {
    // Только адресованный этому процессу тестовый сигнал пропускает
    // server.close() и финальное сохранение. Участники остаются живы.
    if (message?.kind === 'interrupt' && message.key === key) process.exit(73)
  })
  process.send({ url: server.url, ownerURL: server.ownerURL() })
}
