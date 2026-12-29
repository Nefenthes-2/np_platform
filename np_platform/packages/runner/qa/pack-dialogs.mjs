// Isolated Edge, no HTTP server, user profile, file picker or live exchange.
// The host is mocked, but both the layer order and the actual before/after
// values come from the same NP Project calls used for a running party.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { buildProject, buildForParty } from '../../project/index.js'
import { comparePackBuilds } from '../../project/src/overlays.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const origin = 'http://pack-dialogs.invalid'
const html = '<!doctype html><meta charset="utf-8">' +
  '<link rel="stylesheet" href="/desktop/theme.css"><link rel="stylesheet" href="/packages/runner/style.css">' +
  '<link rel="stylesheet" href="/packages/runner/ui/pack-dialogs.css">' +
  '<style>body{display:block;margin:0;height:100dvh}</style>' +
  '<main class="np-runner"><button id="entry">Runner</button><div class="rn-overlay" hidden></div></main>'
const errors = [], calls = []
const source = {
  format: 1, pack_format: 2, id: 'sword', name: 'Оружейная', version: '1',
  rules: { types: { Клинок: { fields: { урон: 8, вес: 3 } } }, entities: { 'меч.2': { type: 'Клинок' } } },
  packs: [
    { format: 2, id: 'fire.1', name: 'Искра', version: '3', conflict_policy: 'atomic', priority: -4,
      entities: { 'меч.2': { fields: { урон: 10, вес: 0 } } } },
    { format: 2, id: 'off', name: 'Запас', version: '1', priority: -10 },
    { format: 2, id: 'ice', name: 'Лёд', version: '2', priority: 10, entities: { 'меч.2': { fields: { урон: 15 } } } },
  ],
  pack_settings: { 'fire.1': { priority: 10 }, off: { enabled: false } },
  campaign: { scene: { id: 'shop', mode: 'free', participants: ['меч.2'] } },
}
const original = JSON.stringify(source)
const base = buildProject(source)
const { layers, entries, warnings, overlaps } = base.packReport
const proposals = new Map()
const list = { revision: 13, buildId: base.id, layers,
  ties: entries.filter(e => e.warning).map(({ path, winner }) => ({ path, winner })) }
const info = { warning: warnings > 0, count: warnings, overlaps, enabled: true, key: 'conflicts', hasReport: true, written: true }
const local = { connection: 'local', me: 'gm', gmId: 'gm', hostId: 'gm',
  view: { sessionId: 'qa-session', revision: 13, role: 'gm' }, extras: { packs: info } }
const remote = { ...local, connection: 'client', me: 'alice', gmId: 'alice', connectionId: 'wire' }
const guest = { ...remote, me: 'bob', view: { ...local.view, role: 'player' },
  extras: { packs: { ...info, count: null, error: 'PRIVATE', overlaps: 99 } } }
const owner = { ...guest, connection: 'host', me: 'gm' }
const author = 'Алиса {name} <script> $&'
const reportText = 'PRIVATE\n<em>отчёт</em> ' + 'x'.repeat(450)
let page
const by = (action, pack) => page.locator((pack ? '[data-pack-id="' + pack + '"] ' : '') + '[data-packs="' + action + '"]')
const action = (name, id) => by(name, id).click()
const order = () => page.locator('[data-pack-id]').evaluateAll(rows => rows.map(row => row.dataset.packId))
const dialogText = () => page.locator('.rn-dialog').innerText()
const active = kind => page.locator('[data-pack-page="' + kind + '"]:not([aria-busy])').waitFor()
const idle = () => page.waitForFunction(() => !document.querySelector('[aria-busy=true]'))
const closed = () => page.locator('.rn-dialog').waitFor({ state: 'detached' })
const start = name => page.evaluate(name => dialogs[name](), name)
const update = data => page.evaluate(s => { window.seat = s; window.live?.() }, data)
const hold = () => page.evaluate(() => { window.delay = true })
const release = async () => {
  await page.waitForFunction(() => !!window.resume)
  await page.evaluate(() => { window.resume(); delete window.resume })
  await idle()
}
const setResult = result => page.evaluate(r => { window.reply = r }, result)
const callsOf = op => calls.filter(c => c.op === op)

