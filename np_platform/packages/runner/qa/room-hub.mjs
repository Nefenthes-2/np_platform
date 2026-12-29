// Exercise mountRunner and its real dialogs. Playwright serves local modules
// from memory. No listener, user profile, native file picker or live exchange.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createSession } from '../../engine/index.js'
import { gameBuild } from './fixture.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const origin = 'https://room-hub.invalid'
const html = `<!doctype html><meta charset="utf-8">
  <link rel="stylesheet" href="/desktop/theme.css">
  <link rel="stylesheet" href="/packages/runner/style.css">
  <style>html,body,main{display:block;height:100%;margin:0}</style><main></main>`
const errors = [], calls = []
const table = createSession(gameBuild(), { seed: 1 })
const gm = table.view('gm'), player = table.view('guest')
const { sessionId, revision } = gm
const members = [
  { id: 'host', name: 'Организатор', online: true, canLead: true },
  { id: 'leader', name: 'Анна <b>Тест</b> $& {name}', online: true, canLead: true },
  { id: 'guest', name: 'Игрок', online: true, canLead: true },
  { id: 'gone', name: 'Отошёл', online: false },
]
const fromName = members[1].name
const info = { enabled: true, key: 'first', warning: true, count: 1, overlaps: 2, hasReport: true, written: true }
const quiet = { ...info, warning: false, count: 0 }
const publicNotice = { enabled: false, key: info.key, warning: true, count: null }
const edits = { revision: 0, count: 0, away: false }
const desk = { copies: { requests: [], offers: [] }, move: { phase: 'idle' } }
const host = { ...desk, hosts: ['leader'] }
const approval = { id: 'proposal', fromName, count: 1, revision }
const checkpoint = { id: 'save-1', fromName, revision }
const offer = { id: 'file', to: 'guest', kind: 'save', name: 'a.npsave', version: '1', revision, size: 128, title: 'Проба' }
const move = { id: 'transfer', phase: 'offered', from: 'host', fromName: members[0].name, to: 'guest', toName: members[2].name }
const layers = ['a', 'b'].map((id, order) => ({ kind: 'pack', id, version: '1', order, priority: 10 }))
const after = [layers[1], { ...layers[0], effective: 20 }]
const secret = 'PRIVATE-REPORT <img src=secret>'
const changes = { revision: 0, items: [], templates: [{ id: 'ира', label: 'Ира' }] }
const local = extras => ({ connection: 'local', me: 'gm', gmId: 'gm', hostId: 'gm', view: gm,
  members: [{ id: 'gm', name: 'Ведущий', online: true }], addresses: ['127.0.0.1'], chat: [], portraits: {}, extras })
const online = (me, gmId, extras) => ({
  ...local(extras), connection: me === 'host' ? 'host' : 'client', me, hostId: 'host', gmId, members,
  view: gmId === me ? gm : player, endpoint: { host: '127.0.0.1', port: 47821 },
})
const lost = { ...online('guest', 'leader'), connection: 'disconnected', view: null, members: [] }

async function serve(route) {
  const { pathname, origin: source } = new URL(route.request().url())
  if (source !== origin) return route.abort()
  if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html })
  if (pathname === '/packages/runner/ui/chart.svg')
    return route.fulfill({ contentType: 'image/svg+xml', body: await readFile(new URL('../ui/chart.svg', import.meta.url)) })
  if (!/^\/(?:desktop\/theme\.css|packages\/(?:engine|project|runner|shared)\/(?:[\w-]+\/)*[\w-]+\.(?:js|css))$/.test(pathname)) {
    if (pathname !== '/favicon.ico') errors.push(pathname)
    return route.abort()
  }
  const body = await readFile(new URL('../../..' + pathname, import.meta.url))
  return route.fulfill({ contentType: pathname.endsWith('.js') ? 'text/javascript' : 'text/css', body })
}

