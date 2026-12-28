import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as pause } from 'node:timers/promises'
import { serveRunner } from '../web/server.js'

export async function open(t, options = {}) {
  const app = await serveRunner({ port: 0, ...options })
  t.after(() => app.close())
  return app
}
export const room = { host: '127.0.0.1', name: 'Павел', password: 'local-example-only' }
export async function roomPort() {
  const s = createServer().listen(0, room.host)
  await once(s, 'listening')
  const { port } = s.address()
  await new Promise(resolve => s.close(resolve))
  return port
}

export function tab(app, { owner = false, joinPort = null } = {}) {
  let token, page, marker, last
  async function send(method, data, status = 200) {
    const headers = { origin: new URL(app.url).origin, 'x-np-client': 'runner-v1', 'content-type': 'application/json' }
    if (token) Object.assign(headers, { 'x-np-session': token, 'x-np-before': marker })
    if (Buffer.isBuffer(data)) headers['content-type'] = 'application/octet-stream'
    const response = await fetch(app.url + 'api/' + method, { method: 'POST', headers,
      body: Buffer.isBuffer(data) ? data : JSON.stringify(data ?? null), signal: AbortSignal.timeout(10000) })
    if (['save','project'].includes(method) && response.ok) return Buffer.from(await response.arrayBuffer())
    const packet = await response.json()
    assert.equal(response.status, status, method + ': ' + (packet.error || 'unexpected success'))
    if (packet.token) { token = packet.token; page = packet.page }
    if (packet.marker) { marker = packet.marker; last = packet }
    return packet
  }
  function start() {
    const ticket = owner && !token ? app.ownerURL().split('#owner=')[1] : undefined
    return send('start', { joinPort, ticket })
  }
  return {
    send, start,
    list: (code) => send('backupList', { page }, code),
    policy: (options, code) => send('backupPolicy', { page, options }, code),
    recover: (id, code) => send('backupRestore', { page, id }, code),
    dispatch(body, requestId) {
      const { revision, sessionId } = last.status.view
      return send('dispatch', { sessionId, revision, requestId: requestId ?? revision + 1, ...body })
    },
    detach: () => send('detach', { page }),
    info: (code) => send('serverInfo', { page }, code),
    mode: (background, code) => send('serverBackground', { page, background }, code),
    stop: (nonce, code) => send('serverStop', { page, confirm: true, nonce }, code),
    get page() { return page }, get last() { return last }, get view() { return last.status.view },
  }
}
export async function closed(app) {
  const end = await Promise.race([app.finished.then(() => true), pause(4000, false, { ref: false })])
  assert.ok(end, 'сервер не остановился')
  await assert.rejects(fetch(app.url, { signal: AbortSignal.timeout(1000) }))
}