async function route(r) {
  const { pathname, origin: from } = new URL(r.request().url())
  if (from !== origin) return r.abort()
  if (pathname === '/') return r.fulfill({ contentType: 'text/html', body: html })
  if (!/^\/(?:desktop\/theme\.css|packages\/(?:shared\/(?:generator-editor\.css|wording\.js)|runner\/(?:[\w-]+\/)?[\w-]+\.(?:js|css)))$/.test(pathname)) {
    if (pathname !== '/favicon.ico') errors.push('Unexpected request ' + pathname)
    return r.abort()
  }
  try {
    const body = await readFile(new URL('../../..' + pathname, import.meta.url))
    return r.fulfill({ contentType: pathname.endsWith('.js') ? 'text/javascript' : 'text/css', body })
  } catch (error) {
    errors.push(error.message)
    return r.abort()
  }
}

function exchange({ op, payload, sessionId, connection, revision }) {
  calls.push({ op, payload, sessionId })
  if (sessionId !== 'qa-session') errors.push('wrong sessionId')
  if (op === 'packs.list') return { ...list, revision }
  if (op === 'packs.preview') {
    const next = buildForParty(source, payload)
    const plan = { id: 'preview-' + calls.length, revision, layers: next.packReport.layers,
      changes: comparePackBuilds(base, next), warnings: next.packReport.warnings }
    proposals.set(plan.id, plan)
    return plan
  }
  if (op === 'packs.confirm') return { pending: connection === 'client' }
  if (op === 'packs.proposal') {
    const plan = proposals.get(payload.id)
    return { fromName: author, revision, before: layers, after: plan.layers, count: plan.changes.length,
      warnings: plan.warnings, changes: [{ path: ['PRIVATE'], before: 'PRIVATE' }] }
  }
  if (op === 'packs.answer') return { ok: true }
  if (op === 'report.open' || op === 'report.read') return { text: reportText }
  if (op === 'report.retry') return { written: true }
  errors.push(op)
}

async function setup(browser) {
  page = await browser.newPage({ viewport: { width: 1024, height: 680 }, locale: 'ru-RU', serviceWorkers: 'block' })
  page.on('pageerror', e => errors.push(e.message))
  page.on('download', () => errors.push('unexpected download'))
  page.setDefaultTimeout(6000)
  await page.route('**/*', route)
  await page.exposeFunction('issue', exchange)
  await page.goto(origin)
  await page.evaluate(async () => {
    const { packDialogs } = await import('/packages/runner/ui/pack-dialogs.js')
    const { box, button, el } = await import('/packages/runner/ui/widgets.js')
    const { setLanguage, t } = await import('/packages/runner/locale.js')
    const { default: en } = await import('/packages/runner/locales/en.js')
    const { default: strings } = await import('/packages/runner/locales/pack-dialogs.js')
    // Also works before the coordinator connects the dictionary.
    Object.assign(en, strings)
    window.language = setLanguage
    const layer = document.querySelector('.rn-overlay')
    const entry = document.querySelector('#entry')
    window.events = []
    function close() {
      window.live = null
      layer.hidden = true
      layer.replaceChildren()
      entry.inert = false
      entry.focus()
    }
    function show(key, title, ...parts) {
      if (key !== 'packs') throw Error(key)
      window.live = null
      const panel = box('rn-dialog rn-' + key, box('rn-dialog-title', el('h2', '', title),
        button('', 'close', close, 'rn-flat rn-push', t('Закрыть (Esc)'))), box('rn-dialog-body', ...parts))
      panel.setAttribute('role', 'dialog')
      panel.setAttribute('aria-label', title)
      layer.replaceChildren(panel)
      entry.inert = true
      layer.hidden = false
      panel.querySelector('button').focus()
    }
    document.addEventListener('keydown', e => { if (e.key === 'Escape') close() })
    window.dialogs = packDialogs({ show, close, status: () => seat, setLive: fn => { window.live = fn },
      report: text => events.push(text), update: () => { throw Error('A command response is not a view') },
      api: { async exchange(op, payload, sessionId) {
        const { connection, view: { revision } } = seat
        const override = window.reply
        delete window.reply
        const actual = await issue({ op, payload, sessionId, connection, revision })
        if (window.delay) {
          window.delay = false
          await new Promise(resolve => { window.resume = resolve })
        }
        if (override?.failure) throw Error(override.failure)
        return override ?? actual
      } },
    })
  })
}

