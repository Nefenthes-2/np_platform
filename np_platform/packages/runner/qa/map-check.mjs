// Изолированный браузерный прогон без обращения к запущенным столам.
// Нужны Playwright и Chromium/Edge, как в tools/player-check.mjs.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { serveRunner } from '../../../web/server.js'
import { expeditionBuild } from './expedition.js'
import { atlasBuild } from './atlas.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const shots = process.env.NP_SCREENSHOTS
const atlas = process.argv.includes('--atlas')
const errors = [], commands = [], checked = [], retiredImages = []
let host, guest, browser

async function project() {
  const b = atlas ? atlasBuild() : expeditionBuild()
  const { entities, ...rules } = b.script
  const { scene, ui } = b
  rules.types.Техник.statuses = { Дозор:{ duration:3 }, Спешка:{ duration:2 } }
  rules.types.Щит.actions = { Сигнал:{when:'self.готовность < 1', do:['self.готовность += 1']} }
  scene.modes.Fight.actions.push('Сигнал')
  rules.types.Техник.actions.Поле = { params: { x:'Number', y:'Number' },
    when:'abs(x-self.x) + abs(y-self.y) <= 6', do:['self.силы += 1'] }
  ui.actions.Поле = { label:'Область', input:{kind:'cell', x:'x', y:'y', area:{shape:'square', radius:1}} }
  scene.modes.Travel.actions.push('Поле')
  // На этом полигоне проверяем остановку удерживаемой стрелки у прибора
  // (68, 48). Свободный проход проверяет отдельный сценарий «Пять путников».
  scene.modes.Travel.blockPieces = true
  ui.fields.Техник.код.compact = false
  ui.actions.Включить.panelOnly = true
  ui.panels = { Техник: [{ id: 'pack', label: 'Рюкзак', rows: [{ fields: ['код'], actions: ['Включить'] }] }] }
  const assets = {}
  const files = { lamp: 'ira', lev: 'lev', meter: 'panel', private: 'human', distant: 'goblin' }
  if (atlas) files.sign = 'bartender'
  for (const [id, file] of Object.entries(files)) {
    const bytes = await readFile(new URL('../../../web/portraits/' + file + '.png', import.meta.url))
    assets[id] = { name: file + '.png', mime: 'image/png', data: bytes.toString('base64') }
  }
  return { format: 1, id: 'ridge', name: b.name, version: '1.0.0', rules, campaign: { scene, ui, entities }, assets }
}

async function roomPort() {
  const temp = createServer().listen(0, '127.0.0.1')
  await once(temp, 'listening')
  const { port } = temp.address()
  const closed = once(temp, 'close')
  temp.close()
  await closed
  return port
}

const el = (page, selector) => page.locator(selector).first()
const click = (page, selector) => el(page, selector).click()
const tool = (page, name) => click(page, '[data-runner="' + name + '"]')
const cell = id => '[data-cell="' + id + '"]'
const seen = (page, selector) => el(page, selector).waitFor({ state: 'visible' })
const absent = (page, selector) => el(page, selector).waitFor({ state: 'hidden' })
const frame = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
const response = (page, kind) => page.waitForResponse(r => r.url().endsWith('/api/' + kind))
const shot = async (page, name) => {
  await frame(page)
  if (shots) await page.screenshot({path:join(shots, name + '.png')})
}

async function dispatch(page, run) {
  await page.bringToFront()
  const [answer] = await Promise.all([response(page, 'dispatch').then(r => r.json()), run()])
  assert.equal(answer.result?.ok, true, answer.result?.message ?? answer.error)
  await frame(page)
  return answer.status.view
}
const at = async (page, id) => {
  const pos = await el(page, cell(id)).boundingBox()
  assert.ok(pos, 'Клетка за границей окна · ' + id)
  return [pos.x + pos.width / 2, pos.y + pos.height / 2]
}
async function drag(page, from, to, { modifiers = [], cancel = false, button = 'left' } = {}) {
  await page.bringToFront()
  const a = typeof from === 'string' ? await at(page, from) : from
  const b = typeof to === 'string' ? await at(page, to) : to
  for (const key of modifiers) await page.keyboard.down(key)
  await page.mouse.move(...a)
  await page.mouse.down({ button })
  await page.mouse.move(...b, {steps: 8})
  if (cancel) await page.keyboard.press('Escape')
  await page.mouse.up({ button })
  for (const key of modifiers) await page.keyboard.up(key)
  await frame(page)
}

async function metrics(page) {
  return page.evaluate(() => {
    const scroll = document.querySelector('.rn-scroll')
    const tile = document.querySelector('[data-cell]')
    const grid = document.querySelector('.rn-grid').getBoundingClientRect()
    return { x: scroll.scrollLeft, y: scroll.scrollTop, left: grid.x, top: grid.y,
      unit: tile.offsetWidth, count: document.querySelectorAll('[data-cell]').length }
  })
}

// Проверяем именно видимую часть карты. Буфер виртуальной сетки по краям
// может содержать узел для клетки, которая фактически за пределами окна.
async function framing(page, id) {
  return page.evaluate(id => {
    const scroller = document.querySelector('.rn-scroll')
    const bounds = scroller.getBoundingClientRect()
    const cell = document.querySelector('[data-cell="' + id + '"]')
    const r = cell?.getBoundingClientRect()
    const right = bounds.left + scroller.clientWidth, bottom = bounds.top + scroller.clientHeight
    const visible = !!r && r.left >= bounds.left - 1 && r.top >= bounds.top - 1 &&
      r.right <= right + 1 && r.bottom <= bottom + 1 &&
      cell.contains(document.elementFromPoint(r.left + r.width / 2,r.top + r.height / 2))
    return { visible, x:scroller.scrollLeft, y:scroller.scrollTop, width:scroller.clientWidth,
      space:r && Math.round(right-r.right), center:r && (r.left+r.width/2-bounds.left)/scroller.clientWidth }
  }, id)
}

