// No listener or file picker. An isolated Edge context loads local modules
// through request interception. The controller below owns the real copy desk.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { copyDesk } from '../src/copy-desk.js'
import { hostTransfer } from '../../../desktop/host-transfer.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const origin = 'http://room-files.invalid'
const html = `<!doctype html><meta charset="utf-8">
  <link rel="stylesheet" href="/desktop/theme.css">
  <link rel="stylesheet" href="/packages/runner/style.css">
  <link rel="stylesheet" href="/packages/runner/ui/room-files.css">
  <style>body{display:block}</style>
  <main class="np-runner"><div class="rn-overlay"></div></main>`
const errors = [], calls = []
const owner = 'owner-after-delegation', lead = 'lead', player = 'a'
const members = [
  { id: owner, name: 'Организатор', online: true }, { id: lead, name: 'Ведущий', online: true },
  { id: player, name: 'Анна <em>Имя</em> $& {name}', online: true },
  { id: 'guest', name: 'Борис', online: true }, { id: 'left', name: 'Лев', online: false },
]
const snapshot = {
  sessionId: 'live-table', revision: 12, buildId: '7'.repeat(64), title: 'Кампания', version: '1.0',
  stamp: 'library-1', hostId: owner, gmId: lead,
}
const changes = [
  { key: 'drop', label: 'Закрыто для экспорта', excluded: true },
  { key: 'road', label: 'Отдых <strong>в дороге</strong>', excluded: false },
  { key: 'camp', label: 'Костёр', excluded: false },
]
const files = { project: 'Правила.npprj', save: 'Игра.npsave', pack: 'Изменения.nppack' }
const desk = copyDesk({
  people: () => members.filter(m => m.online), snapshot: () => snapshot,
  produce({ kind, keys }) {
    const items = keys?.map(key => {
      const row = changes.find(r => !r.excluded && r.key === key)
      assert.ok(row)
      return row.label
    })
    return { name: files[kind], bytes: Buffer.alloc(52428, 17), items }
  },
})
// Use the real offer, cancellation and per-seat projections. Simulate the
// receiving process after consent. No checkpoint is written by this test.
const hosts = [player, lead]
const handoff = hostTransfer({
  root: tmpdir(), snapshot: () => snapshot,
  people: () => members.filter(m => m.online).map(m => ({
    ...m, host: m.id === owner, gm: m.id === lead, canHost: hosts.includes(m.id),
  })),
  flush: () => false, capture: () => assert.fail('Unexpected checkpoint'), committed: () => assert.fail('Unexpected commit'),
})
let move = handoff.status(owner), page
function status(me) {
  const { sessionId, gmId, hostId, revision } = snapshot
  const view = { sessionId, revision, role: gmId === me ? 'gm' : 'player' }
  return { view, me, gmId, hostId, members, connection: me === hostId ? 'host' : 'client',
    addresses: ['127.0.0.1', '192.0.2.9'], endpoint: { host: '127.0.0.1', port: 47821 },
    extras: { copies: desk.status(me), hosts, move: move.phase === 'offered' ? handoff.status(me) : move } }
}

async function exchange(me, op, data, sessionId, cancel) {
  assert.equal(sessionId, snapshot.sessionId)
  calls.push({ me, op, data, sessionId })
  if (op === 'copy.selection') {
    assert.equal(me, owner)
    assert.deepEqual(data, {})
    return changes
  }
  if (op === 'copy.receive') {
    if (cancel) return { ok: false }
    const { token, size } = desk.command(me, 'begin', data)
    let offset = 0
    while (offset < size) {
      const part = desk.command(me, 'chunk', { token, offset })
      offset += Buffer.from(part.data, 'base64').length
    }
    assert.equal(offset, size)
    return { ok: true }
  }
  if (op === 'move.offer' || op === 'move.cancel') {
    const result = await handoff.command(me, op.slice(5), data)
    move = handoff.status(owner)
    return result
  }
  if (op === 'move.receive') {
    assert.equal(me, move.to)
    assert.equal(data.id, move.id)
    assert.equal(move.phase, 'offered')
    move = { ...move, phase: 'preparing', message: 'Игра остановлена. Владелец готовит контрольную копию.' }
    return { ok: true }
  }
  assert.ok(['copy.preview', 'copy.grant', 'copy.decline', 'copy.revoke', 'copy.request'].includes(op), op)
  return desk.command(me, op.slice(5), data)
}

