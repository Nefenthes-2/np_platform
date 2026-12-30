// Real user gestures on a private browser profile and an ephemeral loopback table.
import { strict as assert } from 'node:assert'
import { silentWave } from '../desktop/smoke-audio.js'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const { serveRunner } = await import(process.env.NP_WEB_DIR
  ? pathToFileURL(resolve(process.env.NP_WEB_DIR, 'web/server.js')).href : '../web/server.js')
const output = process.env.NP_SCREENSHOTS
const service = await serveRunner()
let browser, page
const errors = [], replies = [], images = []
function watchResponses(tab) {
  // Moving past a fog boundary may revoke a portrait while its request is
  // in flight. Accept 410 only for an older image set on the same page.
  const art = { latest: -1, retired: -1 }
  images.push(art)
  tab.on('request', request => {
    const n = Number(request.headers()['x-np-art'])
    if (Number.isSafeInteger(n)) art.latest = Math.max(art.latest, n)
  })
  tab.on('response', r => {
    if (r.status() < 400) return
    if (r.status() === 410 && r.url() === service.url + 'api/image' &&
        r.headers()['content-type']?.startsWith('application/json')) {
      const n = r.request().postDataJSON().art
      if (Number.isSafeInteger(n) && n >= 0) {
        art.retired = Math.max(art.retired, n)
        return
      }
    }
    errors.push(r.status() + ' ' + r.url())
  })
}
const wait = selector => page.locator(selector).first().waitFor({ state: 'visible' })
const click = selector => page.locator(selector).first().click()
const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
const response = method => page.waitForResponse(r => r.url() === service.url + 'api/' + method)
const tool = name => click('[data-runner="' + name + '"]')
const shot = async name => {
  if (output) {
    await frame()
    await page.evaluate(() => Promise.allSettled([...document.querySelectorAll('.rn-moving .rn-portrait')]
      .flatMap(node => node.getAnimations().map(anim => anim.finished))))
    await page.screenshot({path:join(output, 'expedition-' + name + '.png')})
  }
}
async function run(selector) {
  const result = response('dispatch')
  await click(selector)
  const data = await (await result).json()
  assert.equal(data.result?.ok, true, data.result?.message ?? data.error)
  assert.equal(data.status.view.role, 'player')
  await frame()
  const view = data.status.view
  replies.push(view.revision)
  return view
}
async function open(id) {
  await click('[data-panel="' + id + '"]')
  await wait('dialog[open][data-current-panel="' + id + '"]')
}
const close = async () => {
  await page.keyboard.press('Escape')
  await page.locator('dialog[data-character-panel]').waitFor({state:'detached'})
}
const panel = (name, id) => run((id ? '[data-item="' + id + '"] ' : '') + '[data-sheet-action="' + name + '"]')
async function act(name, pos) {
  await click('[data-action="' + name + '"]')
  const target = Array.isArray(pos) ? '[data-cell="' + pos.join(',') + '"]' : '[data-target="' + pos + '"]'
  await click(target)
  await wait('[data-runner=confirm]:enabled')
  return run('[data-runner=confirm]')
}
async function panEast() {
  const box = await page.locator('.rn-sea').boundingBox()
  const x = box.x + box.width * 0.76, y = box.y + box.height * 0.35
  await page.mouse.move(x, y)
  await page.mouse.down({button:'middle'})
  await page.mouse.move(x - box.width * 0.58, y, { steps: 9 })
  await page.mouse.up({button:'middle'})
  await frame()
}
async function twoBoards() {
  await page.close()
  page = await browser.newPage({viewport:{width:1280,height:760},locale:'ru-RU'})
  page.setDefaultTimeout(7500)
  page.on('pageerror',err=>errors.push(err.message))
  await page.goto(service.url)
  await wait('body[data-ready=true]')
  await click('[data-story=parcel]')
  await click('[data-operation=practice]')
  await open('passport')
  await panel('Механик')
  await panel('Техника')
  await panel('Техника')
  await shot('class')
  await panel('Начать')
  await close()
  await act('Идти',[6,4])
  await act('Идти',[9,4])
  const warehouse = await act('Перейти','gate')
  assert.equal(warehouse.map.board.id,'depot')
  assert.equal(warehouse.entities.postman,undefined)
  await wait('[data-cell="2,4"]')
  await act('Идти',[4,5])
  await act('Идти',[7,5])
  await shot('depot')
  const box = await act('Взять','safe')
  assert.ok(box.entities.ira.fields.везу)
  await act('Идти',[4,5])
  await act('Идти',[2,4])
  const back = await act('Перейти','door')
  assert.equal(back.map.board.id,'yard')
  assert.equal(back.entities.safe,undefined)
  await act('Идти',[6,4])
  await act('Идти',[3,4])
  const end = await act('Сдать','postman')
  assert.equal(end.entities.ira.fields.марки,12)
  await shot('delivered')
}

