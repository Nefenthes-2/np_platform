import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { openRules } from '../desktop/open-rules.js'
import { encodeProject } from '../packages/project/index.js'
import { mediaVersion } from '../web/media.js'
import { open, room, roomPort, tab } from './web-client.js'

export const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const binary = 'application/octet-stream'

export async function mediaRoom(t, project = openRules()) {
  const app = await open(t)
  async function connect(joinPort) {
    const client = tab(app, { owner: !joinPort, joinPort })
    const { token } = await client.start()
    async function call(op, payload, { code = 200, raw, extra = {}, sessionId = client.view.sessionId } = {}) {
      const headers = { origin: new URL(app.url).origin, 'x-np-client': 'runner-v1',
        'x-np-page': String(client.page), 'x-np-before': client.last.marker,
        'x-np-session': token, 'x-np-media': mediaVersion,
        'content-type': raw ? binary : 'application/json' }
      if (raw) {
        headers['x-np-upload'] = encodeURIComponent(JSON.stringify({ sessionId, ...payload }))
        headers['x-np-sha256'] = sha(raw)
      }
      const res = await fetch(app.url + 'api/exchange', { method: 'POST', headers: { ...headers, ...extra },
        body: raw ?? JSON.stringify({ op, payload, sessionId }), signal: AbortSignal.timeout(20000) })
      const data = Buffer.from(await res.arrayBuffer())
      const bytes = res.headers.get('content-type') === binary
      assert.equal(res.status, code, op + ' · ' + (bytes ? 'binary' : data.toString().slice(0, 240)))
      assert.equal(res.headers.get('cache-control'), 'no-store')
      if (bytes) {
        assert.equal(res.headers.get('content-encoding'), null)
        assert.equal(res.headers.get('x-np-sha256'), sha(data))
        assert.ok(data.length <= 49152)
        return { data, offset: Number(res.headers.get('x-np-offset')), done: res.headers.get('x-np-done') === '1' }
      }
      const body = JSON.parse(data)
      if (code !== 200) {
        assert.deepEqual(Object.keys(body), ['error'])
        return body.error
      }
      if (op === 'upload.chunk') assert.deepEqual(Object.keys(body), ['result'])
      return body.result
    }
    const poll = async check => {
      const until = Date.now() + 10000
      do {
        const { status } = await client.send('status')
        if (check(status)) return status
        await pause(15)
      } while (Date.now() < until)
      assert.fail('Изменение не дошло до вкладки')
    }
    const upload = async (purpose, name, mime, bytes) => {
      const { id, chunkSize } = await call('upload.begin', { purpose, name, mime, size: bytes.length })
      assert.equal(chunkSize, 49152)
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        const raw = bytes.subarray(offset, offset + chunkSize)
        const result = await call('upload.chunk', { id, offset }, { raw })
        assert.equal(result.offset, offset + raw.length)
      }
      return id
    }
    return Object.assign(client, { call, poll, upload })
  }
  const owner = await connect()
  await owner.send('npprj', encodeProject(project))
  const options = { ...room, port: await roomPort(), password: randomUUID() }
  await owner.send('host', options)
  const join = async name => {
    const p = await connect(options.port)
    await p.send('join', { ...options, name })
    return p
  }
  const gm = await join('Лана')
  const player = await join('Клим')
  const seats = [owner, gm, player]
  const delegate = async (from, to) => {
    assert.ok((await from.dispatch({ kind: 'delegate', player: to.last.status.me })).result.ok)
    const sid = from.view.sessionId
    await Promise.all(seats.map(p => p.poll(s => s.view.sessionId === sid && s.view.role === (p === to ? 'gm' : 'player'))))
  }
  await delegate(owner, gm)
  return { owner, gm, player, delegate }
}