async function setup() {
  page = await browser.newPage({ viewport: { width: 1024, height: 680 }, serviceWorkers: 'block' })
  page.on('pageerror', err => errors.push(err.message))
  page.setDefaultTimeout(7500)
  await page.route('**/*', async route => {
    const url = new URL(route.request().url()), path = url.pathname
    if (url.origin !== origin || path === '/favicon.ico') return route.abort()
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html })
    if (!/^\/(?:desktop\/theme\.css|packages\/(?:engine|project|runner|shared)\/(?:[\w-]+\/)?[\w-]+\.(?:js|css))$/.test(path)) {
      errors.push(path)
      return route.abort()
    }
    try {
      const body = await readFile(new URL('../../..' + path, import.meta.url))
      return route.fulfill({ contentType: path.endsWith('.js') ? 'text/javascript' : 'text/css', body })
    } catch (error) {
      errors.push(error.message)
      return route.abort()
    }
  })
  await page.exposeFunction('bridge', async (me, op, data, sessionId, cancel) => {
    try { return { result: await exchange(me, op, data, sessionId, cancel), state: status(me) } }
    catch (error) {
      if (!error.code || error.code === 'ERR_ASSERTION') errors.push(error.message)
      return { error: error.message, state: status(me) }
    }
  })
  await page.goto(origin)
  await page.evaluate(async () => {
    const { roomFiles } = await import('/packages/runner/ui/room-files.js')
    const { connectionForm } = await import('/packages/runner/ui/dialogs.js')
    const { box, button, el, span } = await import('/packages/runner/ui/widgets.js')
    const { setLanguage, t } = await import('/packages/runner/locale.js')
    const { default: en } = await import('/packages/runner/locales/en.js')
    const { default: files } = await import('/packages/runner/locales/room-files.js')
    // Also exercise this component before the release's dictionary is wired.
    if (!('Материалы комнаты' in en)) Object.assign(en, files)
    const layer = document.querySelector('.rn-overlay')
    let live
    window.setLanguage = setLanguage
    window.closePanel = () => { live = null; layer.replaceChildren() }
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closePanel() })
    window.update = s => { window.state = s; live?.() }
    function show(key, title, ...parts) {
      live = null
      const panel = box('rn-dialog rn-' + key, box('rn-dialog-title', el('h2', '', title),
        button('', 'close', closePanel, 'rn-flat rn-push', t('Закрыть (Esc)'))), box('rn-dialog-body', ...parts))
      layer.replaceChildren(panel)
      panel.querySelector('button').focus()
    }
    window.api = {
      async exchange(op, data, sessionId) {
        if (window.noConfirmation === op) {
          window.noConfirmation = null
          return {}
        }
        const { result, error, state: next } = await bridge(state.me, op, data, sessionId, window.cancel)
        if (window.delay === op) {
          window.delay = null
          await new Promise(resolve => { window.release = resolve })
          window.release = null
        } else update(next)
        if (error) throw Error(error)
        if (window.incompletePreview && op === 'copy.preview') {
          window.incompletePreview = false
          return { ...result, items: [] }
        }
        return result
      },
    }
    window.room = () => {
      const lobby = box('rn-lobby', ui.panel())
      for (const m of state.members) lobby.append(box('rn-detail rn-wrap', span('', m.name), ui.actions(m)))
      show('room', t('Комната'), lobby)
    }
    window.notes = []
    window.mountFiles = useForm => roomFiles({ api, status: () => state, show, close: closePanel, room,
      connectionForm: useForm ? connectionForm : undefined,
      setLive: fn => { live = fn }, report: text => notes.push(text),
      update: () => { throw Error('A reply is not a room update') } })
    window.ui = mountFiles(true)
  })
}