function exchange({ op, data, session, remote }) {
  calls.push({ op, data, session })
  if (session !== sessionId) errors.push('Wrong session for ' + op)
  switch (op) {
    case 'packs.list': return { revision, layers, ties: [{ path: ['secret', 'PRIVATE'], winner: 'b' }] }
    case 'packs.preview': return { revision, id: approval.id, layers: after, changes: [], warnings: 0 }
    case 'packs.confirm': return { pending: remote }
    case 'packs.proposal': return { ...approval, before: layers, after, warnings: 0 }
    case 'report.open': return { text: secret }
    case 'changes.list': return changes
    case 'changes.checkpoint': return { pending: remote }
    case 'changes.answer':
    case 'changes.capture':
    case 'packs.answer':
    case 'move.offer':
    case 'move.receive':
    case 'copy.receive': return { ok: true }
    default: errors.push('Unexpected exchange ' + op)
  }
}

const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
    '--host-resolver-rules=MAP * ~NOTFOUND'] })
const page = await browser.newPage({ viewport: { width: 1024, height: 680 }, serviceWorkers: 'block' })
page.on('pageerror', e => errors.push(e.stack))
page.on('download', () => errors.push('Unexpected download'))
page.setDefaultTimeout(7500)
const find = css => page.locator(css)
const by = (id, attr = 'runner') => find('[data-' + attr + '="' + id + '"]')
const press = (id, attr) => by(id, attr).click()
const packs = id => press(id, 'packs')
const files = id => press(id, 'room-files')
const set = s => page.evaluate(s => window.update(s), s)
const settle = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
const esc = () => page.keyboard.press('Escape')
const room = () => press('room')
const closed = () => find('.rn-dialog').waitFor({ state: 'detached' })
const absent = async css => assert.equal(await find(css).count(), 0, css)
const visible = css => find(css).waitFor()
const last = op => calls.filter(c => c.op === op).at(-1)?.data
const count = op => calls.filter(c => c.op === op).length
const badge = async number => {
  const el = find('.rn-room-badge')
  assert.equal(await el.count(), number ? 1 : 0)
  if (number) assert.equal(await el.innerText(), String(number))
}
const hold = op => page.evaluate(op => { window.hold = op }, op)
const held = () => page.waitForFunction(() => !!window.release)
const release = async () => {
  await page.evaluate(() => { window.release(); delete window.release })
  await settle()
}
const clean = async () => {
  await settle()
  assert.doesNotMatch(await find('main').textContent(), /PRIVATE|Запасная линза|1743/)
  await absent('[data-runner=captureTemplate],.rn-pack-report,[data-changes-page]')
}
async function fit() {
  const bad = await page.evaluate(() => [...document.querySelectorAll(
    '.rn-menu,.rn-dialog,.rn-dialog-body,.rn-room-hub,.rn-room-tools,.rn-room-proposal,.rn-files-panel,.rn-lobby,.rn-lobby .rn-detail,.rn-dialog .rn-caption'
  )].filter(e => e.clientWidth && e.scrollWidth > e.clientWidth + 2).map(e => [e.className, e.scrollWidth, e.clientWidth, e.textContent.slice(0, 40)]))
  assert.deepEqual(bad, [])
}
async function mount(state, lang = 'ru', web = false) {
  await page.goto(origin)
  await page.evaluate(async ({ state, lang, web }) => {
    const { setLanguage } = await import('/packages/runner/locale.js')
    setLanguage(lang)
    const { mountRunner } = await import('/packages/runner/view.js')
    const root = document.querySelector('main')
    let current = state
    window.runner = mountRunner(root, {
      web: web && {},
      async status() {
        if (!window.delayedStatus) return current
        const answer = window.delayedStatus
        delete window.delayedStatus
        await new Promise(resolve => { window.release = resolve })
        return answer
      },
      dispatch(cmd) {
        if (!window.delayedStatus || cmd.kind !== 'assign' || cmd.actor !== 'ира' || cmd.player !== 'guest')
          throw Error('Unexpected game command')
        return { ok: true, view: window.delayedStatus.view }
      },
      async exchange(op, data, session) {
        const reply = await window.issue({ op, data, session, remote: current.connection === 'client' })
        if (window.hold === op) {
          window.hold = null
          await new Promise(resolve => { window.release = resolve })
        }
        if (window.fail === op) {
          window.fail = null
          throw Error('PRIVATE path')
        }
        return reply
      },
    })
    window.update = s => { current = s; window.runner.update(s) }
    window.update(state)
  }, { state, lang, web })
  await settle()
}