async function cameraCampaign(ctx, url) {
  const page = guest = await ctx.newPage()
  const key = name => page.keyboard.press(name)
  const play = selector => dispatch(page, () => click(page,selector))
  const confirm = async () => {
    await seen(page,'[data-runner=confirm]:enabled')
    return play('[data-runner=confirm]')
  }
  async function act(name, target) {
    await click(page,'[data-action="' + name + '"]')
    await click(page,target)
    return confirm()
  }
  const position = async id => {
    await page.waitForFunction(() => !document.querySelector('.rn-cell.rn-moving'))
    await frame(page)
    return framing(page,id)
  }
  await page.goto(url)
  await seen(page,'body[data-ready=true]')
  await click(page,'[data-story=expedition]')
  await click(page,'[data-operation=practice]')
  // Wait for expedition's first binary image batch before advancing the
  // scene. An obsolete batch is deliberately revoked by the Web host.
  await seen(page,cell('12,47') + ' .rn-portrait img')
  await click(page,'[data-panel=post]')
  await play('[data-sheet-action=Заговорить]')
  await play('[data-sheet-action=Согласие]')
  await key('Escape')
  const home = await position('12,47')
  const bank = await act('Идти',cell('19,47'))
  assert.deepEqual(bank.entities.ira.position,{x:19,y:47})
  const near = await position('19,47')
  await shot(page,'bank')
  await click(page,'[data-panel=path]')
  await click(page,'[data-sheet-action=Вызов]')
  await click(page,'[data-target=sentinel]')
  const fight = await confirm()
  assert.equal(fight.mode.id,'Fight')
  const result = await act('Манёвр',cell('21,47'))
  assert.deepEqual(result.entities.ira.position,{x:21,y:47})
  const next = await position('21,47')
  const foe = await framing(page,'25,46')
  await shot(page,'fight')
  console.log('Камера перед боем', {home,near,next,foe})
  assert.ok(home.visible && near.visible && next.visible)
  assert.ok(next.space >= next.width*.2, 'После манёвра нужно оставить место впереди')
  assert.ok(foe.visible, 'Страж должен быть на экране без ручной прокрутки')
  assert.equal(near.x,next.x,'Внутри свободной зоны камера остаётся на месте')
  assert.equal(near.y,home.y)
  assert.equal(next.y,home.y)
  for (let n=0; n<3; n++) {
    const hit = await act('Сбить',cell('25,46')+'.rn-piece')
    if (hit.entities.watch) {
      assert.deepEqual(hit.entities.watch.position,{x:24,y:46})
      assert.ok((await framing(page,'24,46')).visible)
      await seen(page,cell('24,46')+'.rn-piece[data-sight="2"]')
      await shot(page,'reinforcement')
      console.log('Страж и подкрепление видны без Home и панорамирования')
      return
    }
    if (hit.entities.ira.fields.силы < 2) {
      await play('[data-runner=endTurn]')
      await play('[data-runner=endTurn]')
    }
  }
  assert.fail('Подкрепление не пришло')
}

async function narrowCamera(ctx, url, reduced) {
  await guest.close()
  const page = guest = await ctx.newPage()
  const number = x => x + ',47'
  const key = name => page.keyboard.press(name)
  const atHero = async x => {
    await seen(page,cell(number(x)) + '.rn-mine')
    await page.waitForFunction(() => !document.querySelector('.rn-cell.rn-moving'))
    await frame(page)
    return framing(page,number(x))
  }
  const step = async (direction,x) => {
    const view = await dispatch(page, () => key(direction))
    assert.deepEqual(view.entities.ira.position,{x,y:47})
  }
  const width = 390, height = 844
  await page.setViewportSize({width,height})
  await page.emulateMedia({reducedMotion:reduced ? 'reduce' : 'no-preference'})
  await page.goto(url)
  await seen(page,'body[data-ready=true]')
  await click(page,'[data-story=expedition]')
  await click(page,'[data-operation=practice]')
  // На 390 px кнопка запуска оказывается над будущим портретом. Если
  // оставить там мышь, всплывающий лист закроет обе клетки перетаскивания.
  await page.mouse.move(2, 2)
  await absent(page, '.rn-peek')
  await seen(page,cell('12,47') + ' .rn-portrait img')
  const initial = await atHero(12)
  const count = commands.length
  await drag(page,number(12),number(14))
  await seen(page,'[data-runner=confirm]:enabled')
  assert.equal(commands.length,count)
  assert.equal((await framing(page,number(12))).x,initial.x)
  const moved = await dispatch(page, () => tool(page,'confirm'))
  assert.deepEqual(moved.entities.ira.position,{x:14,y:47})
  const after = await atHero(14)
  assert.ok(after.visible && after.x > initial.x && after.space >= after.width*.2)
  await step('ArrowRight',15)
  const second = await atHero(15)
  assert.ok(second.visible && second.space >= second.width*.2)
  assert.equal(second.x,after.x)
  const { unit } = await metrics(page)
  const moveBy = second.space - unit - 12
  const p = await at(page,'15,46')
  await drag(page,p,[p[0] + moveBy,p[1]],{button:'middle'})
  const composed = await framing(page,number(15))
  assert.ok(composed.space < composed.width*.22 && composed.space > unit)
  await step('ArrowRight',16)
  const atEdge = await atHero(16)
  assert.ok(atEdge.visible)
  assert.equal(atEdge.x,composed.x,'Ручное кадрирование сохраняется')
  await key('Home')
  const home = await atHero(16)
  assert.ok(Math.abs(home.center-.5) < .005)
  await step('ArrowLeft',15)
  assert.equal((await atHero(15)).x,home.x)
  await step('ArrowLeft',14)
  const west = await atHero(14)
  assert.ok(west.visible && west.x < home.x)
  await shot(page, reduced ? 'narrow-reduced' : 'narrow-follow')
  // Отводим камеру так далеко, что и исходная, и следующая позиция
  // героя за кадром. Шаг не должен отобрать у игрока ручной обзор.
  const box = await el(page,'.rn-scroll').boundingBox()
  await drag(page,[box.x+box.width-22,box.y+55],[box.x+22,box.y+55],{button:'middle'})
  const away = await framing(page,number(14))
  assert.equal(away.visible,false)
  await step('ArrowRight',15)
  await frame(page)
  assert.equal((await metrics(page)).x,away.x)
  await key('Home')
  assert.ok(Math.abs((await atHero(15)).center-.5) < .005)
  console.log('Камера 390×844 · фишка, стрелки, ручной кадр и Home', { reduced, unit })
}