const by = (action, attr = '') => page.locator('[data-room-files="' + action + '"]' + attr)
const kind = (action, kind) => by(action, '[data-kind="' + kind + '"]')
const member = (action, id) => by(action, '[data-member="' + id + '"]')
const click = async target => {
  await (typeof target === 'string' ? by(target) : target).click()
  await page.waitForFunction(() => !document.querySelector('.rn-files[aria-busy=true]'))
}
const read = () => page.locator('.rn-dialog').innerText()
const change = key => by('change', '[value="' + key + '"]')
const wait = () => page.waitForFunction(() => !!window.release)
const resume = () => page.evaluate(() => window.release())
const refresh = s => page.evaluate(s => update(s), s)
const delay = op => page.evaluate(op => { window.delay = op }, op)
async function enter(me, lang = 'ru', edit = {}) {
  await page.evaluate(({ s, lang }) => {
    closePanel()
    setLanguage(lang)
    update(s)
    room()
  }, { s: { ...status(me), ...edit }, lang })
}
async function fit(width = 1024, height = 680) {
  await page.setViewportSize({ width, height })
  const overflow = await page.evaluate(() => Array.from(document.querySelectorAll(
    '.rn-dialog,.rn-dialog-body,.rn-files,.rn-files-row,.rn-files-picks,.rn-files-choice,.rn-endpoint'
  )).filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.className))
  assert.deepEqual(overflow, [], width + '×' + height)
}
async function frame(name) {
  if (!process.env.NP_ROOM_FILES_FRAMES) return
  const image = await page.locator('.rn-dialog').screenshot({ type: 'jpeg', quality: 87 })
  console.log('IMAGE ' + name + ' ' + image.toString('base64'))
}

async function roles() {
  for (const extra of [{ extras: {} }, { practice: true }, { connection: 'local' }, { connection: 'disconnected' }]) {
    await enter(owner, 'ru', extra)
    assert.equal(await page.locator('[data-room-files]').count(), 0)
  }
  await enter(lead)
  assert.equal(await by('give').count(), 0)
  assert.equal(await by('move').count(), 0)
  await enter(owner)
  assert.equal(await by('give').count(), 3)
  assert.equal(await member('move', 'guest').isDisabled(), true)
  assert.equal(await member('move', player).isEnabled(), true)
  await fit(320, 480)
  await fit()
  assert.equal(calls.length, 0)
}

async function save() {
  await enter(player)
  await click('open')
  await page.evaluate(() => { window.noConfirmation = 'copy.request' })
  await click(kind('request', 'save'))
  assert.match(await read(), /Нет подтверждения/)
  assert.ok(await kind('request', 'save').isEnabled())
  await click(kind('request', 'save'))
  assert.ok(await kind('request', 'save').isDisabled())
  const id = calls.at(-1)
  assert.deepEqual(id.data, { kind: 'save' })
  await enter(owner)
  await click('open')
  await click('review')
  assert.match(await read(), /скрытые данные.*встроенный Session Pack.*сборка/)
  assert.match(await read(), /Анна <em>Имя<\/em> \$& \{name\}/)
  assert.equal(await page.locator('em').count(), 0)
  assert.equal(await by('persistent').isChecked(), false)
  await by('persistent').check()
  await refresh(status(owner))
  assert.ok(await by('persistent').isChecked())
  await frame('save')
  snapshot.revision++
  await refresh(status(owner))
  assert.equal(await by('grant').count(), 0)
  await click('preview')
  assert.match(await read(), /Ревизия 13/)
  assert.equal(await by('persistent').isChecked(), false)
  snapshot.stamp += '!'
  await click('grant')
  assert.match(await read(), /устарело/)
  assert.equal(await by('grant').count(), 0)
  await click('preview')
  await click('grant')
  assert.equal(calls.at(-1).data.persistent, false)
  assert.equal(desk.status(owner).offers.length, 1)
  await enter(player, 'en')
  await click('open')
  assert.match(await read(), /Available copies/)
  assert.equal(await page.locator('details').count(), 0)
  await page.evaluate(() => { window.noConfirmation = 'copy.receive' })
  await click('receive')
  assert.match(await read(), /No confirmation received/)
  assert.doesNotMatch(await read(), /Copy received|Download cancelled/)
  await page.evaluate(() => { window.cancel = true })
  await click('receive')
  assert.match(await read(), /Download cancelled/)
  assert.equal(desk.status(owner).offers.length, 1)
  await page.evaluate(() => { window.cancel = false })
  await click('receive')
  assert.equal(await by('receive').count(), 0)
  assert.match(await read(), /Copy received/)
  await enter(owner)
  await click('open')
  await page.locator('summary').click()
  await page.locator('.rn-files-history .rn-files-row').first().waitFor()
  assert.match(await read(), /Отправлено/)
  await fit(320, 480)
  await fit()
}