async function fit(kind, widths = [1024, 540, 320, 280]) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: width < 600 ? 480 : 680 })
    const bad = await page.evaluate(() => [...document.querySelectorAll('.rn-dialog, .rn-dialog-body, .rn-pack-content, .rn-pack-row, .rn-pack-pair, pre')]
      .filter(el => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1)
      .map(e => [e.className, e.scrollWidth, e.clientWidth]))
    assert.deepEqual(bad, [], kind + ' at ' + width + ' ' + JSON.stringify(bad))
  }
  await page.setViewportSize({ width: 1024, height: 680 })
}

async function noticesAndReports() {
  await update({ ...local, extras: { packs: { ...info, warning: false } } })
  assert.equal(await start('notice'), false)
  await closed()
  for (const s of [guest, owner]) {
    await update(s)
    assert.equal(await start('open'), false)
    assert.equal(await start('approval'), false)
    await start('notice')
    assert.doesNotMatch(await dialogText(), /PRIVATE|\d|Искра|Отчёт|отчёт/)
    assert.equal(await page.locator('[data-packs]').count(), 1)
    await action('continue')
    await closed()
  }
  await update({ ...guest, extras: { packs: { ...guest.extras.packs, count: 2 } } })
  await start('notice')
  assert.match(await dialogText(), /Публичных конфликтов · 2/)
  await update(guest)
  assert.doesNotMatch(await page.locator('.rn-dialog').textContent(), /Публичных|PRIVATE|\d/)
  await action('continue')
  assert.deepEqual(calls, [])

  await update(local)
  await start('notice')
  await fit('notice')
  await setResult({ opened: true })
  await action('open-report')
  await idle()
  assert.match(await dialogText(), /Отчёт открыт/)
  await setResult({ failure: 'Файл недоступен' })
  await action('open-report')
  await action('read')
  await active('report')
  assert.equal(await page.locator('pre').textContent(), reportText)
  assert.equal(await page.locator('em, [download]').count(), 0)
  await fit('report')
  await action('back')
  await update({ ...local, extras: { packs: { ...info, written: false, error: 'Диск заполнен' } } })
  assert.match(await dialogText(), /Диск заполнен/)
  assert.equal(await by('open-report').count(), 0)
  await action('read')
  await active('report')
  await action('back')
  await setResult({ written: false, error: 'Нет доступа' })
  await action('retry')
  await idle()
  assert.match(await dialogText(), /Нет доступа/)
  assert.equal(await by('open-report').count(), 0)
  await action('retry')
  await action('open-report')
  await active('report')
  await page.evaluate(() => { window.privatePage = document.querySelector('[data-pack-page]') })
  await update(guest)
  await closed()
  assert.equal(await page.evaluate(() => privatePage.textContent), '')

  // A delayed reply cannot replace a different notice or reopen a dismissed report.
  await update(remote)
  await start('open')
  await active('list')
  await hold()
  await action('open-report')
  await update(guest)
  await start('notice')
  await release()
  await active('notice')
  assert.doesNotMatch(await dialogText(), /PRIVATE/)
  await action('continue')
  await update(local)
  await start('notice')
  await hold()
  await action('open-report')
  await page.keyboard.press('Escape')
  await start('notice')
  await release()
  assert.doesNotMatch(await dialogText(), /PRIVATE/)
  await action('continue')
  await hold()
  await start('open')
  await update({ ...local, view: { ...local.view, sessionId: 'other' } })
  await release()
  await closed()
  await update(remote)
  await hold()
  await start('open')
  await update({ ...remote, view: { ...remote.view, revision: 14 } })
  await release()
  assert.match(await dialogText(), /Партия изменилась/)
  assert.deepEqual(await order(), [])
  await action('reload')
  await active('list')
  assert.equal((await order()).length, 3)
  // The host can withdraw permissions between a render and a button click.
  const length = calls.length
  await page.evaluate(s => { window.seat = s }, guest)
  await action('open-report')
  await closed()
  assert.equal(calls.length, length)
  await update({ ...local, extras: { packs: { ...info, warning: false, count: 0, hasReport: false, written: false } } })
  await setResult({ ...list, ties: [] })
  await start('open')
  await active('list')
  assert.equal(await by('open-report').count(), 0)
  assert.equal(await by('retry').count(), 0)
  assert.equal(await by('resolve').innerText(), 'Изменить приоритеты')
}