async function mapCamera(page) {
  const initial = await metrics(page)
  assert.ok(initial.unit >= 32 && initial.count < 900)
  const camera = await at(page, '63,47')
  const before = commands.length
  await drag(page, camera, [camera[0] - 127, camera[1] + 52])
  const panned = await metrics(page)
  assert.ok(Math.abs(panned.x - initial.x - 127) < 2)
  assert.ok(Math.abs(panned.y - initial.y + 52) < 2)
  assert.equal(commands.length, before)
  assert.equal(await page.locator('.rn-picker').count(), 0)
  await page.mouse.move(...camera)
  await page.mouse.wheel(0, -110)
  await page.waitForFunction(size => document.querySelector('.rn-cell').offsetWidth > size, initial.unit)
  const zoom = await metrics(page)
  for (const [axis, coordinate] of [['left', camera[0]], ['top', camera[1]]]) {
    const before = (coordinate - panned[axis]) / panned.unit
    const after = (coordinate - zoom[axis]) / zoom.unit
    assert.ok(Math.abs(before - after) * zoom.unit < 1.6)
  }
  const mini = el(page, '[data-runner=minimap]')
  const box = await mini.boundingBox()
  assert.ok(box)
  await mini.click({position:{x:box.width - 1,y:box.height - 1}})
  await frame(page)
  await seen(page, cell('127,95'))
  const reachable = async id => el(page, cell(id)).evaluate(tile => {
    const rect = tile.getBoundingClientRect()
    return tile.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  })
  assert.ok(await reachable('127,95'), 'Мини-карта закрывает угол карты')
  await mini.click({position:{x:1,y:1}})
  await frame(page)
  await seen(page, cell('0,0'))
  assert.ok(await reachable('0,0'))
  await tool(page, 'center')
  await seen(page, cell('64,48'))
  await tool(page, 'zoomFit')
  await drag(page, '64,48', '66,48', { modifiers: ['Space'] })
  assert.equal(commands.length, before)
  assert.equal(await page.locator('.rn-picker').count(), 0)
  assert.ok((await metrics(page)).x < initial.x - 50)
  await page.keyboard.press('Home')
  console.log('Камера', { initial, panned, zoom })
}

