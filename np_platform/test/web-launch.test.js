import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'
import { launchRunner } from '../web/installation.js'
import { tab } from './web-client.js'

async function environment(t) {
  const profile = await mkdtemp(join(tmpdir(), 'np-instance-'))
  let contacted = 0
  const foreign = createServer(socket => { contacted++; socket.end('NP Runner') })
  foreign.listen(0, '127.0.0.1')
  await once(foreign, 'listening')
  const port = foreign.address().port
  const servers = [], children = new Set()
  t.after(async () => {
    for (const child of children) {
      if (child.exitCode != null || child.signalCode) continue
      const ended = once(child, 'exit')
      child.kill()
      await ended
    }
    for (const server of servers) { await server.runner.close(); await server.finished }
    await new Promise(resolve => foreign.close(resolve))
    await rm(profile, { recursive: true, force: true })
    assert.equal(contacted, 0)
  })
  async function launch(user = profile) {
    const result = await launchRunner({ profile: user, port })
    if (!result.reused) servers.push(result)
    return result
  }
  async function cli() {
    // Start the real CLI with a dedicated OS profile. Never open a browser here.
    const script = fileURLToPath(new URL('../web/run.js', import.meta.url))
    const child = spawn(process.execPath, [script, '--port=' + port], {
      env: { ...process.env, LOCALAPPDATA: profile, XDG_STATE_HOME: profile }, windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    children.add(child)
    let output = '', problem = ''
    child.stderr.on('data', chunk => { problem += chunk })
    const url = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('CLI launch timed out')), 15000)
      child.once('error', reject)
      child.once('exit', () => { clearTimeout(timeout); reject(Error(problem || 'Closed before startup')) })
      child.stdout.on('data', chunk => {
        output += chunk
        const url = output.match(/http:\/\/127\.0\.0\.1:\d+\/#owner=[0-9a-f]{64}/)?.[0]
        if (url) { clearTimeout(timeout); resolve(url) }
      })
    })
    const app = { url: new URL(url).origin + '/' }
    const gm = tab(app)
    assert.ok((await gm.send('start', { ticket: url.split('=')[1] })).owner)
    return { child, gm, app }
  }
  return { port, profile, launch, cli }
}

test('Два запуска при занятом порте и ещё три одновременных запуска проверяют свою установку вне HTTP', async t => {
  const { port, profile, launch } = await environment(t)
  const copies = await Promise.all(Array.from({ length: 5 }, () => launch()))
  const first = copies.find(c => !c.reused)
  assert.equal(copies.filter(c => !c.reused).length, 1)
  assert.equal(new Set(copies.map(c => c.url)).size, 5)
  assert.equal(new Set(copies.map(c => new URL(c.url).origin)).size, 1)
  assert.notEqual(new URL(first.url).port, String(port))
  for (const copy of copies) {
    const gm = tab(first.runner)
    assert.equal((await gm.send('start', { ticket: copy.url.split('=')[1] })).owner, true)
  }
  const fresh = await launch(join(profile, 'second-profile'))
  assert.ok(!fresh.reused)
  assert.notEqual(fresh.runner.url, first.runner.url)
  await tab(fresh.runner).send('start', { ticket: first.runner.ownerURL().split('=')[1] }, 403)
})

test('После внезапной потери процесса новая команда запуска возвращает запись с диска в исходной сборке', async t => {
  const { cli } = await environment(t)
  const first = await cli()
  await first.gm.send('example', 'lighthouse')
  const second = await cli()
  assert.equal(second.app.url, first.app.url)
  assert.equal((await second.gm.info()).otherTables, 1)
  if (second.child.exitCode == null) await once(second.child, 'exit')
  assert.equal(second.child.exitCode, 0)
  await first.gm.dispatch({ kind: 'action', actor: 'ira', action: 'Шаг', args: { x: 1, y: 1 } })
  await first.gm.dispatch({ kind: 'endTurn', actor: 'ira' })
  const bytes = await first.gm.send('save')
  const [copy] = (await first.gm.list()).items
  assert.equal(copy.reason, 'turn')
  const ended = once(first.child, 'exit')
  first.child.kill('SIGKILL') // This test's own disposable child only. No orderly shutdown.
  await ended
  const next = await cli()
  const items = (await next.gm.list()).items
  assert.deepEqual(items, [copy])
  await next.gm.recover(copy.id)
  assert.deepEqual(await next.gm.send('save'), bytes)
  assert.equal(next.gm.view.turns.current, 'lev')
  await next.gm.stop((await next.gm.info()).nonce)
  if (next.child.exitCode == null) await Promise.race([
    once(next.child, 'exit'), pause(5000, null, { ref: false }).then(() => assert.fail('CLI did not exit')),
  ])
  assert.equal(next.child.exitCode, 0)
})