async function localGM() {
  await mount(local())
  await room()
  await absent('[data-runner=packs], [data-runner=changes], [data-room-files]')
  const password = find('.rn-room input[name=password]')
  await password.fill('temporary')
  await set(local({ packs: quiet, changes: edits }))
  assert.equal(await password.inputValue(), 'temporary')
  await fit()
  await esc()
  await settle()
  await closed()

  // A new warning waits for the current tool. A later one supersedes it.
  await press('help')
  await set(local({ packs: { ...info, key: 'never-shown' } }))
  await settle()
  await visible('.rn-help')
  await set(local({ packs: info, changes: edits }))
  await settle()
  await visible('.rn-help')
  await esc()
  await visible('[data-pack-page=notice]')
  await fit()
  await packs('open-report')
  assert.equal(await find('.rn-pack-report').innerText(), secret)
  await packs('back')
  await packs('resolve')
  await by('priority', 'packs').first().fill('20')
  await packs('preview')
  await packs('confirm')
  await closed()
  assert.equal(gm.revision, 0)
  assert.equal(last('packs.preview').settings.a.priority, 20)
  assert.deepEqual(last('packs.confirm'), { id: approval.id })

  await set(local({ packs: info, changes: edits }))
  await settle()
  await closed()
  await room()
  await press('packs')
  await visible('[data-pack-page=list] [data-packs=resolve]')
  const noReport = local({ packs: { ...quiet, hasReport: false, written: false, overlaps: 0 }, changes: edits })
  await set(noReport)
  await absent('[data-packs=open-report]')
  await set(local({ packs: info, changes: edits }))
  await hold('report.open')
  await packs('open-report')
  await held()
  await set(noReport)
  await closed()
  await set(local({ packs: info, changes: edits }))
  await release()
  await closed()
  await room()
  await press('packs')
  await packs('open-report')
  await visible('.rn-pack-report')
  await set(noReport)
  await closed()
  assert.doesNotMatch(await find('main').textContent(), /PRIVATE/)
  await press('sheet')
  await visible('[data-runner=captureTemplate]')
  await set(local({ changes: { ...edits, away: true } }))
  await absent('[data-runner=captureTemplate]')
  await set(local({ changes: edits }))
  await press('captureTemplate')
  assert.equal(await by('template', 'changes').inputValue(), 'ира')
  await press('confirm-capture', 'changes')
  await visible('[data-changes-page=list]')
  assert.deepEqual(last('changes.capture'), { id: 'ира', revision: 0 })
  await set(local({ changes: { ...edits, revision: 1, count: 1 } }))
  await visible('[data-changes-page=stale]')
  await set(local())
  await closed()

  // Native modal with no subsequent status update, then the hidden table.
  await press('clock')
  await set(local({ packs: { ...info, key: 'clock' } }))
  await settle()
  await visible('dialog[open]')
  await absent('.rn-dialog')
  await esc()
  await visible('[data-pack-page=notice]')
  await packs('continue')
  await page.evaluate(() => { document.querySelector('main').hidden = true })
  await set(local({ packs: { ...info, key: 'hidden' } }))
  await settle()
  await absent('.rn-dialog')
  await page.evaluate(() => { document.querySelector('main').hidden = false })
  await visible('[data-pack-page=notice]')
  await packs('continue')
  assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem('np.runner.packNotices.v1'))),
    ['first', 'clock', 'hidden'])
}