// Use binary transfers of PCM silence. Only the GM chooses tracks.
function silentClip() {
  return { name:'private-audio-test.wav', mimeType:'audio/wav', buffer:silentWave() }
}
async function sound() {
  const blocks = []
  page.on('request',req=>{
    if (req.url().endsWith('/api/exchange') && req.headers()['x-np-upload'])
      blocks.push(req.postDataBuffer())
  })
  await click('#np-music')
  await wait('.np-sound-dialog blockquote')
  await page.locator('[data-sound=track][data-mode=Travel]').setInputFiles(silentClip())
  await wait('[data-sound-save]:enabled')
  await page.locator('[data-sound=voice]').first().setInputFiles(silentClip())
  await wait('[data-sound-listen]:enabled')
  await click('[data-sound-listen]')
  await page.waitForFunction(()=>window.playing.includes(true) && window.playing.includes(false))
  assert.equal(await page.locator('.np-audio-warning').textContent(),'')
  const exported = page.waitForEvent('download')
  await click('[data-sound-save]')
  const download = await exported
  assert.ok(download.suggestedFilename().endsWith('.npaudio'))
  const bundlePath = await download.path()
  const pack = page.locator('[data-sound=set]')
  // A mistaken selection must not remove the two current recordings.
  await pack.setInputFiles(silentClip())
  await wait('.np-audio-warning:not(:empty)')
  assert.equal(await page.locator('[data-sound-remove]').count(),2)
  await pack.setInputFiles(bundlePath)
  await click('[data-sound-apply]')
  await wait('[data-sound-save]:enabled')
  assert.equal(await page.locator('[data-sound-remove]').count(),2)
  assert.equal(await page.locator('.np-audio-warning').textContent(),'')
  await shot('sound')
  await page.keyboard.press('Escape')
  await click('#np-sound')
  await click('[data-sound-level=muted]')
  assert.equal(await page.locator('#np-sound').getAttribute('data-quiet'),'true')
  await page.keyboard.press('Escape')
  await page.locator('.np-sound-dialog[open]').waitFor({state:'detached'})
  assert.ok(blocks.length >= 3)
  assert.deepEqual(blocks.slice(0, 2), [silentWave(), silentWave()])
}

async function arena() {
  await page.close()
  page = await browser.newPage({viewport:{width:1366,height:840},locale:'ru-RU'})
  page.setDefaultTimeout(7500)
  page.on('pageerror',err=>errors.push(err.message))
  await page.goto(service.url)
  await wait('body[data-ready=true]')
  await click('[data-story=arena]')
  const started = response('practice')
  await click('[data-operation=practice]')
  const initial = (await (await started).json()).status.view
  const caster = initial.entities.ira
  assert.deepEqual(caster.actions.find(a=>a.name==='Импульс')?.input.area,{shape:'square',radius:1})
  assert.equal(await page.locator('[data-runner=mark]:visible').count(),0)
  let calls = 0
  page.on('request',req=>{ if (req.url()===service.url+'api/dispatch') calls++ })
  await click('[data-action="Импульс"]')
  const target = '[data-cell="10,7"]'
  await page.locator(target).hover()
  await page.waitForFunction(()=>document.querySelectorAll('.rn-cell.rn-area').length === 9)
  await shot('area')
  await click(target)
  await wait('[data-runner=confirm]:enabled')
  await page.keyboard.press('Escape')
  await page.waitForFunction(()=>!document.querySelector('.rn-area'))
  assert.equal(calls,0)
  const hit = await act('Импульс',[10,7])
  assert.equal(hit.entities.ira.fields.силы,caster.fields.силы-30)
  assert.deepEqual(hit.entities.ira.position,caster.position)
  assert.ok(hit.entities.lev.fields.здоровье < initial.entities.lev.fields.здоровье)
  assert.equal(calls,1)
}