async function packs() {
  await enter(player)
  await click('open')
  await click(kind('request', 'pack'))
  await enter(owner)
  await click('open')
  assert.equal(calls.some(c => c.op === 'copy.selection'), false)
  await click('review')
  assert.equal(calls.at(-1).op, 'copy.selection')
  assert.ok(await change('drop').isDisabled())
  assert.ok(await by('preview').isDisabled())
  await change('camp').check()
  await refresh(status(owner))
  assert.ok(await change('camp').isChecked())
  await click('reload')
  assert.ok(await change('camp').isChecked())
  await click('preview')
  assert.deepEqual(calls.at(-1).data.keys, ['camp'])
  assert.match(await read(), /Костёр/)
  await click('edit')
  await change('camp').uncheck()
  await change('road').check()
  await click('preview')
  assert.deepEqual(calls.at(-1).data.keys, ['road'])
  await by('persistent').check()
  await click('grant')
  assert.equal(calls.at(-1).data.persistent, true)
  await enter(player)
  await click('open')
  assert.doesNotMatch(await read(), /Костёр|в дороге|Закрыто для экспорта/)
  await click('receive')
  await click('receive')
  assert.equal(desk.status(player).offers.length, 1)
  const { id } = desk.status(player).offers[0]
  const { token } = desk.command(player, 'begin', { id })
  await enter(owner)
  await click('open')
  assert.match(await read(), /Идёт передача/)
  await click('revoke')
  assert.throws(() => desk.command(player, 'chunk', { token, offset: 0 }), { code: 'UNAVAILABLE' })

  const request = desk.command(lead, 'request', { kind: 'pack', keys: ['road'] })
  await refresh(status(owner))
  await page.evaluate(() => { window.incompletePreview = true })
  await click('review')
  assert.match(await read(), /устарело/)
  assert.equal(await by('grant').count(), 0)
  await click('preview')
  assert.deepEqual(calls.at(-1).data, { requestId: request.id, kind: 'pack', to: lead })
  assert.equal(await by('change').count(), 0)
  assert.equal(await by('reload').count(), 0)
  assert.match(await read(), /Отдых <strong>в дороге<\/strong>/)
  await frame('locked')
  await click('grant')
  assert.deepEqual(desk.status(owner).offers[0].keys, ['road'])
  await enter(lead)
  await click('open')
  await click('decline')
  await click(kind('request', 'project'))
  await enter(owner)
  await click('open')
  await click('decline')
  assert.equal(desk.status(owner).requests.length, 0)
  await click('back')
  await click(member('give', lead))
  await click(kind('choose', 'project'))
  await click('grant')
  assert.equal(desk.status(lead).offers[0].kind, 'project')
  await click('revoke')
}

async function selectionLimit() {
  const size = changes.length
  for (let n = size; n < 512; ++n) {
    const key = n === size ? '__proto__' : 'set-' + n
    const label = n === size ? 'Запас ' + 'И'.repeat(1018) : 'Шаблон ' + n
    changes.push({ key, label, excluded: false })
  }
  await enter(owner)
  await click(member('give', player))
  await click(kind('choose', 'pack'))
  assert.equal(await by('change').count(), 512)
  await fit(320, 480)
  await change('__proto__').check()
  await by('search').fill('шаблон 511')
  const s = status(owner)
  s.extras.copies.history = []
  await refresh(s)
  assert.ok(await by('search').evaluate(e => document.activeElement === e))
  assert.equal(await by('search').inputValue(), 'шаблон 511')
  await change('set-511').check()
  await by('search').fill('Нет такого имени')
  assert.match(await read(), /Совпадений нет/)
  assert.match(await read(), /Выбрано · 2 из 511/)
  await click('preview')
  assert.deepEqual(calls.at(-1).data.keys, ['__proto__', 'set-511'])
  await fit(320, 480)
  assert.equal(await page.locator('.rn-files-items li').count(), 2)
  await click('edit')
  assert.equal(await by('search').inputValue(), 'Нет такого имени')
  changes.splice(size)
  await click('reload')
  assert.equal(await by('search').count(), 0)
  assert.ok(await by('preview').isDisabled())
  await fit()
}

