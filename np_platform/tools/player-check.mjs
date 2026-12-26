// Guest-only acceptance run, in a fresh browser with an isolated ephemeral server.
import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const { serveRunner } = await import(process.env.NP_WEB_DIR
  ? pathToFileURL(resolve(process.env.NP_WEB_DIR, 'web/server.js')).href : '../web/server.js')
const output = process.env.NP_SCREENSHOTS
const errors = [], events = [], checks = []
const sizes = [[1366, 768], [1024, 600], [860, 600], [390, 844]]
const service = await serveRunner()
let browser, page
const first = selector => page.locator(selector).first()
const shown = selector => first(selector).waitFor({ state: 'visible' })
const click = selector => first(selector).click()
const action = name => click('[data-action="' + name + '"]')
const tool = name => click('[data-runner="' + name + '"]')
const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
const reply = method => page.waitForResponse(r => r.url() === service.url + 'api/' + method)
const waitMode = mode => shown('[data-mode="' + mode + '"]')
async function shot(name) {
  if (!output) return
  await page.screenshot({path:join(output, 'player-' + name + '.png')})
}
async function press(command, expected) {
  const response = reply('dispatch')
  await tool(command)
  const packet = await (await response).json()
  assert.equal(packet.result?.ok, true, packet.result?.message ?? packet.error)
  assert.equal(packet.status.view.role, 'player')
  assert.doesNotMatch(JSON.stringify(packet), /Тайный брод|секрет|receipts|seed|Тайный ключ/)
  if (expected) assert.equal(packet.status.view.mode.id, expected)
  await frame()
  events.push({revision: packet.status.view.revision, mode: packet.status.view.mode.id})
  return packet.status.view
}
async function changeMode(mode) {
  await tool('mode')
  await click('[data-mode-id="' + mode + '"]')
  const view = await press('confirmMode',mode)
  await waitMode(mode)
  return view
}
async function drag(from, to) {
  const at = async pos => {
    const box = await first('[data-cell="' + pos + '"]').boundingBox()
    return [box.x + box.width / 2, box.y + box.height / 2]
  }
  await page.mouse.move(...await at(from))
  await page.mouse.down()
  await page.mouse.move(...await at(to), { steps: 11 })
  await page.mouse.up()
  await shown('[data-runner=confirm]:enabled')
}

async function withoutCamp() {
  await page.setViewportSize({width:1024,height:600})
  await frame()
  await click('[data-cell="7,2"]')
  await shown('[data-runner=confirm]:enabled')
  const entering=await press('confirm','Fight')
  assert.deepEqual(entering.entities.ira.position,{x:4,y:2})
  for(const shield of [4,2]){
    await action('Бросок')
    await click('[data-target=goblin]')
    await shown('[data-runner=confirm]:enabled')
    const result=await press('confirm','Fight')
    assert.equal(result.entities.goblin.fields.щит,shield)
    assert.ok(!result.modes.some(m=>m.id==='Travel'))
  }
  await shot('pass')
  const switched=await press('endTurn','Fight')
  assert.equal(switched.turns.current,'lev')
  await shown('[data-actor-id="lev"]')
  await click('[data-cell="3,3"]')
  await shown('[data-runner=confirm]:enabled')
  const moved=await press('confirm','Fight')
  assert.deepEqual(moved.entities.lev.position,{x:3,y:3})
  assert.equal(moved.entities.lev.fields.силы,2)
  await action('Бросок')
  await click('[data-target=goblin]')
  await shown('[data-runner=confirm]:enabled')
  const shield=await press('confirm','Fight')
  assert.equal(shield.entities.lev.fields.силы,0)
  assert.equal(shield.entities.goblin.fields.щит,0)
  await changeMode('Travel')
  // Assert the selected hero after rendering the free mode, before picking a cell.
  assert.equal(await first('.rn-sheet').getAttribute('data-actor-id'),'lev')
  await click('[data-cell="8,2"]')
  await shown('[data-runner=confirm]:enabled')
  const walked=await press('confirm','Travel')
  assert.deepEqual(walked.entities.lev.position,{x:8,y:2})
  await action('Зажечь')
  await click('[data-target=panel]')
  await shown('[data-runner=confirm]:enabled')
  const lit=await press('confirm')
  assert.ok(lit.entities.panel.fields.горит)
  await shot('lev-win')
  assert.deepEqual(errors,[])
  assert.equal(events.length,9)
  assert.equal(new Set(events.map(e => e.revision)).size,9)
  console.log('Without Camp, Lev took over from Ira and stayed selected through the last Travel route and victory.')
}

