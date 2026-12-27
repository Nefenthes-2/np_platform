import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildProject, decodeProject, decodeSave, encodeProject } from '../packages/project/index.js'
import { signalEdition } from '../desktop/signal-demo.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const { serveRunner } = await import(process.env.NP_WEB_DIR
  ? pathToFileURL(resolve(process.env.NP_WEB_DIR, 'web/server.js')).href : '../web/server.js')
const output = process.env.NP_SCREENSHOTS
const service = await serveRunner()
let browser, page
const errors = []
const reply = method => page.waitForResponse(r => r.url() === service.url + 'api/' + method)
const tool = name => page.locator('[data-runner="' + name + '"]').first().click()
const control = key => page.locator('[data-edition="' + key + '"]')
const dialog = () => page.locator('.rn-editions')
const open = async () => {
  await tool('tools')
  await tool('editions')
  await control('file').waitFor({ state: 'visible' })
}
async function backup(key, ext) {
  const saved = page.waitForEvent('download')
  await control(key).click()
  const file = await saved
  assert.ok(file.suggestedFilename().endsWith(ext))
  const buildId = file.suggestedFilename().split(' ')[0]
  assert.match(buildId, /^[0-9a-f]{10}$/)
  assert.ok((await dialog().textContent()).includes(buildId))
  await dialog().locator('[role=status]:visible').waitFor()
  return readFile(await file.path())
}
async function choose(source, expected = 200) {
  const result = reply('editionProject')
  const prompt = page.waitForEvent('filechooser')
  await control('file').click()
  await (await prompt).setFiles(typeof source === 'string' ? source : {
    name: 'Обновление.npprj', mimeType: 'application/octet-stream', buffer: encodeProject(source),
  })
  const response = await result
  assert.equal(response.status(), expected)
  await response.finished()
  if (expected === 200) await control('apply').waitFor()
}
async function apply() {
  const result = reply('applyEdition')
  await control('apply').click()
  const packet = await (await result).json()
  assert.ok(packet.status?.view, packet.error)
  await dialog().waitFor({ state: 'detached' })
  return packet.status.view
}
async function shot(name) {
  const size = await dialog().evaluate(node => {
    const body = node.querySelector('.rn-dialog-body')
    return { excess: body.scrollWidth - body.clientWidth, width: node.offsetWidth }
  })
  assert.ok(size.excess <= 2 && size.width <= page.viewportSize().width, JSON.stringify(size))
  if (output) await page.screenshot({ path: join(output, 'rules-' + name + '.png') })
}
async function loadBadge(id) {
  const file = process.env.NP_WEB_DIR ? resolve(process.env.NP_WEB_DIR, id + '.npprj') : {
    name: id + '.npprj', mimeType: 'application/octet-stream',
    buffer: encodeProject(decodeProject(await readFile(new URL('../examples/' + id + '.json', import.meta.url)))),
  }
  if (id === 'guard' && process.env.NP_CAMPAIGNS && typeof file === 'string') {
    for (const name of ['guard.npprj', 'guard-shift.npprj', 'expedition-signal.npprj']) {
      const win = await readFile(join(process.env.NP_CAMPAIGNS, name))
      const web = await readFile(join(process.env.NP_WEB_DIR, name))
      assert.ok(win.equals(web), name + ' differs across the two packages')
    }
  }
  await page.locator('[data-tab=library]').click()
  const pick = page.waitForEvent('filechooser')
  await page.locator('[data-operation=local]').click()
  await (await pick).setFiles(file)
  const loaded = reply('npprj')
  await page.locator('#replace [value="agree"]').click()
  assert.equal((await loaded).status(), 200)
  await page.locator('[data-actor="ira"]').waitFor()
}
async function guardBadge() {
  await loadBadge('guard')
  await page.locator('[data-runner="sheet"]').first().click()
  await page.locator('.rn-dialog.rn-sheet .rn-detail').filter({ hasText: /Защита\s*4/ }).waitFor()
  await page.keyboard.press('Escape')
  const select = async id => {
    await tool('objects')
    await page.locator('[data-object="' + id + '"]').click()
  }
  const assign = async id => {
    await select('badge')
    await tool('sheet')
    const form = page.locator('.rn-dialog.rn-sheet form').filter({ hasText: 'Владелец' })
    await form.locator('select').selectOption(id)
    const grant = reply('dispatch')
    await form.locator('button').click()
    const result = await (await grant).json()
    assert.ok(result.result.ok, result.result.message)
    return result.status.view.entities
  }
  assert.equal((await assign('ira')).ira.fields.защита, 7)
  await select('ira')
  await page.locator('[data-action="Страж.Стойка"]').first().click()
  const used = reply('dispatch')
  await tool('confirm')
  assert.equal((await (await used).json()).status.view.entities.ira.fields.защита, 9)
  await tool('tools')
  await tool('parameters')
  const bonus = page.locator('[data-parameter="0"]')
  await bonus.locator('input').fill('5')
  const changed = reply('dispatch')
  await bonus.locator('button').click()
  assert.equal((await (await changed).json()).status.view.entities.ira.fields.защита, 11)
  await page.keyboard.press('Escape')
  const moved = await assign('lev')
  assert.equal(moved.ira.fields.защита, 4)
  assert.equal(moved.lev.fields.защита, 9)
  assert.equal(moved.badge.fields.заряды, 1)
  assert.equal(moved.ira.actions.some(a => a.name === 'Страж.Стойка'), false)
  assert.ok(moved.lev.actions.some(a => a.name === 'Страж.Стойка'))
  await select('lev')
  const end = reply('dispatch')
  await tool('endTurn')
  assert.equal((await (await end).json()).status.view.turns.current, 'lev')
  await page.locator('[data-action="Страж.Стойка"]').first().waitFor()
  if (output) await page.screenshot({path:join(output, 'rules-badge.png')})
}
async function shift() {
  const execute = async (action, target) => {
    await page.locator('[data-action="' + action + '"]').first().click()
    if (target) await page.locator('[data-target="' + target + '"]').first().click()
    const sent = reply('dispatch')
    await tool('confirm')
    const packet = await (await sent).json()
    assert.ok(packet.result?.ok, packet.result?.message)
    return packet.status.view.entities
  }
  for (const stance of [true, false]) {
    await loadBadge('guard-shift')
    if (stance) assert.equal((await execute('Страж.Стойка')).ira.fields.защита, 10)
    const { ira, lev, badge } = await execute('Передать', 'lev')
    assert.equal(ira.fields.защита, 4)
    assert.equal(ira.fields.силы, 3)
    assert.equal(lev.fields.защита, stance ? 10 : 7)
    assert.equal(badge.fields.заряды, stance ? 1 : 2)
    assert.equal(badge.fields.владелец, 'lev')
    if (stance) {
      await tool('journal')
      await page.locator('.rn-journal .rn-expand').click()
      const short = page.locator('.rn-log .rn-log-row').filter({ hasText: 'Передать' }).last()
      await short.locator('.rn-change').filter({ hasText: /Лев · Защита\s+4 → 10/ }).waitFor()
      assert.match(await short.innerText(), /Ира · Защита\s+10 → 4/)
      await page.locator('.rn-log .rn-expand').click()
      const record = page.locator('.rn-journal .rn-log-row').filter({ hasText: 'Передать' }).first()
      assert.match(await record.innerText(), /Лев · Защита\s+4 → 7[\s\S]*Лев · Защита\s+7 → 10/)
      await page.keyboard.press('Escape')
    }
    const end = reply('dispatch')
    await tool('endTurn')
    assert.equal((await (await end).json()).status.view.turns.current, 'lev')
    await page.locator('[data-action="Передать"]').first().waitFor()
    if (output) await page.screenshot({ path: join(output, stance ? 'shift-after.png' : 'shift-immediate.png') })
  }
}
try {
  if (output) await mkdir(output, { recursive: true })
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true })
  page = await browser.newPage({ viewport: { width: 1280, height: 720 }, locale: 'ru-RU', acceptDownloads: true })
  page.setDefaultTimeout(12000)
  page.on('pageerror', err => errors.push(err.message))
  await page.goto(service.url)
  await page.locator('body[data-ready=true]').waitFor()
  await page.locator('[data-story=workshop]').click()
  await page.locator('[data-operation=play]').click()
  await page.locator('[data-action="Работа.Показать"]').first().click()
  const spend = reply('dispatch')
  await tool('confirm')
  const old = (await (await spend).json()).status.view
  assert.equal(old.entities.а.fields.энергия, 2)
  await open()
  const source = decodeProject(await backup('project', '.npprj'), 'old.npprj')
  const oldBytes = await backup('save', '.npsave')
  decodeSave(oldBytes, buildProject(source))
  await choose({ ...source, id: 'foreign' }, 400)
  await dialog().getByText(/Другой проект/).waitFor()
  assert.equal(await control('apply').count(), 0)
  source.version = '1.1.0'
  source.rules.types.Мастер.fields.слава = 1
  source.rules.types.Мастер.actions = { Награда: { do: ['self.слава += 1'] } }
  source.rules.functions.рейтинг.calc = 'мастер.опыт * 3 + мастер.слава'
  await choose(source)
  await dialog().getByText('Что изменится в партии · 3', {exact:true}).waitFor()
  await shot('compare')
  await dialog().locator('summary').first().click()
  await dialog().getByText(/Пропуск · уровень/).waitFor()
  await page.setViewportSize({ width: 390, height: 744 })
  await shot('narrow')
  await control('cancel').click()
  assert.equal(await control('previous').count(), 0)
  await page.setViewportSize({ width: 1280, height: 720 })
  await choose(source)
  const updated = await apply()
  assert.notEqual(updated.sessionId, old.sessionId)
  assert.equal(updated.entities.а.fields.энергия, 2)
  assert.equal(updated.entities.карта.fields.уровень, 16)
  await page.locator('[data-action="Награда"]').first().click()
  const reward = reply('dispatch')
  await tool('confirm')
  const next = (await (await reward).json()).status.view
  assert.equal(next.entities.а.fields.слава, 2)
  assert.equal(next.entities.карта.fields.уровень, 17)
  await open()
  await control('previous').waitFor()
  await shot('backup')
  const project = decodeProject(await backup('project', '.npprj'), 'new.npprj')
  const latest = decodeSave(await backup('save', '.npsave'), buildProject(project))
  assert.equal(latest.world.entities.а.fields.слава, 2)
  await control('previous').click()
  const back = await apply()
  assert.equal(back.revision, old.revision)
  assert.deepEqual(back.entities, old.entities)
  await open()
  assert.deepEqual(oldBytes, await backup('save', '.npsave'))
  await control('previous').click()
  const forward = await apply()
  assert.deepEqual(forward.entities, next.entities)
  await page.locator('[data-tab=library]').click()
  await page.locator('[data-story=expedition]').click()
  await page.locator('[data-operation=play]').click()
  await page.locator('#replace [value="agree"]').click()
  await page.locator('[data-runner=clock]').waitFor()
  await open()
  const offer = reply('compareSample')
  await control('sample').click()
  const preview = (await (await offer).json()).result
  await control('apply').waitFor()
  await control('cancel').click()
  await control('sample').waitFor()
  const file = process.env.NP_WEB_DIR ? resolve(process.env.NP_WEB_DIR, 'expedition-signal.npprj') :
    signalEdition(decodeProject(await backup('project', '.npprj'), 'expedition.npprj'))
  // Edge can evict an uploaded file request before Playwright reads the body.
  // Compare the actual version and entity count displayed to the GM.
  await choose(file)
  await dialog().getByText(new RegExp(preview.to.id + '$')).waitFor()
  await dialog().locator('.rn-detail').filter({ hasText: /Новых объектов\s*1$/ }).waitFor()
  await shot('signal')
  const road = await apply()
  assert.equal(road.entities.ira.fields.ракеты, 2)
  await page.locator('[data-panel="gear"]').click()
  const fire = reply('dispatch')
  await page.locator('[data-sheet-action="Сигнал"]').click()
  const packet = await (await fire).json()
  assert.equal(packet.result.ok, true, packet.result.message)
  assert.equal(packet.status.view.entities.ira.fields.зрение, 11)
  assert.equal(packet.status.view.entities.flare.fields.заряды, 1)
  if (output) await page.screenshot({path:join(output, 'rules-signal-used.png')})
  await page.locator('.np-sheet-heading button').click()
  await tool('tools')
  await tool('parameters')
  const duration = page.locator('[data-parameter="0"]')
  const input = duration.locator('input')
  assert.equal(await input.inputValue(), '6')
  await input.fill('13')
  await input.press('Enter')
  await duration.locator('[aria-invalid=true]').waitFor()
  await input.fill('3')
  const setting = reply('dispatch')
  await input.press('Enter')
  const latestView = (await (await setting).json()).status.view
  assert.equal(latestView.sessionId, road.sessionId)
  assert.equal(latestView.entities.ira.fields.сигнал, 6)
  assert.equal(latestView.entities.ira.fields.следующаяРакета, 3)
  await duration.getByText(/Сейчас.*3/).waitFor()
  if (output) await page.screenshot({ path: join(output, 'rules-parameters.png') })
  await page.keyboard.press('Escape')
  await tool('sheet')
  await page.locator('[data-clear-status="Подсветка"]').click()
  const clear = reply('dispatch')
  await tool('confirmClear')
  const cleared = (await (await clear).json()).status.view
  assert.equal(cleared.entities.ira.fields.зрение, 8)
  assert.equal(cleared.entities.ira.fields.сигнал, 0)
  await page.locator('[data-panel="gear"]').click()
  const secondFire = reply('dispatch')
  await page.locator('[data-sheet-action="Сигнал"]').click()
  const finalView = (await (await secondFire).json()).status.view
  assert.equal(finalView.entities.ira.fields.сигнал, 3)
  assert.equal(finalView.entities.flare.fields.заряды, 0)
  await page.locator('.np-sheet-heading button').click()
  await guardBadge()
  await shift()
  assert.deepEqual(errors, [])
  console.log('Rules preview, rejected update, backup pair, return, two flares, GM parameters, clear, class transfer and both guard handovers OK')
} catch (error) {
  if (output && page) await page.screenshot({ path: join(output, 'failure.png') }).catch(() => {})
  if (page) console.error((await page.locator('body').innerText()).slice(-900))
  throw error
} finally {
  await browser?.close()
  await service.close()
}