async function remoteGM() {
  const gmSeat = online('leader', 'leader', { ...desk, changes: edits, packs: info })
  const guest = online('leader', 'host', { ...desk, packs: publicNotice })
  // Same tab and key, different physical connection and role.
  await mount(gmSeat, 'en', true)
  await closed()
  await room()
  await fit()
  await absent('[data-room-files=give], [data-room-files=move]')
  await by('changes').press('Enter')
  await visible('[data-changes-page=list]')
  await press('checkpoint', 'changes')
  assert.match(await find('.rn-changes').innerText(), /Waiting for the owner/)
  await set(online('leader', 'leader', { ...gmSeat.extras,
    changes: { ...edits, checkpoint: { time: 1735689600000, ok: true } } }))
  assert.match(await by('last-checkpoint', 'changes').innerText(), /Saved/)
  await esc()
  await room()
  await press('packNotice')
  await packs('resolve')
  await by('priority', 'packs').first().fill('42')
  await packs('preview')
  assert.equal(await by('confirm', 'packs').innerText(), 'Send to owner')
  await packs('confirm')
  await closed()
  await set(online('leader', 'leader', { ...gmSeat.extras, packs: { ...info, pending: true } }))
  await room()
  assert.match(await find('.rn-room-hub').innerText(), /reviewing/)
  await set(gmSeat)
  assert.doesNotMatch(await find('.rn-room-hub').innerText(), /reviewing/)

  // A delayed report is private even when the original GM has returned
  // with the same seat, session, revision and identical offer metadata.
  await press('packs')
  await hold('report.open')
  await packs('open-report')
  await held()
  await set(guest)
  await clean()
  await set(gmSeat)
  await room()
  await press('packs')
  await visible('[data-pack-page=list] [data-packs=resolve]')
  await release()
  await absent('.rn-pack-report')
  await packs('open-report')
  await visible('.rn-pack-report')
  await page.evaluate(() => { window.old = document.querySelector('[data-pack-page]') })
  await set(guest)
  await clean()
  assert.equal(await page.evaluate(() => window.old.textContent), '')
  await room()
  await absent('[data-runner=packs],[data-runner=changes]')
  await press('packNotice')
  await absent('[data-packs=open-report], [data-packs=resolve]')
  assert.equal(await by('continue', 'packs').innerText(), 'Continue')
  await packs('continue')
  await set(gmSeat)
  await room()
  await hold('changes.list')
  await press('changes')
  await held()
  await set(lost)
  await release()
  await clean()
  await set(gmSeat)
  await settle()
  await closed()
  await room()
  await press('changes')
  await visible('[data-changes-page=list]')
  await set({ ...gmSeat, connectionId: 'other-wire' })
  await closed()
}

