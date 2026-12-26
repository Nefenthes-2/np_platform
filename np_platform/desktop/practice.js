import { randomBytes } from 'node:crypto'
import { createSession } from '../packages/engine/index.js'
import { createRunnerService } from '../packages/runner/index.js'

// A private table on the loopback interface. The visible participant uses the
// normal TLS client. No host state, editor or administrative methods cross the bridge.
export async function openPractice(build, { seed, change, leave }) {
  const host = createRunnerService()
  const heroes = (build.scene.practice ?? build.scene.participants).filter(id => !build.scene.hidden?.includes(id))
  if (!heroes.length) throw Error('Для тренировки нужны участники.')
  let ready, fail, live = false
  const assigned = new Promise((resolve, reject) => { ready = resolve; fail = reject })
  const guest = createRunnerService({ onChange(status) {
    if (live) return change(withBadge(status))
    if (status.connection === 'client' && heroes.every(id => {
      const entity = status.view.entities[id]
      return entity?.assigned ?? entity?.controlled
    })) ready()
    else if (status.connection === 'disconnected') fail(Error('Не удалось подключиться к тренировочному столу.'))
  } })
  function withBadge(status) {
    return { ...status, practice: true }
  }
  function close() {
    live = false
    guest.close()
    host.close()
  }
  let timeout
  try {
    host.open(createSession(build, { seed }), build)
    const password = randomBytes(24).toString('hex')
    const { endpoint } = await host.host({ host: '127.0.0.1', port: 0, name: 'Тренировка', password })
    const { me } = await guest.join({ ...endpoint, name: 'Игрок', password })
    for (const actor of heroes) {
      const result = host.dispatch({ kind: 'assign', actor, player: me })
      if (!result.ok) throw Error(result.message || 'Не удалось назначить персонажа.')
    }
    timeout = setTimeout(() => fail(Error('Не удалось получить персонажей. Откройте тренировку ещё раз.')), 8000)
    await assigned
    live = true
    return {
      close,
      table: {
        status: () => withBadge(guest.status()),
        check: guest.check, dispatch: guest.dispatch, sendChat: guest.sendChat, leave,
        reconnect: async () => withBadge(await guest.reconnect()),
      },
    }
  } catch (error) {
    close()
    throw error
  } finally { clearTimeout(timeout) }
}
