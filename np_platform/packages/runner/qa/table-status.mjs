// A direct host, another TLS guest and a browser guest. No real credentials or user profiles.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { serveRunner } from '../../../web/server.js'
import { example } from '../../../desktop/examples.js'
import { buildProject } from '../../project/index.js'
import { createRunnerService } from '../index.js'
import { createSession } from '../../engine/index.js'
import { modifierProject } from '../../engine/qa/modifiers.js'
import { withTurnBrowser } from './turn-feedback.mjs'

const trigger = '[data-runner=tableStatus]'
const panel = '[data-table-status][open]'
const notice = '.rn-next-turn:not([hidden])'
const reason = code => panel + ' [data-reason="' + code + '"]'
const adjustment = '[data-action="Настроить"]'
const confirm = '[data-runner=confirm]:enabled'

async function room(openPage, source, options, exercise) {
  const host = createRunnerService(), other = createRunnerService()
  let server, tab
  try {
    const build = buildProject(source)
    host.open(createSession(build, { seed: 1 }), build)
    const password = randomUUID()
    const { endpoint } = await host.host({ host: '127.0.0.1', port: 0, name: 'Ведущий', password })
    const { me: second } = await other.join({ ...endpoint, name: 'Второй', password })
    server = await serveRunner({ port: 0, desktopPort: endpoint.port, returnWindowMs: 2000 })
    tab = await openPage(server, options)
    const { page, at, click, exchange, see } = tab
    await page.goto(server.url + '?join=' + endpoint.port)
    await at('.rn-overlay input[name=name]').fill('Первый')
    await at('.rn-overlay input[name=password]').fill(password)
    const { status: guest } = await exchange('join', () => click('[data-runner=join]'))
    assert.equal(guest.view.role, 'player')
    await see(trigger)
    const view = () => host.status().view
    async function send(command) {
      const result = await host.dispatch(command)
      assert.ok(result.ok, result.message)
      const rev = view().revision
      await page.waitForFunction(r => document.querySelector('.rn-footer .rn-push')?.textContent.endsWith('/ ' + r), rev)
      return result
    }
    const change = (name, data) => host.exchange('room.' + name, data, view().sessionId)
    await exercise({ ...tab, host, view, change, send, first: guest.me, second })
  } finally {
    await tab?.page.context().close()
    await server?.close()
    other.close()
    host.close()
  }
}