async function ownerPlayer() {
  const pending = { ...host, checkpoint, packs: { ...publicNotice, approval },
    copies: { requests: [{ id: 'r', kind: 'save', from: 'leader', fromName }], offers: [], history: [] } }
  const owner = extras => online('host', 'leader', extras)
  await mount(owner(host))
  await room()
  await badge(0)
  await absent('[data-runner=changes],[data-runner=packs],[data-runner=saveCheckpoint]')
  await set(owner(pending))
  await badge(3)
  assert.match(await by('room').getAttribute('aria-label'), /приоритеты.*сохранение.*копии/)
  assert.ok((await find('.rn-room-hub').innerText()).includes(fromName))
  await absent('.rn-room-hub b,[data-member=gone],[data-member=host]')
  assert.equal(await by('give', 'room-files').count(), 2)
  assert.ok(await find('[data-member=guest][data-room-files=move]').isDisabled())
  await fit()
  await by('saveCheckpoint').focus()
  await set(owner({ ...pending, hosts: ['leader', 'guest'] }))
  assert.ok(await find('[data-member=guest][data-room-files=move]').isEnabled())
  assert.ok(await by('saveCheckpoint').evaluate(b => b === document.activeElement))
  await hold('changes.answer')
  await by('saveCheckpoint').evaluate(b => { b.click(); b.click() })
  await held()
  assert.ok(await page.evaluate(() => !!document.activeElement.closest('.rn-room')))
  assert.equal(count('changes.answer'), 1)
  assert.deepEqual(last('changes.answer'), { id: checkpoint.id, approve: true })
  await esc()
  await room()
  assert.ok(await by('declineCheckpoint').isDisabled())
  const again = { ...pending, checkpoint: { ...checkpoint, id: 'save-2' } }
  await set(owner(again))
  await release()
  assert.ok(await by('declineCheckpoint').isEnabled())
  await page.evaluate(() => { window.fail = 'changes.answer' })
  await press('declineCheckpoint')
  await visible('.rn-room-hub .rn-negative')
  await clean()
  await press('declineCheckpoint')
  assert.deepEqual(last('changes.answer'), { id: 'save-2', approve: false })
  await set(owner({ ...pending, checkpoint: undefined }))
  await absent('[data-runner=saveCheckpoint]')
  await badge(2)

  await press('packApproval')
  await visible('[data-packs=approve]')
  await clean()
  await packs('decline')
  await closed()
  assert.deepEqual(last('packs.answer'), { id: approval.id, approve: false })
  await room()
  await press('packApproval')
  await visible('[data-packs=approve]')
  await set({ ...owner(pending), view: { ...player, revision: revision + 1 } })
  await closed()
  await room()
  await absent('[data-runner=packApproval]')
  assert.match(await find('.rn-room-hub').innerText(), /ревизии 0.*ревизия 1/)
  await esc()
  await set({ ...owner(pending), view: { ...player, sessionId: 'new-session' }, extras: host })
  await badge(0)
  await set(owner(pending))
  await room()
  await press('packApproval')
  await packs('approve')
  assert.deepEqual(last('packs.answer'), { id: approval.id, approve: true })
  await closed()
  await room()
  await hold('changes.answer')
  await press('declineCheckpoint')
  await held()
  await set(online('host', 'host', { ...host, changes: edits, packs: quiet }))
  await room()
  await release()
  await badge(0)
  await absent('[data-runner=declineCheckpoint]')
  const pass = by('leader', 'delegate')
  assert.equal(await pass.innerText(), 'Передать роль ведущего')
  assert.match(await pass.getAttribute('aria-description'), /Файлы останутся/)
  assert.match(await find('.rn-lobby').innerText(), /Организатор · вы · ведущий · владелец комнаты/)
  await fit()
  await find('[data-member=leader][data-room-files=give]').click()
  await visible('[data-room-files=choose][data-kind=project]')
  await files('back')
  await find('[data-member=leader][data-room-files=move]').click()
  await files('offer')
  assert.deepEqual(last('move.offer'), { to: 'leader' })
  await esc()
  await mount(owner({ ...host, checkpoint }), 'en', true)
  await badge(1)
  assert.match(await by('room').getAttribute('aria-label'), /Checkpoint request/)
  await room()
  await fit()
  assert.match(await find('.rn-room-proposal').innerText(), /requests a checkpoint/)
  assert.equal(await by('saveCheckpoint').innerText(), 'Save')
  await by('declineCheckpoint').press('Enter')
  await visible('.rn-room-proposal .rn-good')
  assert.deepEqual(last('changes.answer'), { id: checkpoint.id, approve: false })
  await set(owner(host))
  await absent('.rn-room-proposal')
  await badge(0)
  await set(online('host', 'host', { ...host, packs: quiet }))
  await room()
  await press('packs')
  assert.equal(await by('open-report', 'packs').innerText(), 'Open report')
  await packs('open-report')
  await visible('.rn-pack-report')
  await set(online('host', 'host', { ...host, packs: { ...quiet, overlaps: 0, hasReport: false, written: false } }))
  await closed()
  assert.doesNotMatch(await find('main').textContent(), /PRIVATE/)
}

async function recipient() {
  const guest = extras => online('guest', 'leader', extras)
  const incoming = { move, copies: { requests: [], offers: [offer] } }
  await mount(guest(desk), 'en')
  await room()
  await set(guest({ ...incoming, checkpoint, packs: { ...publicNotice, approval } }))
  await badge(2)
  await absent('[data-runner=saveCheckpoint],[data-runner=packApproval],[data-runner=changes]')
  await files('open')
  await visible('[data-room-files=accept]')
  await fit()
  await set(guest({ ...incoming, copies: { offers: [] } }))
  await absent('[data-room-files=receive]')
  await badge(1)
  await files('accept')
  await visible('[data-room-files=consent]')
  const password = find('.rn-copies input[type=password]')
  await password.fill('never-send')
  await page.evaluate(() => { window.password = document.querySelector('.rn-copies input[type=password]') })
  await set(lost)
  assert.equal(await page.evaluate(() => window.password.value), '')
  assert.equal(count('move.receive'), 0)
  await clean()
  await set(guest(incoming))
  await room()
  await files('open')
  await files('accept')
  await password.fill('temporary')
  await by('consent', 'room-files').check()
  await files('host')
  await closed()
  assert.equal(last('move.receive').id, move.id)
  assert.equal(last('move.receive').host.host, '127.0.0.1')
  await room()
  await files('open')
  await files('receive')
  assert.deepEqual(last('copy.receive'), { id: offer.id })
  await set(guest({ ...desk, packs: { ...publicNotice, key: 'other' } }))
  await settle()
  await visible('.rn-copies')
  await esc()
  await visible('[data-pack-page=notice]')
  await absent('[data-packs=open-report], [data-packs=resolve]')
  await clean()
  await packs('continue')
  await set(guest(desk))
  await room()
  await set(guest())
  await absent('[data-room-files]')
  await badge(0)
  await set(guest({ packs: { ...publicNotice, key: 'destroyed' } }))
  await settle()
  await page.evaluate(() => window.runner.destroy())
  await settle()
  await absent('.np-runner')
}