async function timeControls() {
  await page.close()
  page = await browser.newPage({viewport:{width:1280,height:760},locale:'ru-RU'})
  page.setDefaultTimeout(7500)
  page.on('pageerror',err=>errors.push(err.message))
  await page.addInitScript(() => {
    window.playing = []
    const Native = window.Audio
    window.Audio = function(...args) {
      const media = new Native(...args)
      media.addEventListener('playing', () => window.playing.push(media.loop))
      return media
    }
  })
  watchResponses(page)
  await page.goto(service.url)
  await wait('body[data-ready=true]')
  await click('[data-story=expedition]')
  await click('[data-operation=play]')
  await wait('[data-runner=clock]')
  await sound()
  await tool('clock')
  await page.locator('[data-clock=panel] input').fill('10')
  await shot('time')
  const result = response('dispatch')
  await click('[data-clock=advance]')
  const shotResult = await (await result).json()
  const v = shotResult.status.view
  assert.equal(v.time,10)
  assert.equal(v.entities.world.fields.привалы,2)
  await tool('clock')
  await page.locator('[data-clock=panel] select').selectOption('1')
  const next = response('dispatch')
  await click('[data-clock=start]')
  const advanced = await (await next).json()
  assert.equal(advanced.status.view.time,11)
  await tool('clock')
  await click('[data-clock=stop]')
  await page.waitForFunction(()=>!document.querySelector('.np-clock-running'))
  assert.equal(await page.locator('[data-runner=clock]').textContent(),'11')
  await tool('mark')
  await click('[data-cell="18,46"]')
  await page.locator('[data-runner=markText]').fill('Осмотрено')
  const saving = response('dispatch')
  await tool('saveMark')
  const mark = (await (await saving).json()).status.view.map.marks
  assert.deepEqual(mark,[{x:18,y:46,text:'Осмотрено',shared:false}])
  await wait('[data-cell="18,46"][data-mark=private]')
  await shot('gm-mark')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.rn-hero.rn-mark').count(), 0)
  assert.equal(await page.locator('[data-runner=sheet]').count(), 0)
  await click('.rn-hero[data-actor=ira]')
  await tool('sheet')
  await click('[data-ruling=add]')
  const field = name => page.locator('[data-ruling=' + name + ']')
  assert.equal(await field('visibility').inputValue(), 'gm')
  await field('title').fill('Пломба курьера')
  await field('text').fill('Открывает футляр на пристани.')
  await field('quantity').fill('2')
  await field('visibility').selectOption('owner')
  await field('field').selectOption('кошелёк')
  await field('by').fill('-3')
  await shot('ruling')
  const change = response('dispatch')
  await field('save').click()
  const ira = (await (await change).json()).status.view.entities.ira
  assert.equal(ira.fields.кошелёк, 5)
  assert.equal(ira.rulings[0].quantity, 2)
  await page.waitForFunction(()=>!document.querySelector('.rn-ruling-form'))
  await tool('sheet')
  await wait('[data-ruling=entry]')
  await shot('ruling-sheet')
  await click('[data-ruling=entry] button')
  assert.equal(await field('field').count(),0)
  await field('remove').click()
  const deletion = response('dispatch')
  await field('confirm').click()
  const now = (await (await deletion).json()).status.view.entities.ira
  assert.equal(now.rulings, undefined)
  assert.equal(now.fields.кошелёк,5)
}