async function stalePages() {
  const unexpected = [
    { ...status(owner), gmId: player },
    { ...status(owner), view: { ...status(owner).view, role: 'gm' } },
    { ...status(owner), view: { ...status(owner).view, sessionId: 'other-game' } },
    { ...status(owner), connectionId: 'new-wire' },
    { ...status(owner), connection: 'disconnected', view: null },
    { ...status(owner), hostId: player },
    { ...status(owner), extras: {} },
  ]
  for (const next of unexpected) {
    await enter(owner)
    await click(member('give', player))
    await delay('copy.preview')
    await kind('choose', 'save').click()
    await wait()
    await refresh(next)
    assert.equal(await page.locator('.rn-dialog').count(), 0)
    await enter(owner)
    await resume()
    assert.equal(await by('grant').count(), 0)
    assert.equal(await page.locator('.rn-room').count(), 1)
  }

  await click(member('give', player))
  await delay('copy.selection')
  await kind('choose', 'pack').click()
  await wait()
  await page.keyboard.press('Escape')
  await enter(lead)
  await click('open')
  await resume()
  assert.doesNotMatch(await read(), /Костёр|в дороге|Закрыто для экспорта/)

  await enter(owner)
  await click(member('give', player))
  await click(kind('choose', 'pack'))
  await change('camp').check()
  await click('preview')
  const gone = status(owner)
  gone.members = members.filter(m => m.id !== player)
  desk.disconnect(player)
  await refresh(gone)
  assert.equal(await by('grant').count(), 0)
  assert.doesNotMatch(await read(), /Костёр|в дороге|Закрыто для экспорта/)

  // A second click while waiting must not issue another grant. An old answer
  // must not reopen a dialog the owner already closed.
  await enter(owner)
  await click(member('give', player))
  await click(kind('choose', 'save'))
  const count = calls.length
  await delay('copy.grant')
  await by('grant').evaluate(b => { b.click(); b.click() })
  await wait()
  assert.equal(calls.length, count + 1)
  await page.keyboard.press('Escape')
  await resume()
  assert.equal(await page.locator('.rn-dialog').count(), 0)
  await enter(player)
  await click('open')
  await delay('copy.receive')
  await by('receive').click()
  await wait()
  await refresh({ ...status(player), connection: 'disconnected', view: null })
  await enter(player)
  await click('open')
  await resume()
  assert.doesNotMatch(await read(), /Копия получена/)
  assert.deepEqual(await page.evaluate(() => notes), [])
}

async function newOffer() {
  await enter(owner)
  await click(member('move', player))
  assert.match(await read(), /полную сборку.*скрытыми данными мира.*Session Pack/)
  assert.match(await read(), /новое приглашение/)
  assert.equal(move.phase, 'idle')
  await click('offer')
  assert.equal(move.phase, 'offered')
  assert.deepEqual(calls.at(-1).data, { to: player })
  assert.equal(await by('accept').count(), 0)
}