// The status requested after a command can cross a push to the open room
// (same turn, previous turn or a different GM). Only one is still current.
async function crossedStatuses() {
  const before = online('host', 'host', { ...host, changes: edits })
  const next = table.dispatch('gm', { sessionId, revision, requestId: 'assign', kind: 'assign', actor: 'ира', player: 'guest' })
  assert.ok(next.ok, next.message)
  const after = { ...before, view: next.view }
  const copies = { ...desk.copies, requests: [{ id: 'later', from: 'guest', kind: 'save' }] }
  for (const timing of ['previous', 'same', 'delegated']) {
    await mount(before)
    await room()
    await find('[data-assign=ира] select').selectOption('guest')
    await page.evaluate(s => { window.delayedStatus = s }, after)
    await find('[data-assign=ира] button[type=submit]').click()
    await held()
    if (timing === 'delegated') {
      await set(online('host', 'leader', { ...host, checkpoint }))
      await release()
      await closed()
      await room()
      await visible('[data-runner=saveCheckpoint]')
      await absent('[data-runner=changes], [data-assign]')
      await clean()
    } else {
      await set({ ...after, view: timing === 'same' ? next.view : gm, extras: { ...before.extras, copies } })
      await badge(1)
      await release()
      await badge(timing === 'same' ? 1 : 0)
      assert.match(await find('[data-assign=ира]').innerText(), /управляет Игрок/)
    }
  }
}

// Run the established offline Web panel suite with its own standard fixture.
// Only its window adapter changes from Electron to the isolated Edge context.
async function legacyPanel() {
  const { checkWebPanel } = await import('./web-panel.js')
  const { example } = await import('../../../desktop/examples.js')
  const { buildProject } = await import('../../project/index.js')
  const view = createSession(buildProject(await example('lighthouse'))).view('gm')
  const s = { ...local(), view }
  delete s.extras
  await mount(s)
  await page.evaluate(s => {
    document.querySelector('main').id = 'runner'
    window.np = { status: async () => s }
  }, s)
  let resize
  await checkWebPanel({
    win: { setContentSize(width, height) { resize = page.setViewportSize({ width, height }) } },
    run: code => page.evaluate(code),
    wait: async code => { await resize; await page.waitForFunction('() => !!(' + code + ')') },
    click: selector => find(selector).first().click(),
    async shot() {
      await settle()
      assert.ok(await page.evaluate(() => [...document.querySelectorAll('.rn-menu,.rn-game,.rn-party')]
        .every(e => e.scrollWidth <= e.clientWidth + 1)))
    },
  })
  console.log('Legacy Web panel OK · no extras or exchange')
}

try {
  await page.route('**/*', serve)
  await page.exposeFunction('issue', exchange)
  await localGM()
  await remoteGM()
  await ownerPlayer()
  await recipient()
  await crossedStatuses()
  if (process.argv.includes('--legacy')) await legacyPanel()
  assert.deepEqual(errors, [])
  console.log('Room hub OK · RU/EN · local and active table, changes, transfers, approvals, privacy ·', calls.length, 'mock exchanges')
} catch (error) {
  console.error(errors, await find('main').innerText().then(text => text.slice(-800)))
  throw error
} finally {
  await browser.close()
}
