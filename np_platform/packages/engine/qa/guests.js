import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { createRunnerService } from '../../runner/index.js'
import { createSession } from '../index.js'

// Настоящая комната Runner на свободном локальном порту. Дожидаемся
// новой ревизии обоих клиентов, а не только ответа отправителю.
export async function guests(t, build, { state, seed = 175 } = {}) {
  const gm = createRunnerService(), a = createRunnerService(), b = createRunnerService()
  t.after(() => { a.close(); b.close(); gm.close() })
  const password = randomUUID()
  gm.open(createSession(build, state ? { state } : { seed }), build)
  const { endpoint } = await gm.host({ host: '127.0.0.1', port: 0, password })
  const one = await a.join({ ...endpoint, name: 'Ольга', password })
  const two = await b.join({ ...endpoint, name: 'Марк', password })
  async function send(client, body) {
    const response = await client.dispatch(body)
    assert.equal(response.ok, true, response.message)
    const revision = gm.status().view.revision
    const until = Date.now() + 5000
    for (const guest of [a, b]) {
      while (guest.status().view?.revision !== revision) {
        if (Date.now() >= until) assert.fail('Гость не получил состояние стола')
        await delay(5)
      }
    }
    return response
  }
  return { gm, a, b, one, two, send }
}