async function confrontation() {
  await page.close()
  page = await browser.newPage({viewport:{width:1366,height:768},locale:'ru-RU'})
  page.setDefaultTimeout(7500)
  page.on('pageerror',err=>errors.push(err.message))
  watchResponses(page)
  await page.goto(service.url)
  await wait('body[data-ready=true]')
  await click('[data-story=expedition]')
  await click('[data-operation=practice]')
  await open('post')
  await panel('Заговорить')
  await panel('Согласие')
  await close()
  const bank = await act('Идти',[19,47])
  assert.equal(bank.entities.watch,undefined)
  await open('path')
  const challenge = page.locator('[data-sheet-action="Вызов"]').first()
  await challenge.hover()
  assert.equal(await challenge.getAttribute('title'), null)
  assert.equal(await page.locator('.np-sheet-result strong').innerText(), await challenge.locator('.rn-caption').innerText())
  await click('[data-sheet-action="Вызов"]')
  await click('[data-target=sentinel]')
  await wait('[data-runner=confirm]:enabled')
  const fight = await run('[data-runner=confirm]')
  assert.equal(fight.mode.id,'Fight')
  assert.equal(fight.revision,bank.revision+1)
  await act('Манёвр',[21,47])
  for (let i=0; i<3; i++) {
    const hit = await act('Сбить','sentinel')
    if (hit.entities.watch) {
      assert.equal(hit.entities.sentinel.fields.щит,0)
      const guard = hit.entities.watch
      const {x,y} = guard.position
      const selector = '[data-cell="' + x + ',' + y + '"].rn-piece[data-sight="2"]'
      await wait(selector)
      await page.waitForFunction(selector => {
        const cell = document.querySelector(selector)?.getBoundingClientRect()
        const frame = document.querySelector('.rn-sea').getBoundingClientRect()
        return cell && cell.left >= frame.left && cell.right <= frame.right &&
          cell.top >= frame.top && cell.bottom <= frame.bottom
      }, selector)
      assert.equal(await page.locator(selector + ' .rn-tag').textContent(), guard.label)
      await shot('reinforcement')
      return
    }
    if (hit.entities.ira.fields.силы < 2) {
      await run('[data-runner=endTurn]')
      await run('[data-runner=endTurn]')
    }
  }
  assert.fail('The second guard did not arrive')
}

async function narrow() {
  await page.close()
  page = await browser.newPage({ viewport:{width:320,height:568}, hasTouch:true, locale:'ru-RU' })
  page.on('pageerror',err=>errors.push(err.message))
  watchResponses(page)
  page.setDefaultTimeout(7500)
  await page.goto(service.url)
  await wait('body[data-ready=true]')
  for (const [width, height] of [[320,568],[390,844],[568,320],[640,360],[800,390]]) {
    await page.setViewportSize({width,height})
    await frame()
    assert.ok(await page.evaluate(()=>document.body.scrollWidth <= innerWidth))
    // The global preferences and Web breakpoints must not hide both icons and labels.
    for (const name of ['library', 'runner']) {
      const tab = page.locator('.np-head [data-tab=' + name + ']')
      const visiblePart = await tab.evaluate(el => [...el.children].some(child =>
        child.getBoundingClientRect().width > 12 && child.getBoundingClientRect().height > 10))
      assert.ok(visiblePart, name + ' tab is empty at ' + width)
    }
    const selected = page.locator('[data-story][aria-pressed=true]')
    assert.ok(await selected.evaluate(el => {
      const row = el.getBoundingClientRect(), panel = el.parentElement.getBoundingClientRect()
      return row.top >= panel.top - 1 && row.bottom <= panel.bottom + 1
    }), 'Selected campaign clipped at ' + width)
    const story = await page.locator('[data-story=outpost]').boundingBox()
    assert.ok(story.width>40 && story.height>=30)
    const start = await page.locator('[data-operation=practice]').boundingBox()
    assert.ok(start.y >= 0 && start.y + start.height <= height, 'Player button must be visible at ' + width)
    await page.locator('[data-story=workshop]').tap()
    assert.equal(await page.locator('[data-story=workshop]').getAttribute('aria-pressed'), 'true')
    await page.locator('[data-story=loot]').tap()
    await shot('shelf-'+width)
  }
  await page.locator('[data-story=expedition]').tap()
  await page.locator('[data-operation=practice]').tap()
  await wait('[data-action="Идти"]')
  const tap = async selector => page.locator(selector).first().tap()
  await tap('[data-action="Идти"]')
  await tap('[data-cell="13,47"]')
  await wait('[data-runner=confirm]:enabled')
  const result = response('dispatch')
  await tap('[data-runner=confirm]')
  const after = await (await result).json()
  assert.equal(after.status.view.entities.ira.position.x,13)
  await shot('landscape')
  for (const [width, height] of [[390,844],[320,568]]) {
    await page.setViewportSize({width,height})
    await frame()
    assert.ok(await page.evaluate(()=>document.body.scrollWidth <= innerWidth))
    const music = await page.locator('#np-sound').boundingBox()
    const party = await page.locator('.rn-party').boundingBox()
    assert.ok(music.x+music.width<=width && party.y+party.height<=height+1)
    await tap('[data-panel="gear"]')
    await wait('dialog[open][data-current-panel="gear"]')
    await close()
  }
}