async function priorities() {
  await update(local)
  await start('open')
  await active('list')
  assert.deepEqual(await order(), ['fire.1', 'off', 'ice'])
  assert.match(await dialogText(), /Пропущен целиком/)
  assert.match(await dialogText(), /меч\.2 › fields › урон/)
  assert.match(await dialogText(), /Выбран пакет «ice»/)
  assert.match(await dialogText(), /Отключён/)
  await fit('list')
  await action('resolve')
  const field = by('priority', 'fire.1')
  assert.equal(await field.inputValue(), '10')
  assert.equal(await by('preview').isDisabled(), true)
  assert.equal(await by('up', 'fire.1').isDisabled(), true)
  assert.equal(await by('down', 'ice').isDisabled(), true)
  for (const text of ['', '2.5', '12e2', '2147483648', '-2147483649', '0xFF', 'Infinity']) {
    await field.fill(text)
    assert.equal(await by('preview').isDisabled(), true, text)
    assert.equal(await field.getAttribute('aria-invalid'), 'true')
  }
  await field.fill('2147483647')
  await by('priority', 'ice').fill('-2147483648')
  await fit('edit')
  await action('preview')
  await active('preview')
  assert.equal(await by('confirm').evaluate(b => {
    const r = b.getBoundingClientRect(), body = b.closest('.rn-dialog-body').getBoundingClientRect()
    return r.bottom <= body.bottom && r.top >= body.top
  }), true)
  const payload = callsOf('packs.preview').at(-1).payload
  assert.deepEqual(payload.order, ['fire.1', 'off', 'ice'])
  assert.equal(payload.settings['fire.1'].priority, 2147483647)
  assert.equal(payload.settings.ice.priority, -2147483648)
  assert.match(await dialogText(), /новый сеанс/)
  assert.match(await dialogText(), /подтвердить назначения/)
  assert.equal(await page.locator('.rn-pack-diff').count(), 2)
  assert.deepEqual(await page.locator('.rn-pack-diff pre').allTextContents(), ['15', '10', '0'])
  await fit('preview')
  await action('back')
  assert.equal(await field.inputValue(), '2147483647')
  await action('reset', 'fire.1')
  assert.equal(await field.inputValue(), '-4')
  await action('reset', 'ice')
  await action('preview')
  await active('preview')
  assert.equal(callsOf('packs.preview').at(-1).payload.settings['fire.1'].priority, null)
  assert.match(await dialogText(), /Итоговые значения не изменятся/)
  await action('cancel')
  await active('list')
  assert.equal(callsOf('packs.confirm').length, 0)
  await action('resolve')
  await action('down', 'fire.1')
  await action('up', 'ice')
  assert.deepEqual(await order(), ['off', 'ice', 'fire.1'])
  await setResult({ failure: 'Несовместимый перенос' })
  await action('preview')
  await idle()
  assert.match(await dialogText(), /Несовместимый перенос/)
  assert.equal(await by('confirm').count(), 0)
  await action('preview')
  await active('preview')
  const chosen = callsOf('packs.preview').at(-1).payload
  assert.deepEqual(chosen.order, ['off', 'ice', 'fire.1'])
  assert.equal(chosen.settings['fire.1'].priority, 10)
  assert.match(await dialogText(), /Конфликтов после применения · 1/)
  assert.equal(await by('confirm').innerText(), 'Применить')
  await hold()
  await action('confirm')
  assert.equal(await by('confirm').isDisabled(), true)
  await by('confirm').evaluate(b => b.click())
  await release()
  await closed()
  assert.equal(callsOf('packs.confirm').length, 1)
  assert.deepEqual(callsOf('packs.confirm')[0].payload, { id: [...proposals.keys()].at(-1) })
}