async function setup(ctx, url) {
  host = await ctx.newPage()
  await host.goto(url)
  await seen(host, 'body[data-ready=true]')
  const [dialog] = await Promise.all([host.waitForEvent('filechooser'), click(host, '[data-operation=local]')])
  const opened = response(host, 'json')
  const doc = await project()
  await dialog.setFiles({ name: 'ridge.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(doc)) })
  const answer = await (await opened).json()
  assert.equal(answer.status?.view.role, 'gm', answer.error)
  await seen(host, cell('64,48'))
  await shot(host, 'gm')
  await mapCamera(host)
  await tool(host, 'room')
  const port = await roomPort(), password = randomUUID()
  await el(host, '.rn-overlay input[name=port]').fill(String(port))
  await el(host, '.rn-overlay input[name=password]').fill(password)
  await tool(host, 'host')
  await seen(host, '[data-runner=invite]')
  const next = ctx.waitForEvent('page')
  await tool(host, 'invite')
  guest = await next
  await guest.setViewportSize({ width: 1024, height: 600 })
  await seen(guest, '[data-runner=join]')
  await el(guest, '[name=name]').fill('Навигатор')
  await el(guest, '[name=password]').fill(password)
  const joining = response(guest, 'join')
  await tool(guest, 'join')
  const state = (await (await joining).json()).status
  assert.equal(state.view.role, 'player')
  if (atlas) assert.equal(state.view.map.board?.id,'маяк')
  else assert.equal(state.view.map.board,undefined)
  assert.deepEqual(state.portraits ?? {}, {})
  assert.doesNotMatch(JSON.stringify(state), /Калибратор|Дальняя антенна|Дальняя наледь|YW50ZW5uYQ|архив|Старый паркет|Номер полки/)
  await seen(guest, '.rn-unknown')
  assert.equal(await guest.locator('.rn-piece,[data-runner=place],[data-action],.rn-cell[data-terrain]').count(),0)
  await shot(guest, 'guest-before')
  await host.waitForFunction(() => document.querySelector('.rn-lobby')?.innerText.includes('Навигатор'))
  const row = el(host, '[data-assign=ира]')
  await row.locator('select').selectOption({label:'Навигатор'})
  await dispatch(host, () => row.locator('button[type=submit]').click())
  await host.keyboard.press('Escape')
  await seen(guest, '[data-action=Шаг]')
  assert.equal(await guest.locator('[data-action=Включить]').count(),0)
  assert.doesNotMatch(await el(guest, '.rn-details').innerText(),/8197|код/)
  const step = el(guest, '[data-action=Шаг]')
  assert.equal(await step.getAttribute('title'), null)
  await step.hover()
  await seen(guest, '.rn-description')
  assert.match(await el(guest, '.rn-description').innerText(), /горизонтали/)
  await guest.mouse.move(1, 1)
  await absent(guest, '.rn-description')
  await shot(guest, 'guest')
  console.log('Роли и туман', { web: url, room: port })
}

async function areaPreview() {
  await guest.bringToFront()
  const count = commands.length
  const area = guest.locator('.rn-cell.rn-area')
  const start = checked.length
  await click(guest,'[data-action=Поле]')
  await seen(guest,cell('64,48') + '.rn-allowed')
  assert.match(await el(guest,'.rn-picker').innerText(),/квадрат, радиус 1/)
  await el(guest,cell('65,48')).hover()
  await frame(guest)
  assert.equal(await area.count(),9)
  assert.ok(await guest.locator(cell('66,47') + '.rn-area').count())
  await el(guest,cell('64,46')).hover()
  await frame(guest)
  assert.equal(await guest.locator('.rn-area:is(.rn-unknown,.rn-memory)').count(),0)
  assert.ok(await area.count() < 9 && await area.count() > 0)
  await click(guest,cell('64,48'))
  await seen(guest,'[data-runner=confirm]:enabled')
  await el(guest,'[data-runner=confirm]').hover()
  await frame(guest)
  await seen(guest,cell('64,48') + '.rn-target.rn-area.rn-mine')
  assert.equal(await area.count(),9)
  assert.equal(await guest.locator(cell('66,47') + '.rn-area').count(),0)
  assert.equal(commands.length,count)
  assert.ok(checked.length > start && checked.slice(start).every(c => c.kind === 'cells'))
  const batches = checked.length
  await shot(guest, 'area')
  await el(guest,cell('65,49')).hover()
  await el(guest,cell('64,48')).hover()
  await frame(guest)
  assert.equal(checked.length,batches)
  await guest.keyboard.press('Escape')
  assert.equal(await area.count(),0)
  await guest.keyboard.press('w')
  await el(guest,cell('65,48')).hover()
  await frame(guest)
  assert.equal(await area.count(),0)
  await guest.keyboard.press('Escape')
  console.log('Область · наведение, туман, выбор занятой клетки и отмена без новых запросов')
}

async function mapNotes() {
  const gm = host
  await gm.bringToFront()
  const toggle = el(gm,'[data-runner=mark]')
  const field = el(gm,'[data-runner=markText]')
  const publish = el(gm,'[data-runner=markShared]')
  const rightClick = id => el(gm,cell(id)).click({button:'right'})
  const count = commands.length
  assert.equal(await guest.locator('[data-runner=mark]:visible').count(),0)
  await tool(gm,'center')
  await toggle.click()
  await drag(gm,'64,48','65,48')
  await absent(gm,'.rn-map-note')
  assert.equal(commands.length,count)
  assert.equal(await toggle.getAttribute('aria-pressed'),'true')
  await gm.keyboard.press('Escape')
  assert.equal(await toggle.getAttribute('aria-pressed'),'false')
  await tool(gm,'center')
  await click(gm,cell('64,48'))
  await toggle.focus()
  await gm.keyboard.press('Enter')
  await gm.keyboard.press('ArrowRight')
  await gm.keyboard.press('Enter')
  await seen(gm,'[data-runner=markText]')
  assert.equal(await publish.isChecked(),false)
  assert.equal(commands.length,count)
  await field.fill('А'.repeat(121))
  assert.ok(await el(gm,'[data-runner=saveMark]').isDisabled())
  await field.fill('Закрытая пометка')
  const start = await dispatch(gm, () => gm.keyboard.press('Control+Enter'))
  assert.deepEqual(start.map.marks,[{x:65,y:48,text:'Закрытая пометка',shared:false}])
  await seen(gm,cell('65,48') + '[data-mark=private]')
  assert.equal(await guest.locator('.rn-pin').count(),0)
  const badge = await el(gm,cell('65,48') + ' .rn-pin').boundingBox()
  const origin = [badge.x + badge.width / 2, badge.y + badge.height / 2]
  const before = await metrics(gm)
  await drag(gm,origin,[origin[0]-72,origin[1]])
  assert.ok(Math.abs((await metrics(gm)).x - before.x - 72) < 2)
  await absent(gm,'.rn-map-note')
  assert.equal(commands.length,count+1)
  await tool(gm,'center')
  await rightClick('65,48')
  await click(gm,'[data-context-mark]')
  assert.equal(await field.inputValue(),'Закрытая пометка')
  await field.fill('Осмотрено <b>здесь</b>')
  await publish.check()
  await shot(gm,'note-editor')
  await dispatch(gm, () => tool(gm,'saveMark'))
  const pin = cell('65,48') + '[data-mark=shared] .rn-pin'
  await seen(guest,pin)
  await click(guest,pin)
  assert.equal(await el(guest,'.rn-mark-body').innerText(),'Осмотрено <b>здесь</b>')
  assert.equal(await guest.locator('.rn-map-note b,.rn-mark-editor').count(),0)
  assert.doesNotMatch(await el(guest,'.rn-log').innerText(),/Осмотрено|пометка/)
  // Открытый текст исчезает, как только ведущий снимает доступ.
  await click(gm,pin)
  await publish.uncheck()
  await dispatch(gm, () => tool(gm,'saveMark'))
  await absent(guest,'.rn-map-note')
  await absent(guest,'.rn-pin')
  assert.doesNotMatch(await el(guest,cell('65,48')).getAttribute('data-np-hint'),/Осмотрено|пометка/)
  await toggle.click()
  await click(gm,cell('65,48'))
  await dispatch(gm,() => tool(gm,'eraseMark'))
  await absent(gm,'.rn-pin')
  await rightClick('64,46')
  await click(gm,'[data-context-mark]')
  await seen(gm,'.rn-mark-editor')
  await field.fill('Непроходимая клетка')
  await gm.keyboard.press('Escape')
  await absent(gm,'.rn-pin')
  await tool(gm,'sheet')
  await seen(gm,'[data-runner=statusName]')
  assert.deepEqual(await gm.locator('[data-runner=statusName] option').allTextContents(),['Дозор','Спешка'])
  await el(gm,'[data-runner=statusName]').selectOption('Спешка')
  const after = await dispatch(gm,() => tool(gm,'applyStatus'))
  assert.equal(after.entities.ира.statuses.Спешка.remaining,2)
  await guest.bringToFront()
  await tool(guest,'sheet')
  await seen(guest,'.rn-dialog')
  assert.equal(await guest.locator('[data-runner=statusName],[data-runner=applyStatus]').count(),0)
  await guest.keyboard.press('Escape')
  assert.deepEqual(commands.slice(count),['mark','mark','mark','mark','apply'])
  console.log('Отметки · клавиатура, панорама, отмена, правая кнопка, закрытая запись, смена доступа и выбор статуса')
}

async function bindings() {
  const keys = guest.keyboard
  await tool(guest, 'bindings')
  await click(guest, '[data-bind=slot1]')
  await keys.press('2')
  await seen(guest, '[data-runner=swapKeys]')
  await shot(guest, 'keys-conflict')
  await tool(guest, 'swapKeys')
  assert.match(await el(guest, '[data-bind=slot2]').innerText(),/1/)
  await click(guest, '[data-bind=slot1]')
  await keys.press('q')
  await click(guest, '[data-bind-action=Передать]')
  await keys.press('x')
  await click(guest, '[data-bind=east]')
  await keys.press('e')
  await tool(guest, 'saveKeys')
  await absent(guest, '.rn-keymap')
  await guest.reload()
  await seen(guest, '[data-action=Шаг]')
  assert.equal(await el(guest, '[data-action=Шаг] kbd').innerText(),'Q')
  assert.equal(await el(host, '[data-action=Шаг] kbd').innerText(),'1')
  assert.equal(await el(guest, '[data-action=Передать] kbd').innerText(),'X')
  // Передать требует соседа по стороне клетки. Проверяем запрет на той же
  // раскладке, затем подводим адресата без изменения правил действия.
  await seen(guest, '[data-action=Передать]:disabled[data-np-hint*="Нет доступных целей"]')
  await keys.press('x')
  await absent(guest, '.rn-picker')
  const near = await dispatch(host, () => drag(host, '61,50', '63,48', { modifiers: ['Shift'] }))
  assert.deepEqual(near.entities.лев.position, { x: 63, y: 48 })
  await guest.bringToFront()
  await seen(guest, '[data-action=Передать]:enabled')
  await keys.press('x')
  await seen(guest, '.rn-picker')
  assert.match(await el(guest, '.rn-picker').innerText(),/Передать ключ/)
  await keys.press('Escape')
  const back = await dispatch(host, () => drag(host, '63,48', '61,50', { modifiers: ['Shift'] }))
  assert.deepEqual(back.entities.лев.position, { x: 61, y: 50 })
  await guest.bringToFront()
  await seen(guest, '[data-action=Передать]:disabled[data-np-hint*="Нет доступных целей"]')
  const east = await dispatch(guest, () => keys.press('e'))
  assert.equal(east.entities.ира.position.x, 65)
  const west = await dispatch(guest, () => keys.press('ArrowLeft'))
  assert.equal(west.entities.ира.position.x, 64)
  await guest.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyQ',key:'й',bubbles:true,cancelable:true})))
  await seen(guest, '.rn-picker')
  await keys.press('Escape')
  const count = checked.length
  await tool(guest, 'chat')
  await keys.press('q')
  await keys.press('1')
  await keys.press('ArrowLeft')
  assert.equal(await el(guest, '.rn-chat input').inputValue(), 'q1')
  await keys.press('Escape')
  await tool(guest, 'journal')
  await keys.press('q')
  await keys.press('Escape')
  assert.equal(await guest.locator('.rn-picker').count(),0)
  assert.equal(checked.length,count)
  await tool(guest, 'bindings')
  await tool(guest, 'resetKeys')
  await tool(guest, 'saveKeys')
  assert.equal(await el(guest, '[data-action=Шаг] kbd').innerText(),'1')
  console.log('Клавиши · обмен, перезагрузка, кириллица, чат, журнал и сброс')
}

async function directions() {
  const keys = guest.keyboard
  const count = commands.length
  await keys.down('ArrowRight')
  try {
    await seen(guest, cell('67,48') + '.rn-mine')
    await guest.waitForFunction(() => document.querySelector('.rn-toast').innerText.includes('занята'))
  } finally { await keys.up('ArrowRight') }
  assert.deepEqual(commands.slice(count), ['action', 'action', 'action'])
  assert.equal(await guest.locator('.rn-picker').count(),0)
  // При каждом шаге кнопка рюкзака создаётся заново. На загруженном ПК
  // ожидание стабильного DOM-узла могло продлиться до самого края карты.
  // Наводим мышь заранее и нажимаем сразу после отправки первого шага.
  const rect = await el(guest, '[data-panel=pack]').boundingBox()
  assert.ok(rect, 'Рюкзак виден перед нажатием стрелки')
  const bag = [rect.x + rect.width / 2, rect.y + rect.height / 2]
  await guest.mouse.move(...bag)
  try {
    await dispatch(guest, async () => {
      const sent = guest.waitForRequest(r => r.url().endsWith('/api/dispatch'))
      await keys.down('ArrowLeft')
      await sent
      await guest.mouse.click(...bag)
    })
    await seen(guest, 'dialog[data-character-panel][open]')
    const checks = checked.length
    await keys.press('1')
    await keys.press('ArrowRight')
    await guest.waitForTimeout(425)
    assert.equal(checked.length,checks)
    assert.equal(commands.length,count+4)
    await shot(guest, 'bag')
    await keys.press('Escape')
    await absent(guest, 'dialog[data-character-panel][open]')
  } finally { await keys.up('ArrowLeft') }
  for (const x of [65,64]) {
    const after = await dispatch(guest, () => keys.press('ArrowLeft'))
    assert.equal(after.entities.ира.position.x,x)
  }
  await click(guest,cell('61,50'))
  const checks = checked.length
  await keys.press('ArrowRight')
  await frame(guest)
  assert.equal(checked.length,checks)
  await tool(guest,'center')
  await seen(guest,cell('64,48')+'.rn-mark')
  console.log('Клавиши · движение с удержанием до занятой клетки, лист и чужая фигура')
}

async function delayedCheck() {
  // Чат успевает и открыться, и закрыться, пока ведущий проверяет шаг.
  // Результат проверки ещё полезен, но автоматическое согласие уже снято.
  const count = commands.length
  let release
  const gate = new Promise(resolve => { release = resolve })
  await guest.route(new URL('/api/check',guest.url()).href, async route => { await gate; await route.continue() }, { times: 1 })
  try {
    await Promise.all([guest.waitForRequest(r => r.url().endsWith('/api/check')), click(guest,cell('65,48'))])
    await tool(guest,'chat')
    await guest.keyboard.press('Escape')
    await absent(guest,'.rn-chat')
  } finally { release() }
  await guest.waitForFunction(() => document.querySelector('[data-runner=confirm]:enabled') ||
    document.querySelector('[data-cell="65,48"].rn-mine'))
  assert.equal(commands.length,count,'Шаг после переключения в чат требует подтверждения')
  await seen(guest,'[data-runner=confirm]:enabled')
  await guest.keyboard.press('Escape')
  console.log('Задержка · цель сохранилась, автоматическое исполнение отменено')
}

async function movement() {
  await seen(guest, cell('64,48'))
  let count = commands.length
  await drag(guest,'61,50','63,49')
  assert.equal(commands.length, count)
  assert.equal(await guest.locator('.rn-picker').count(), 0)
  await tool(guest, 'center')
  const before = checked.length
  await guest.keyboard.press('w')
  await seen(guest, '.rn-cell.rn-allowed')
  assert.deepEqual(checked.slice(before).map(c => c.kind), ['cells'])
  assert.ok(checked.at(-1).cells.length <= 8)
  // За туманом слева даже после продвижения на три шага вправо.
  await click(guest, cell('58,45') + '.rn-unknown')
  assert.match(await el(guest, '.rn-preview').innerText(), /разведана/)
  assert.equal(checked.length,before+1)
  await guest.keyboard.press('Escape')
  const after = await dispatch(guest, () => click(guest, cell('65,48')))
  assert.equal(after.entities.ира.position.x, 65)
  assert.equal(commands.length,count+1)
  await drag(guest, '65,48', '67,48', {cancel:true})
  await absent(guest,'.rn-picker')
  assert.equal(commands.length,count+1)
  await drag(guest, '65,48', '67,48')
  await seen(guest,'[data-runner=confirm]:enabled')
  await shot(guest,'route')
  assert.equal(commands.length,count+1)
  await dispatch(guest, () => tool(guest,'confirm'))
  assert.equal(commands.length,count+2)
  await seen(guest, '.rn-memory')
  const [x,y] = await at(guest,'66,47')
  await drag(guest, [x,y], [x-160, y+56])
  const panned = await metrics(guest)
  await tool(host,'clock')
  await seen(host,'dialog[data-clock=panel]')
  await dispatch(host, () => click(host,'[data-clock=advance]'))
  await guest.waitForFunction(() => document.querySelector('.rn-time').innerText === '1')
  const latest = await metrics(guest)
  assert.equal(panned.x, latest.x)
  assert.equal(panned.y, latest.y)
  await tool(guest,'center')
  await shot(guest,'guest-memory')
  console.log('Ходьба · 1 пакет, 1 шаг, отмена и маршрут. Камера не сброшена.')
}

async function follow() {
  // У героя меняются координаты без команды движения или локального клика.
  // Даже при открытом листе после закрытия игрок увидит точку назначения.
  await guest.setViewportSize({width:390,height:844})
  await frame(guest)
  await click(guest,'[data-panel=pack]')
  await seen(guest, 'dialog[data-character-panel][open]')
  for (const x of [92, 67]) {
    await click(host,'[data-actor=ира]')
    await tool(host,'details')
    const form = host.locator('.rn-dialog form').filter({ hasText:'Переместить' })
    await form.locator('input').first().fill(String(x))
    await dispatch(host, () => form.locator('button').click())
    await seen(guest,cell(x+',48')+'.rn-mine.rn-mark')
    await frame(guest)
    const a = await at(guest, x+',48')
    const box = await el(guest,'.rn-sea').boundingBox()
    assert.ok(a[0] > box.x && a[0] < box.x + box.width && a[1] > box.y && a[1] < box.y + box.height)
    await seen(guest, 'dialog[data-character-panel][open]')
  }
  await guest.keyboard.press('Escape')
  await shot(guest, 'follow')
  await guest.setViewportSize({width:1024,height:600})
  await frame(guest)
  console.log('Камера · два переноса вне поля зрения с открытым листом в окне 390 px')
}

async function linkedMaps() {
  const door = async page => {
    await click(page,'[data-action=Дверь]')
    await seen(page,'[data-runner=confirm]:enabled')
    return dispatch(page, () => tool(page,'confirm'))
  }
  await seen(guest,'[data-board=маяк]')
  await tool(guest,'center')
  await click(guest,'[data-action=Шаг]')
  await click(guest,cell('64,48'))
  await seen(guest,'.rn-trail')
  await el(guest,'[data-runner=minimap]').click({position:{x:1,y:1}})
  await seen(guest,cell('0,0'))
  assert.equal(await guest.locator(cell('67,48')).count(),0)
  const moved = await door(host)
  assert.equal(moved.map.board.id,'архив')
  await seen(guest,'[data-board=архив]')
  await seen(guest,cell('67,48')+'.rn-mine.rn-mark')
  assert.equal(await guest.locator('.rn-picker,.rn-target,.rn-trail,.rn-allowed').count(),0)
  assert.equal(await el(guest,'[data-board]').getAttribute('data-np-hint'),'Читальный зал · 78 × 56')
  assert.match(await el(guest,cell('68,48')).getAttribute('data-np-hint'),/Номер полки/)
  assert.equal(await guest.locator(cell('68,48')+' img').count(),1)
  await shot(guest, 'archive')
  const back = await door(guest)
  assert.equal(back.map.board.id,'маяк')
  await seen(host,'[data-board=маяк]')
  await seen(guest,cell('67,48')+'.rn-mine')
  assert.match(await el(guest,cell('68,48')).getAttribute('data-np-hint'),/Калибратор/)
  assert.equal(await el(guest,'[data-board]').getAttribute('data-np-hint'),'Карта полигона · 128 × 96')
  console.log('Две карты · сброс старой цели, смена размеров и портретов, возврат к герою')
}

async function privateCheck() {
  await guest.bringToFront()
  await tool(guest,'dice')
  assert.equal(await guest.locator('[data-runner=referee]').count(),0)
  const selected = () => guest.locator('input[name=notation]').evaluate(f => f.selectionStart !== f.selectionEnd)
  assert.equal(await selected(), true)
  await guest.keyboard.press('Escape')
  assert.equal(await selected(), false, 'Первое Escape снимает выделение формулы')
  await guest.keyboard.press('Escape')
  await absent(guest, '.rn-dialog')
  await host.bringToFront()
  await tool(host,'dice')
  await tool(host,'referee')
  const dialog = host.locator('.rn-gm-check')
  await dispatch(host, () => tool(host,'checkPause'))
  await guest.waitForFunction(() => document.querySelector('.rn-whose')?.textContent.includes('Пауза'))
  assert.equal(await guest.locator('[data-action]:enabled').count(),0)
  const before = checked.length
  await guest.keyboard.press('ArrowLeft')
  await guest.keyboard.press('1')
  assert.equal(checked.length,before)
  assert.equal(await guest.locator('.rn-picker').count(),0)
  await dialog.locator('[name=actor]').selectOption('ира')
  await dialog.locator('[name=field]').selectOption('секрет')
  await dialog.locator('[name=die]').selectOption('d8')
  await dialog.locator('[name=offset]').fill('-3')
  await dialog.locator('[name=limit]').fill('1739')
  const [reply] = await Promise.all([response(host,'sendChat'),tool(host,'checkRoll')])
  const payload = reply.request().postDataJSON()
  assert.deepEqual(payload,{kind:'gmRoll',formula:'d8'})
  const total = (await reply.json()).result.roll.total
  await seen(host,'[data-runner=checkResult]')
  const result = await dialog.locator('.rn-check-outcome').first().innerText()
  assert.ok(result.includes('1743 + ' + total + ' (1d8) − 3 = ' + (1740 + total)),result)
  assert.match(result, /Успех/)
  await dialog.locator('[name=note]').fill('Закрытая заметка ведущего')
  await shot(host,'check')
  await host.keyboard.press('Escape')
  await absent(host, '.rn-dialog')
  await guest.bringToFront()
  await tool(guest,'chat')
  assert.equal(await guest.locator('.rn-message').count(),0)
  await tool(host,'dice')
  await tool(host,'referee')
  assert.equal(await dialog.locator('[name=note]').inputValue(),'Закрытая заметка ведущего')
  await tool(host,'shareCheck')
  await seen(guest,'.rn-message')
  const lines = await guest.locator('.rn-message').allInnerTexts()
  assert.equal(lines.length,1)
  assert.match(lines[0],/Проверка ведущего · успех/)
  assert.doesNotMatch(lines[0],/Закрытая|1743|1739|секрет|Ира/)
  await dispatch(host, () => tool(host,'checkPause'))
  await seen(guest,'[data-action=Шаг]:enabled')
  await host.keyboard.press('Escape')
  await guest.keyboard.press('Escape')
  console.log('Разовая проверка · закрытая характеристика, пауза, заметка и отдельная публикация')
}

async function privateReplies() {
  const draft = el(guest, '.rn-chat input')
  const send = async (page, message) => {
    await el(page, '.rn-chat input').fill(message)
    const [answer] = await Promise.all([response(page, 'sendChat'), tool(page, 'send')])
    assert.equal((await answer.json()).error, undefined)
  }
  const received = (page, text) => page.waitForFunction(value =>
    [...document.querySelectorAll('.rn-message[data-whisper]')].some(item => item.innerText.includes(value)), text)
  await guest.bringToFront()
  await guest.setViewportSize({width:680,height:600})
  await tool(guest, 'chat')
  await draft.fill('Общий черновик')
  await tool(guest, 'replyGM')
  assert.equal(await draft.inputValue(), '')
  await draft.fill('Личный черновик')
  await tool(guest, 'replyGM')
  assert.equal(await draft.inputValue(), 'Общий черновик')
  await tool(host, 'chat')
  assert.equal(await host.locator('[data-runner=replyGM]:visible').count(),0)
  await send(host, '/w Навигатор Записка от ведущего')
  await received(guest, 'Записка от ведущего')
  await click(guest,'[data-reply-gm]')
  assert.equal(await draft.inputValue(), 'Личный черновик')
  assert.equal(await el(guest, '[data-runner=replyGM]').getAttribute('aria-pressed'),'true')
  await send(guest,'Отвечаю лично')
  await received(host, 'Отвечаю лично')
  await received(guest, 'Лично → ведущему')
  assert.match(await host.locator('[data-whisper]').last().innerText(),/Лично вам/)
  assert.ok(await el(guest,'.rn-chat-head').evaluate(el => [el,...el.querySelectorAll('h3,.rn-caption')]
    .every(node => node.scrollWidth <= node.clientWidth + 1)))
  await shot(guest,'private')
  await tool(guest,'replyGM')
  assert.equal(await draft.inputValue(), 'Общий черновик')
  await send(guest,'/gm Второй ответ')
  await received(host,'Второй ответ')
  await guest.setViewportSize({width:1024,height:600})
  await guest.reload()
  await seen(guest, '[data-action=Шаг]')
  await tool(guest,'chat')
  await received(guest,'Второй ответ')
  assert.equal(await guest.locator('.rn-message[data-whisper]').count(),3)
  assert.doesNotMatch(await el(host,'.rn-chat-list').innerText(),/черновик/)
  await guest.keyboard.press('Escape')
  await host.keyboard.press('Escape')
  console.log('Личные ответы · /gm, кнопка, два черновика и обновление страницы')
}

async function placement() {
  await tool(host, 'mode')
  await click(host, '[data-mode-id=Fight]')
  await dispatch(host, () => tool(host,'confirmMode'))
  await seen(guest,'[data-mode=Fight]')
  const count = commands.length
  await drag(host, '68,48', '64,46', { modifiers: ['Shift'] })
  await drag(host, '68,48', '67,48', { modifiers: ['Shift'] })
  assert.equal(commands.length,count)
  const moved = await dispatch(host, () => drag(host, '68,48', '67,47', { modifiers: ['Shift'] }))
  assert.deepEqual(moved.entities.щит.position,{x:67,y:47})
  assert.equal(moved.turns.current, 'ира')
  assert.equal(moved.entities.ира.fields.силы, 4)
  await tool(host, 'place')
  await click(host, cell('67,47'))
  const arrow = await dispatch(host, () => host.keyboard.press('ArrowRight'))
  assert.deepEqual(arrow.entities.щит.position, {x:68, y:47})
  assert.equal(arrow.turns.current, 'ира')
  await click(host, cell('61,50'))
  const placed = await dispatch(host, () => click(host,cell('62,49')))
  assert.deepEqual(placed.entities.лев.position,{x:62,y:49})
  assert.equal(placed.turns.current,'ира')
  await shot(host,'placement')
  await host.keyboard.press('Escape')
  await click(guest, cell('68,48'))
  await seen(guest, '[data-runner=confirm]:enabled')
  assert.match(await el(guest,'.rn-preview').innerText(),/силы −1/)
  const walk = await dispatch(guest, () => tool(guest,'confirm'))
  assert.equal(walk.entities.ира.fields.силы, 3)
  await tool(host, 'mode')
  await dispatch(host, () => tool(host, 'pause'))
  await guest.waitForFunction(() => document.querySelector('.rn-whose')?.textContent.includes('Пауза'))
  assert.equal(await guest.locator('[data-action]:enabled').count(),0)
  const checks = checked.length
  await guest.keyboard.press('1')
  await guest.keyboard.press('w')
  await guest.keyboard.press('p')
  await guest.keyboard.press('ArrowRight')
  assert.equal(checked.length, checks)
  assert.equal(await guest.locator('.rn-picker').count(), 0)
  await host.keyboard.press('Escape')
  // Чужой ход, платное перемещение и пустой с точки зрения очереди объект.
  await click(host,cell('62,49'))
  await host.keyboard.press('1')
  await seen(host,'.rn-picker')
  await click(host,cell('63,49'))
  await seen(host,'[data-runner=confirm]:enabled')
  const outOfTurn = await dispatch(host, () => tool(host,'confirm'))
  assert.equal(outOfTurn.turns.current,'ира')
  assert.equal(outOfTurn.entities.лев.fields.силы,3)
  const step = await dispatch(host, () => host.keyboard.press('ArrowLeft'))
  assert.equal(step.entities.лев.fields.силы,2)
  assert.deepEqual(step.entities.лев.position,{x:62,y:49})
  assert.equal(step.turns.current,'ира')
  await click(host,cell('68,47'))
  await seen(host,'[data-action=Сигнал]:enabled')
  await host.keyboard.press('1')
  await seen(host,'[data-runner=confirm]:enabled')
  const offRoster = await dispatch(host, () => tool(host,'confirm'))
  assert.equal(offRoster.turns.participants.includes('щит'),false)
  assert.equal(offRoster.entities.щит.fields.готовность,1)
  assert.equal(offRoster.turns.current,'ира')
  // The host checks a zero-argument action as soon as the revision changes.
  // Both the disabled button and the shortcut must respect that refusal.
  const refused = '[data-action=Сигнал]:disabled[data-np-hint*="Условия действия не выполнены"]'
  await seen(host, refused)
  const beforeRetry = commands.length
  const locked = await el(host, refused).boundingBox()
  await host.mouse.click(locked.x + locked.width / 2, locked.y + locked.height / 2)
  await host.keyboard.press('1')
  await frame(host)
  assert.equal(await host.locator('.rn-picker').count(), 0)
  assert.equal(commands.length, beforeRetry)
  await host.keyboard.press('p')
  await seen(host,'[data-runner=place][aria-pressed=true]')
  const set = await dispatch(host, () => host.keyboard.press('ArrowUp'))
  assert.deepEqual(set.entities.щит.position,{x:68,y:46})
  assert.equal(set.turns.current,'ира')
  await host.keyboard.press('Escape')
  await shot(host,'pause')
  await tool(host,'mode')
  await dispatch(host, () => tool(host, 'pause'))
  await host.keyboard.press('Escape')
  await absent(host,'[data-action=Сигнал]')
  await click(host,cell('62,49'))
  await seen(host,'[data-action=Манёвр]:disabled')
  await host.keyboard.press('1')
  assert.equal(await host.locator('.rn-picker').count(),0)
  console.log('Вмешательство · платный шаг вне хода, правило предмета вне состава, запрет повтора и расстановка')
  await seen(guest,'[data-action=Манёвр]:enabled')
  await guest.keyboard.press('1')
  await seen(guest, '.rn-picker')
  await tool(host,'room')
  await dispatch(host, () => click(host,'[data-assign=ира] button[type=button]'))
  await absent(guest, '.rn-picker')
  await absent(guest, '.rn-piece')
  await guest.keyboard.press('1')
  await guest.keyboard.press('w')
  assert.equal(await guest.locator('.rn-cell img,.rn-hero,[data-action],.rn-picker').count(),0)
  assert.doesNotMatch(await el(guest,'.np-runner').textContent(),/Калибратор|Дальняя антенна|8197/)
  await shot(guest,'revoke')
  console.log('Расстановка · Shift, режим ГМа, преграда и занятая позиция. Бой, пауза и отзыв прав.')
}

async function windows() {
  for (const [width, height] of [[1440,900],[1280,620],[1024,600],[860,600],[680,600],[390,844],[390,600]]) {
    await guest.setViewportSize({width,height})
    await frame(guest)
    await shot(guest, 'map-' + width + '-' + height)
    const result = await guest.evaluate(() => {
      const bad = [...document.querySelectorAll('.rn-menu,.rn-captionbar,.rn-toolbar,.rn-party,.rn-game')]
        .filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className)
      const board = document.querySelector('.rn-sea')
      return { bad, width:board.clientWidth, height:board.clientHeight, cells:document.querySelectorAll('.rn-cell').length }
    })
    assert.deepEqual(result.bad, [])
    assert.ok(result.width>300 && result.height>110 && result.cells<1500)
    console.log(width+'×'+height, result)
  }
  await guest.setViewportSize({ width: 1024, height: 600 })
  await frame(guest)
  await tool(guest, 'center')
}

const server = await serveRunner({ port:0, desktopPort:-1 })
try {
  if (shots) await mkdir(shots,{recursive:true})
  browser = await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true,
    args:['--disable-background-networking','--disable-sync','--no-default-browser-check','--no-first-run',
      '--disable-component-update','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']})
  const ctx = await browser.newContext({locale:'ru-RU',viewport:{width:1366,height:768},serviceWorkers:'block',
    deviceScaleFactor:Number(process.env.NP_DPR || 1)})
  await ctx.route(u => u.origin !== new URL(server.url).origin, route => route.abort())
  ctx.setDefaultTimeout(16000)
  ctx.on('page', page => {
    page.on('pageerror', e => errors.push(e.message))
    let latestArt = -1
    page.on('response', r => {
      // TLS can send a newer image manifest while the old one is loading.
      // Only a superseded request is expected to retire (see web/server.js).
      if (r.url().endsWith('/api/image')) {
        const { art } = r.request().postDataJSON()
        if (r.ok()) latestArt = Math.max(latestArt, art)
        if (r.status() === 410) {
          retiredImages.push(() => assert.ok(Number.isSafeInteger(art) && art < latestArt,
            'No newer image arrived after HTTP 410 · ' + art + ' → ' + latestArt))
          return
        }
      }
      if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
    })
    page.on('request', r => {
      if (r.url().endsWith('/api/dispatch')) commands.push(r.postDataJSON().kind)
      if (page === guest && r.url().endsWith('/api/check')) checked.push(r.postDataJSON())
    })
  })
  if (process.argv.includes('--camera')) {
    await cameraCampaign(ctx,server.url)
    await narrowCamera(ctx,server.url,false)
    await narrowCamera(ctx,server.url,true)
  } else if (process.argv.includes('--room')) {
    await setup(ctx, server.url)
    await privateCheck()
    await privateReplies()
  } else {
    await setup(ctx, server.url)
    await windows()
    await areaPreview()
    await mapNotes()
    await bindings()
    await directions()
    await delayedCheck()
    await movement()
    await follow()
    if (atlas) await linkedMaps()
    await privateCheck()
    await privateReplies()
    await placement()
  }
  for (const verify of retiredImages) verify()
  if (retiredImages.length) console.log('Запросы сменившихся портретов ·', retiredImages.length)
  assert.deepEqual(errors, [])
  console.log('NP Runner · большой стол OK')
} catch(error) {
  console.error('Ошибка проверки', errors, commands)
  for (const page of [host, guest]) if (page && !page.isClosed())
    console.error('Окно', await page.locator('.rn-dialog-title,dialog[open] h2').allTextContents())
  if (host && !host.isClosed()) await shot(host,'host-failure').catch(()=>{})
  if (guest && !guest.isClosed()) await shot(guest,'guest-failure').catch(()=>{})
  throw error
} finally {
  await browser?.close()
  await server.close()
}