async function campaign() {
  await page.goto(service.url)
  await wait('body[data-ready=true]')
  await click('[data-story=expedition]')
  await page.evaluate(() => Promise.all(Array.from(document.images, img=>img.decode())))
  await shot('library')
  const started = response('practice')
  await click('[data-operation=practice]')
  const initial = await (await started).json()
  assert.equal(initial.status?.practice,true,initial.error)
  const { view } = initial.status
  assert.equal(view.role,'player')
  assert.equal(view.map.tiles.length,96)
  assert.equal(view.map.tiles[0].length,128)
  assert.equal(view.map.tiles[0][127],null)
  assert.equal(view.entities.sentinel,undefined)
  await wait('[data-panel=post]')
  await shot('start')
  assert.equal(await page.locator('#np-music').isVisible(), false)
  await open('post')
  await panel('Заговорить')
  await wait('[data-sheet-action="Согласие"]')
  await shot('post')
  await panel('Согласие')
  await panel('Грамота')
  await panel('Купить')
  await close()
  await open('gear')
  await shot('gear')
  const equip = await panel('Надеть','scope')
  assert.equal(equip.entities.ira.fields.зрение,12)
  await close()
  const crossing = await act('Идти',[18,47])
  assert.equal(crossing.entities.ira.position.x,18)
  await shot('bridge')
  const unlocked = await act('Открыть','chest')
  await panEast()
  const continued = await act('Идти',[26,47])
  assert.equal(continued.revision,unlocked.revision+1,'A camera drag must not spend an action')
  if (!(await page.locator('[data-cell="32,47"]').count())) await panEast()
  const atTower = await act('Идти',[32,47])
  assert.equal(atTower.entities.ira.position.x,32)
  await act('Зажечь','tower')
  await open('path')
  await shot('return')
  await panel('Домой')
  await close()
  await page.waitForFunction(() => {
    const cell = document.querySelector('[data-cell="12,47"]')?.getBoundingClientRect()
    const area = document.querySelector('.rn-sea').getBoundingClientRect()
    return cell && cell.left>=area.left && cell.top>=area.top && cell.right<=area.right && cell.bottom<=area.bottom
  })
  await open('post')
  const finish = await panel('Сдать')
  assert.equal(finish.entities.ira.fields.опыт,10)
  assert.equal(finish.entities.ira.fields.ранг,2)
  await shot('reward')
  assert.equal(await page.locator('[data-sheet-action="Сдать"]').count(),0)
  await close()
  await open('skills')
  const trained = await panel('Зоркость')
  assert.equal(trained.entities.ira.fields.зрение,13)
  await close()
  for (const [width,height] of [[1024,600],[860,600],[390,844]]) {
    await page.setViewportSize({width,height})
    await frame()
    await shot('size-' + width)
    await open('gear')
    await shot('gear-' + width)
    const bounds = await page.locator('[data-character-panel]').boundingBox()
    assert.ok(bounds.width <= width && bounds.height <= height, 'Dialog bounds')
    await close()
  }
  assert.equal(new Set(replies).size, replies.length)
}
try {
  if (output) await mkdir(output,{recursive:true})
  browser = await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true})
  page = await browser.newPage({viewport:{width:1366,height:768},locale:'ru-RU'})
  page.setDefaultTimeout(7500)
  page.on('pageerror',err=>errors.push(err.message))
  watchResponses(page)
  await campaign()
  const first = replies.length
  await twoBoards()
  const second = replies.length-first
  await arena()
  await timeControls()
  await confrontation()
  await narrow()
  for (const art of images) if (art.retired >= 0) assert.ok(art.retired < art.latest, JSON.stringify(art))
  assert.deepEqual(errors,[])
  console.log('Player commands. Expedition',first,'· Parcel',second,'· Arena area, GM clock, rulings, reinforcements, map notes and shared audio OK')
} catch(error) {
  if (page) {
    await shot('failure')
    console.error((await page.locator('body').innerText()).slice(-800), errors)
  }
  throw error
} finally {
  await browser?.close()
  await service.close()
}