async function remoteDecision() {
  await update(remote)
  await start('notice')
  await action('resolve')
  await active('edit')
  const field = by('priority', 'fire.1')
  await field.fill('12')
  await hold()
  await action('preview')
  const advanced = { ...remote, view: { ...remote.view, revision: 14 } }
  await update(advanced)
  await release()
  await active('edit')
  assert.match(await dialogText(), /изменилась/)
  await action('preview')
  await active('preview')
  await update({ ...remote, view: { ...remote.view, revision: 15 } })
  await active('edit')
  assert.equal(await by('confirm').count(), 0)
  assert.equal(await field.inputValue(), '12')
  await update(remote)
  await action('preview')
  await active('preview')
  assert.equal(await by('confirm').innerText(), 'Отправить владельцу')
  await action('confirm')
  await closed()
  assert.match(await page.evaluate(() => events.at(-1)), /Предложение отправлено/)
  const id = callsOf('packs.confirm').at(-1).payload.id
  const approval = { id, revision: 13, fromName: author, count: proposals.get(id).changes.length }
  const offered = { ...owner, extras: { packs: { ...owner.extras.packs, approval } } }
  await update({ ...guest, extras: offered.extras })
  assert.equal(await start('approval'), false)
  await update(offered)
  assert.equal(await start('open'), false)
  await start('approval')
  await active('approval')
  assert.match(await dialogText(), /Алиса \{name\} <script> \$&/)
  assert.match(await dialogText(), /Ревизия 13/)
  assert.match(await dialogText(), /приоритет 10/)
  assert.match(await dialogText(), /приоритет 12/)
  assert.doesNotMatch(await dialogText(), /PRIVATE|меч|урон|fields|отчёт|[a-f0-9]{64}/)
  assert.equal(await page.locator('.rn-dialog script, .rn-dialog a').count(), 0)
  await fit('approval')
  await action('decline')
  await closed()
  assert.deepEqual(callsOf('packs.answer').at(-1).payload, { id, approve: false })
  await update(remote)
  await start('open')
  await action('resolve')
  await field.fill('14')
  await action('preview')
  await action('confirm')
  await closed()
  const nextId = callsOf('packs.confirm').at(-1).payload.id
  assert.notEqual(id, nextId)
  const next = { ...offered, extras: { packs: { ...offered.extras.packs, approval: { ...approval, id: nextId } } } }
  await update(next)
  await hold()
  await start('approval')
  await update(offered) // Same author and revision, different proposal.
  await release()
  await closed()
  await update(next)
  await setResult({ fromName: 'PRIVATE', revision: 1, count: 99 })
  await start('approval')
  await active('approval')
  assert.equal(await by('approve').count(), 0)
  assert.doesNotMatch(await dialogText(), /PRIVATE/)
  await page.keyboard.press('Escape')
  await closed()
  await start('approval')
  await active('approval')
  await update({ ...next, view: { ...next.view, revision: 14 } })
  await closed()
  await update(next)
  await setResult({ failure: 'PRIVATE' })
  await start('approval')
  await active('approval')
  assert.doesNotMatch(await dialogText(), /PRIVATE/)
  assert.equal(await by('approve').count(), 0)
  await action('reload')
  await active('approval')
  await action('approve')
  await closed()
  assert.deepEqual(callsOf('packs.answer').map(c => c.payload), [{ id, approve: false }, { id: nextId, approve: true }])
}