async function withCamp(me) {
  for(const [width,height] of sizes) {
    await page.setViewportSize({width,height})
    await frame()
    await shot('travel-' + width)
  }
  await page.setViewportSize({width:1366,height:768})
  await frame()
  await changeMode('Camp')
  await action('Зарядить')
  await shown('[data-runner=confirm]:enabled')
  await shot('camp')
  assert.equal((await press('confirm')).entities.ira.fields.урон,4)
  await changeMode('Travel')
  const stable = await first('[data-cell="1,2"]').elementHandle()
  await drag('1,2','4,2')
  await page.keyboard.press('Escape')
  await first('[data-runner=confirm]').waitFor({state:'hidden'})
  await waitMode('Travel')
  const before = checks.length
  await drag('1,2','4,2')
  await shot('path')
  const travelChecks = checks.slice(before)
  console.log('Checks for drag:',travelChecks)
  const entering = await press('confirm','Fight')
  assert.deepEqual(entering.entities.ira.position,{x:4,y:2})
  assert.equal(entering.turns.current,'ira')
  assert.equal(entering.entities.ira.fields.силы,4)
  await waitMode('Fight')
  assert.equal(await stable.evaluate(e => e.isConnected),true,'The shared map must survive transitions')
  await shot('fight')
  for(const shield of [2,0]) {
    await action('Бросок')
    await click('[data-target=goblin]')
    const next = await press('confirm','Fight')
    assert.equal(next.entities.goblin.fields.щит,shield)
    assert.equal(next.entities.ira.fields.силы,shield)
    if (shield) {
      assert.ok(!next.modes.some(m => m.id === 'Travel'))
      const restoring = reply('start')
      await page.reload()
      const refreshed = await (await restoring).json()
      assert.equal(refreshed.status.me,me)
      assert.equal(refreshed.status.view.revision,next.revision)
      await waitMode('Fight')
    }
  }
  await changeMode('Travel')
  await click('[data-cell="8,2"]')
  await shown('[data-runner=confirm]:enabled')
  const walk = await press('confirm','Travel')
  assert.deepEqual(walk.entities.ira.position,{x:8,y:2})
  await action('Зажечь')
  await click('[data-target=panel]')
  const win = await press('confirm')
  assert.equal(win.entities.panel.fields.горит,true)
  assert.match(win.entities.ira.fields.цель,/победили/)
  await shot('win')
  await click('[data-tab=library]')
  await click('[data-operation=resume]')
  await waitMode('Travel')
  assert.equal(await first('.rn-sheet').getAttribute('data-actor-id'),'ira')
  assert.deepEqual(errors,[])
  assert.equal(events.length,9)
  assert.equal(new Set(events.map(e => e.revision)).size,9)
  assert.ok(travelChecks.includes('route') && travelChecks.length < 6)
  console.log('Player completed Travel → Camp → Travel → Fight → Travel. Stable board and 9 accepted commands.')
  if (output) await writeFile(join(output,'player-run.json'),JSON.stringify({events,checks,travelChecks,errors},null,2))
}

try {
  if (output) await mkdir(output, { recursive:true })
  browser = await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true})
  const ctx = await browser.newContext({locale:'ru-RU',viewport:{width:1366,height:768}})
  page = await ctx.newPage()
  page.setDefaultTimeout(7500)
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()) })
  page.on('request', r => {
    if (r.url().endsWith('/api/check')) checks.push(r.postDataJSON().kind)
  })
  await page.goto(service.url)
  await shown('body[data-ready=true]')
  await click('[data-story=crossing]')
  await page.evaluate(() => Promise.all(Array.from(document.images, img=>img.decode())))
  if (!process.argv.includes('--without-camp')) await shot('library')
  const initial = reply('practice')
  await click('[data-operation=practice]')
  const packet = await (await initial).json()
  assert.equal(packet.status?.practice, true, packet.error)
  const {me,view} = packet.status
  assert.equal(view.role,'player')
  assert.ok(view.entities.ira.controlled && view.entities.lev.controlled)
  assert.doesNotMatch(JSON.stringify(packet), /Тайный брод|секрет|receipts|seed/)
  await waitMode('Travel')
  assert.equal(await page.locator('[data-runner=save],[data-runner=tools]').count(),0)
  if (process.argv.includes('--without-camp')) await withoutCamp()
  else await withCamp(me)
} catch(e) {
  if (page) {
    await shot('error')
    console.error((await page.locator('body').innerText()).slice(-900),errors)
  }
  throw e
} finally { await browser?.close(); await service.close() }