async function turns({ page, see, key, at, click, shot, send, first, second, change, sent, view, host }) {
  await click(trigger)
  await see(reason('unassigned'))
  assert.ok(await at('[data-table=break]').isHidden())
  await shot('no-hero')
  await send({ kind: 'assign', actor: 'ira', player: second })
  await send({ kind: 'assign', actor: 'lev', player: first })
  await see(reason('waiting'))
  assert.match(await at('.rn-status-heroes').innerText(), /Лев/)
  await key('Escape')
  await see(notice)
  assert.match(await at(notice).innerText(), /Лев/)
  const receipt = () => page.evaluate(() => sessionStorage.getItem('np.runner.turnCue.v1'))
  const ticket = await receipt()
  assert.ok(ticket)
  await shot('next')
  await change('away', { away: true })
  await see(trigger + '.rn-away')
  await change('break', { active: true, text: 'Продолжим через 5 минут' })
  await click('[data-runner=intermission]')
  await see(reason('break'))
  assert.match(await at('.rn-status-presence').innerText(), /Ведущий/)
  assert.match(await at('.rn-break-current').innerText(), /5 минут/)
  await shot('break')
  await change('break', { active: false })
  await see(reason('waiting'))
  assert.equal(await at(notice).count(), 0)
  assert.equal(await receipt(), ticket)
  await key('Escape')
  await page.reload()
  await see(trigger)
  assert.equal(await at(notice).count(), 0)
  assert.equal(await receipt(), ticket)
  await click(trigger)
  await see(reason('waiting'))
  await at('[data-table=next]').uncheck()
  await send({ kind: 'endTurn', actor: 'ira' })
  await see(reason('turn'))
  await click('[data-table=go]')
  await see('[data-runner=endTurn]:enabled')
  await send({ kind: 'pause', paused: true })
  await click(trigger)
  await see(reason('paused'))
  await shot('paused')
  await send({ kind: 'pause', paused: false })
  await send({ kind: 'endTurn', actor: 'lev' })
  await send({ kind: 'hide', actor: 'nina', hidden: true })
  await see(reason('waiting'))
  assert.doesNotMatch(await at(panel).innerText(), /Нина|127\.0\.0\.1|password|token/i)
  await send({ kind: 'hide', actor: 'nina', hidden: false })
  await send({ kind: 'endTurn', actor: 'nina' })
  await send({ kind: 'endTurn', actor: 'boris' })
  assert.equal(view().turns.current, 'ira')
  assert.equal(await at(notice).count(), 0)
  assert.equal(await receipt(), ticket)
  assert.equal(await at('[data-table=next]').isChecked(), false)
  await at('[data-table=next]').check()
  await key('Escape')
  await see(notice)
  assert.notEqual(await receipt(), ticket)
  await send({ kind: 'assign', actor: 'lev', player: null })
  await click(trigger)
  await see(reason('unassigned'))
  assert.equal(await at(notice).count(), 0)
  assert.doesNotMatch(await at(panel).innerText(), /Лев/)
  await key('Escape')
  const before = view().revision
  // Return an unsafe diagnostic in a failed long poll. The status UI must
  // explain the automatic retry without echoing any transport detail.
  let fail = true
  await page.route('**/api/sync', r => fail
    ? r.fulfill({ status: 503, json: { message: 'SECRET 10.1.1.2 #owner=x' } })
    : r.continue())
  await change('away', { away: false })
  await see('#transport[open]')
  assert.doesNotMatch(await at('#transport').innerText(), /SECRET|owner|10\.1\.1\.2/i)
  await shot('link-down')
  fail = false
  await change('away', { away: true })
  await see('.rn-connection-note:not([hidden])')
  await shot('link-back')
  assert.equal(view().revision, before)
  assert.equal(sent.length, 0)
  assert.equal(host.status().members.filter(m => m.online).length, 3)
  console.log('Два дозора · управление, подсказка хода, две паузы, скрытие, отзыв, обрыв и восстановление')
}

async function modifiers({ page, at, see, click, key, first, second, send, view, shot, dispatch, sent }) {
  await send({ kind: 'assign', actor: 'vera', player: first })
  await send({ kind: 'assign', actor: 'mark', player: second })
  const modify = (by, visibility, reason) => send({ kind: 'modifier', actor: 'vera', action: 'Настроить', by, visibility, reason })
  await modify(2, 'owner', 'Хороший сигнал')
  await see(adjustment + ':enabled')
  await click(adjustment)
  await see(confirm)
  assert.match(await at('.rn-preview').innerText(), /6 \+ 2 = 8.*Хороший сигнал/)
  await shot('private-preview')
  assert.equal(view().entities.vera.fields.отчёты, 0)
  await key('Escape')
  await click(adjustment)
  await see(confirm)
  await dispatch(() => click(confirm))
  assert.equal(view().entities.vera.fields.отчёты, 1)
  assert.equal(view().entities.vera.fields.навык, 6)
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0].args, {})
  await modify(-1, 'gm', 'Только ведущему')
  await click(adjustment)
  await see(confirm)
  assert.doesNotMatch(await at('.rn-preview').innerText(), /6 − 1|Только ведущему/)
  assert.doesNotMatch(await at('.rn-game').innerText(), /Только ведущему/)
  await shot('hidden-modifier')
  await dispatch(() => click(confirm))
  await click(adjustment)
  await see(confirm)
  assert.doesNotMatch(await at('.rn-preview').innerText(), /6 \+ 2|6 − 1|Только ведущему/)
  await dispatch(() => click(confirm))
  await wait(60)
  assert.equal(view().entities.vera.fields.отчёты, 3)
  assert.equal(view().entities.vera.fields.силы, 24)
  assert.equal(sent.length, 3)
  assert.equal(await page.locator('#np-note:not([hidden])').count(), 0)
  console.log('Проба связи · разрешённое слагаемое в прогнозе, отмена, однократное исполнение и скрытое решение')
}

await withTurnBrowser(async open => {
  if (!process.argv.includes('--modifiers-only')) await room(open, await example('relay'), { narrow: true }, turns)
  if (!process.argv.includes('--turns-only')) await room(open, modifierProject('hex'), { lang: 'en' }, modifiers)
})