async function edgeCases() {
  await page.evaluate(() => language('en'))
  await update({ ...remote, extras: { packs: { ...info, written: false, error: 'Недостаточно места для отчёта.' } } })
  await start('notice')
  assert.match(await dialogText(), /not enough disk space/)
  await fit('disk failure')
  await update(remote)
  assert.equal(await by('continue').innerText(), 'Continue')
  await setResult({ ...list, layers: layers.map(l => l.id === 'ice' ? { ...l, name: 'Пакеты ' + 'И'.repeat(240) } : l),
    ties: Array.from({ length: 21 }, () => list.ties[0]) })
  await action('resolve')
  await active('edit')
  assert.equal(await by('preview').innerText(), 'Preview')
  assert.match(await dialogText(), /Пакеты И{240}/)
  assert.equal(await page.locator('.rn-pack-tie').count(), 20)
  await action('more')
  assert.equal(await page.locator('.rn-pack-tie').count(), 21)
  await fit('long name')
  await by('priority', 'fire.1').fill('40')
  await setResult({ id: 'preview-qa', revision: 13, layers, changes: [
    { path: ['a.b', 'c'], before: null, after: false },
    { path: ['a', 'b.c'], before: { long: 'A'.repeat(1000) } },
  ], warnings: 0 })
  await action('preview')
  await active('preview')
  assert.match(await dialogText(), /a\.b › c/)
  assert.match(await dialogText(), /a › b\.c/)
  assert.match(await dialogText(), /null/)
  assert.match(await dialogText(), /false/)
  await fit('long values')
  await update({ ...remote, connectionId: 'another-wire' })
  await closed()
  await start('open')
  await action('resolve')
  await by('priority', 'fire.1').fill('20')
  await action('preview')
  await active('preview')
  await hold()
  await action('confirm')
  const n = await page.evaluate(() => events.length)
  await update(guest)
  await start('notice')
  await release()
  assert.equal(await page.evaluate(() => events.length), n)
  await active('notice')
  assert.doesNotMatch(await dialogText(), /PRIVATE|Искра|Report|ice|fields/)
  await page.keyboard.press('Escape')
  await closed()
}

const browser = await chromium.launch({
  ...(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : { channel: 'msedge' }),
  headless: true,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'],
})
try {
  await setup(browser)
  await noticesAndReports()
  await priorities()
  await remoteDecision()
  await edgeCases()
  for (const { op, payload } of calls) {
    if (op === 'packs.preview') {
      assert.deepEqual(Object.keys(payload).sort(), ['order', 'settings'])
      for (const item of Object.values(payload.settings)) assert.deepEqual(Object.keys(item), ['priority'])
    } else if (['packs.proposal', 'packs.confirm'].includes(op)) assert.deepEqual(Object.keys(payload), ['id'])
    else if (op !== 'packs.answer') assert.deepEqual(payload, {})
  }
  assert.equal(JSON.stringify(source), original)
  assert.deepEqual(errors, [])
  console.log('Pack dialogs OK · RU/EN · local GM, remote GM, owner, guest · ' + calls.length + ' mock exchanges')
} catch (error) {
  console.error(errors, calls.at(-1))
  if (page && !page.isClosed()) console.error((await page.locator('body').innerText()).slice(0, 1000))
  throw error
} finally {
  await browser.close()
}