async function prepareHost(web = false) {
  await enter(player, 'en')
  await page.evaluate(web => {
    api.web = web ? { joinPort: 48011 } : null
    // Both the injected form and the default import should work.
    window.ui = mountFiles(!web)
    room()
    document.querySelector('.np-runner').classList.toggle('rn-web', web)
  }, web)
  await click('open')
  await click('accept')
  assert.match(await read(), /full build.*hidden world data.*Session Pack/)
  assert.match(await read(), /new invitation/)
  const field = name => page.locator('[name="' + name + '"]')
  await field('name').fill('Новый хост')
  if (!web) await field('host').selectOption('192.0.2.9')
  await field('port').fill('47830')
  await field('password').fill('only-for-this-test')
  const attempts = calls.length
  await by('host').click()
  assert.equal(calls.length, attempts)
  await by('consent').check()
  await field('name').focus()
  const next = status(player)
  next.extras.copies.requests.push({ id: 'later', kind: 'save', from: player })
  next.extras.move = { ...move, message: 'Владелец предложил передачу хоста. Игра продолжается.' }
  await refresh(next)
  assert.ok(await field('name').evaluate(e => document.activeElement === e))
  assert.equal(await field('name').inputValue(), 'Новый хост')
  assert.equal(await field('port').inputValue(), '47830')
  assert.equal(await field('password').inputValue(), 'only-for-this-test')
  assert.ok(await by('consent').isChecked())
  if (!web) assert.equal(await field('host').inputValue(), '192.0.2.9')
  await fit(320, 480)
  await fit(568, 320)
  await fit()
  await frame(web ? 'web' : 'host')
}

async function transfer() {
  await newOffer()
  await click('cancel')
  assert.equal(move.phase, 'idle')
  await newOffer()
  await enter(lead)
  await click('open')
  assert.equal(await by('cancel').count() + await by('accept').count(), 0)
  await enter(player)
  await click('open')
  await click('cancel')
  assert.equal(move.phase, 'idle')

  await newOffer()
  await prepareHost()
  await delay('move.receive')
  await by('host').click()
  await wait()
  assert.deepEqual(calls.at(-1).data, { id: move.id,
    host: { host: '192.0.2.9', port: 47830, name: 'Новый хост', password: 'only-for-this-test' } })
  await refresh(status(player))
  assert.equal(await page.locator('form').count(), 0)
  assert.match(await read(), /Preparing a checkpoint/)
  Object.assign(move, { phase: 'sending', size: 1000, sent: 750, message: 'Игра остановлена. Идёт передача и проверка копии.' })
  await refresh(status(player))
  assert.match(await read(), /75%/)
  await click('cancel')
  await resume()
  assert.equal(move.phase, 'idle')
  assert.equal(await page.locator('.rn-copies').count(), 1)

  await newOffer()
  await prepareHost(true)
  await by('host').click()
  await page.locator('.rn-dialog').waitFor({ state: 'detached' })
  assert.equal(calls.at(-1).data.host.host, '127.0.0.1')
  assert.equal(calls.at(-1).data.host.port, 47830)
  move = { ...move, phase: 'committed', message: 'Старый стол заблокирован. Контрольная копия осталась в папке transfers в данных NP.' }
  await enter(owner, 'en')
  assert.equal(await by('give').count() + await by('move').count(), 0)
  await click('open')
  assert.match(await read(), /locked.*checkpoint.*transfers/i)
  assert.equal(await by('cancel').count(), 0)
  move.phase = 'uncertain'
  await refresh(status(owner))
  assert.match(await read(), /Do not start/)
  assert.match(await read(), /Compare both copies in the transfers folders/)
  assert.equal(await by('cancel').count(), 0)
  assert.equal(await by('request').count() + await by('receive').count(), 0)
  await frame('uncertain')
  move = { phase: 'idle', message: 'Передача отменена. Исходная партия осталась у владельца. Уже переданные данные нельзя отозвать.' }
  await refresh(status(owner))
  assert.match(await read(), /Transfer cancelled.*original game.*cannot be recalled/)
  assert.equal(await by('cancel').count(), 0)
  move.message = 'Владельцу не удалось записать контрольную копию. Проверьте место и права на запись в папку transfers.'
  await refresh(status(owner))
  assert.match(await read(), /could not write the checkpoint.*Check free space/)
  assert.doesNotMatch(await read(), /не удалось/)
}

const browser = await chromium.launch({
  executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'],
})
try {
  await setup()
  await roles()
  await save()
  await packs()
  await selectionLimit()
  await stalePages()
  await transfer()
  assert.deepEqual(errors, [])
  console.log('Room files OK · ' + calls.length + ' exchanges')
} catch (error) {
  console.error(errors)
  if (page && !page.isClosed()) {
    await frame('failure').catch(() => {})
    console.error((await read().catch(() => ''))?.slice(0, 400))
  }
  throw error
} finally {
  desk.dispose()
  handoff.dispose()
  await browser.close()
}
