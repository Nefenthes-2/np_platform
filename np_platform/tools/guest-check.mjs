// Two independent roles. The fixture controls the host, every player action uses the page.
import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'
import { gameController } from '../desktop/game.js'
import { example } from '../desktop/examples.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const { serveRunner } = await import(process.env.NP_WEB_DIR
  ? pathToFileURL(resolve(process.env.NP_WEB_DIR, 'web/server.js')).href : '../web/server.js')
const output = process.env.NP_SCREENSHOTS
const errors = [], checks = [], result = {}
const host = gameController()
const password = 'guest-test-private'
let browser, service, page
function send(cmd) {
  const answer = host.table.dispatch(cmd)
  assert.ok(answer.ok,answer.message)
}
const select = s => page.locator(s).first()
const click = s => select(s).click()
const shown = s => select(s).waitFor({state:'visible'})
const tool = name => click('[data-runner="' + name + '"]')
const cell = pos => '[data-cell="' + pos + '"]'
const confirm = '[data-runner=confirm]'
const step = '[data-action="Шаг"]'
const reply = method => page.waitForResponse(r => r.url() === service.url + 'api/' + method)
const text = (selector,expected) => page.waitForFunction(([s,t]) =>
  document.querySelector(s)?.innerText.includes(t),[selector,expected])
async function shot(name) {
  if (output) await page.screenshot({path:join(output,'guest-' + name + '.png')})
}
async function complete() {
  const response = reply('dispatch')
  await tool('confirm')
  const packet = await (await response).json()
  assert.equal(packet.result?.ok,true,packet.result?.message ?? packet.error)
  assert.equal(packet.status.view.role,'player')
  assert.doesNotMatch(JSON.stringify(packet), /запасная линза|записка|receipts|seed|guest-test-private/)
  return packet.status.view
}

function addSupportAction(src) {
  src.rules.types.Стажёр = { extends: 'Техник' }
  src.rules.types.Техник.actions.Позвать = {
    params: { помощники:'Set<Стажёр>' }, when:'count(помощники) > 0',
    do: [{ for_each:'помощники', as:'друг', do:['друг.подготовка += 1'] }],
  }
  src.rules.types.Техник.actions.Сводка = {
    params: { выбор:'Set<Техник>?' }, when:'выбор == null || count(выбор) > 0',
    do: ["log('Сводка готова')"],
  }
  src.rules.types.Техник.actions.Поддержать = {
    params: { команда:'Set<Техник>' }, when:'count(команда) == 2',
    do: [{ for_each:'команда', as:'друг', do:['друг.подготовка += 1'] }],
  }
  // A third technician can be selected and then hidden by the host.
  const { entities, ui, scene } = src.campaign
  entities.helper = { type:'Стажёр', fields:{x:0, y:0}, relations:{станция:'station'} }
  entities.station.relations.объекты.push('helper')
  ui.entities.helper = { label:'Дежурный техник' }
  scene.map.pieces.push('helper')
}

async function supportTwo(player) {
  send({kind:'hide',actor:'helper',hidden:true})
  send({ kind:'assign',actor:'ira',player })
  const member = id => '[data-target-member="'+id+'"]'
  const chosen = id => member(id)+'[aria-pressed=true]'
  const action = '[data-action="Поддержать"]'
  await shown('[data-action="Позвать"]:enabled')
  await click('[data-action="Позвать"]')
  await text('[data-target-group="помощники"]', 'Нет видимых целей')
  await text('.rn-preview','Список целей обновится автоматически')
  assert.equal(await page.locator('.rn-picker textarea, [data-target-member]').count(),0)
  assert.doesNotMatch(await page.locator('.rn-picker').innerText(), /Дежурный техник|helper|Выберите цели|расстояние/)
  assert.doesNotMatch(await page.locator('.rn-captionbar').innerText(), /Выберите цели/)
  await shown(confirm+':disabled')
  await shot('group-empty')
  send({kind:'hide',actor:'helper',hidden:false})
  await shown(member('helper'))
  await text('.rn-picker', 'Выберите цели на карте')
  assert.doesNotMatch(await page.locator('.rn-picker').innerText(), /Нет видимых целей|обновится автоматически/)
  await click(member('helper'))
  await shown(confirm+':enabled')
  await click('[data-clear-group="помощники"]')
  await shown(confirm+':disabled')
  await page.keyboard.press('Escape')
  await page.locator('.rn-picker').waitFor({ state:'detached' })
  await click('[data-action="Сводка"]')
  const none = '[data-null-group="выбор"]'
  await shown(none+'[aria-pressed=true]')
  await shown(confirm+':enabled')
  await click(none)
  await shown(confirm+':disabled')
  await click(member('ira'))
  await shown(confirm+':enabled')
  await click(none)
  await shown(none+'[aria-pressed=true]')
  await shown(member('ira')+'[aria-pressed=false]')
  await click(member('lev'))
  await shown(none+'[aria-pressed=false]')
  await shown(chosen('lev'))
  await page.keyboard.press('Escape')
  await page.locator('.rn-picker').waitFor({ state:'detached' })
  await shown(action+':enabled')
  await click(action)
  await shown(member('lev'))
  assert.equal(await page.locator('.rn-picker textarea').count(),0)
  assert.equal(await page.locator('[data-target-member]').count(),3)
  await click(cell('0,1'))
  await shown(chosen('ira'))
  await shown(confirm+':disabled')
  await click('[data-actor="lev"]')
  await shown(chosen('lev'))
  assert.equal(await select(member('lev')).getAttribute('data-target-order'), '2')
  await shown(confirm+':enabled')
  await click(member('lev'))
  await shown(confirm+':disabled')
  await click(cell('0,0'))
  await shown(chosen('helper'))
  await shown(confirm+':enabled')
  const before = host.table.status().view.revision
  send({kind:'hide',actor:'helper',hidden:true})
  await select(member('helper')).waitFor({state:'detached'})
  await text('.rn-preview','больше недоступна')
  await shown(confirm+':disabled')
  assert.equal(host.table.status().view.revision,before+1)
  await shown(chosen('ira'))
  await click(cell('3,1'))
  await shown(confirm+':enabled')
  await shown(chosen('lev'))
  await click(member('ira'))
  await click(member('ira'))
  await shown(confirm+':enabled')
  assert.equal(await select(member('lev')).getAttribute('data-target-order'), '1')
  assert.equal(await select(member('ira')).getAttribute('data-target-order'), '2')
  const caption = select('.rn-shortcut'+action+' .rn-short-label')
  assert.ok(await caption.evaluate(node => node.offsetHeight < 23), 'Поддержать должно помещаться в строку')
  await shot('group')
  const request = page.waitForRequest(r => r.url().endsWith('/api/dispatch'))
  const view = await complete()
  assert.deepEqual((await request).postDataJSON().args.команда, ['lev','ira'])
  assert.equal(view.entities.ira.fields.подготовка,3)
  assert.equal(view.entities.lev.fields.подготовка,3)
  assert.equal(view.entities.helper,undefined)
  assert.equal(host.table.status().view.entities.helper.fields.подготовка,2)
  assert.equal(host.table.status().view.revision,before+2)
  assert.deepEqual(errors,[])
  console.log('Empty group without exposing IDs, group reset, re-selection, ordered targets via tile, portrait and list, single dispatch passed.')
}

async function playLighthouse(player, invite) {
  await shot('waiting')
  send({kind:'pool',participants:['lev']})
  await tool('room')
  await shown('[data-request=lev]')
  assert.equal(await page.locator('[data-request=ira]').count(),0)
  const asking = reply('dispatch')
  await click('[data-request=lev]')
  assert.ok((await (await asking).json()).result.ok)
  assert.equal(host.table.status().view.assignments.lev,undefined)
  assert.equal(host.table.status().requests[0].actor,'lev')
  await page.keyboard.press('Escape')
  send({kind:'assign',actor:'lev',player})
  await shown('.rn-sheet[data-actor-id=lev]')
  await shot('waiting-turn')
  assert.equal(await page.locator(step+':enabled').count(),0)
  send({kind:'assign',actor:'ira',player})
  await shown('.rn-sheet[data-actor-id=ira]')
  await shown(step+':enabled')
  await text('.rn-toolbar','Ваш ход')
  await shot('my-turn')
  await click('[data-tab=library]')
  await shown('[data-operation=resume]')
  // Exceed this test server’s reload window. A real navigation used to disconnect the player.
  await pause(950)
  assert.equal(page.url(),invite)
  assert.ok(host.table.status().members.some(m => m.id === player && m.online))
  await click('[data-operation=resume]')
  await shown(step+':enabled')
  result.seatRetained = true
  const tile = await select(cell('1,1')).elementHandle()
  const count = checks.length
  await click(step)
  await click(cell('1,1'))
  await shown(confirm+':enabled')
  result.directChecks = checks.slice(count)
  assert.ok(result.directChecks.length <= 2 && result.directChecks.includes('cells'))
  const check = reply('check')
  send({kind:'time',amount:3})
  await check
  await shown(confirm+':enabled')
  assert.equal(await tile.evaluate(el=>el.isConnected),true)
  await text('.rn-preview','1, 1')
  result.stableCell = true
  await shot('after-clock')
  const beforeDice = host.table.status().view.revision
  await tool('dice')
  await click('[data-die=d20]')
  await select('[name=notation]').fill('2d6 + 3')
  await tool('roll')
  await shown('.rn-message[data-roll="2d6+3"]')
  const rolled = host.table.status().chat.at(-1).roll
  await text('.rn-total',String(rolled.total))
  assert.equal(rolled.values.length,2)
  await host.table.sendChat('/w Кира Смотри под лестницей.')
  await text('.rn-message[data-whisper]','Лично вам')
  assert.equal(host.table.status().view.revision,beforeDice)
  await shot('roll')
  await tool('chat')
  await shown(confirm+':enabled')
  await complete()
  await text('[data-actor=ira]','2 / 4')
  send({kind:'mode',mode:'Travel'})
  await shown('[data-mode=Travel]')
  result.steps = []
  for (const pos of ['0,1','0,0','1,0','1,1','0,1','0,0','1,0','1,1']) {
    await click(cell(pos))
    await shown(confirm+':enabled')
    const view = await complete()
    const {x,y} = view.entities.ira.position
    assert.equal([x,y].join(','),pos)
    assert.equal(view.entities.ira.fields.силы, 4, 'В Travel каждый шаг возвращает силы Ире')
    result.steps.push({pos,remaining:view.entities.ira.fields.силы})
  }
  await click(cell('1,0'))
  await shown(confirm+':enabled')
  const rev = host.table.status().view.revision
  send({kind:'assign',actor:'ira',player:null})
  await select(confirm).waitFor({state:'hidden'})
  assert.equal(host.table.status().view.revision,rev+1)
  await shot('revoked')
  await click('[data-tab=library]')
  await click('[data-operation=leave]')
  await click('#replace [value=cancel]')
  await shown('[data-operation=resume]')
  await click('[data-operation=leave]')
  await click('#replace [value=agree]')
  await page.waitForURL(service.url)
  await shown('[data-operation=practice]')
  assert.ok(!host.table.status().members.some(m=>m.id===player && m.online))
  assert.deepEqual(errors,[])
  console.log('Lobby, request and approval, two heroes, stable selection, 8 Travel steps, revoke and leave OK.',result.directChecks)
  if (output) await writeFile(join(output,'guest-run.json'),JSON.stringify(result,null,2))
}

try {
  const groups = process.argv.includes('--targets')
  if (output) await mkdir(output,{recursive:true})
  const src = await example('lighthouse',(name,buf)=>({ name, mime:'image/png', data:buf.toString('base64') }),
    new URL('../web/portraits/',import.meta.url))
  if (groups) addSupportAction(src)
  host.play(src,{seed:7})
  const { endpoint:{port} } = await host.table.host({ host:'127.0.0.1',name:'Дежурный',password,port:0 })
  service = await serveRunner({desktopPort:port,returnWindowMs:800})
  browser = await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true})
  page = await browser.newPage({locale:'ru-RU',viewport:{width:1024,height:600}})
  page.setDefaultTimeout(7500)
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', r => { if (r.url().endsWith('/api/check')) checks.push(r.postDataJSON().kind) })
  const invite = service.url+'?join='+port
  await page.goto(invite)
  await shown('[data-runner=join]')
  await select('.rn-overlay input[name="name"]').fill('Кира')
  await select('.rn-overlay input[name="password"]').fill(password)
  const joining = reply('join')
  await tool('join')
  const { status } = await (await joining).json()
  const player = status.me
  assert.equal(status.view.role,'player')
  await text('.rn-toolbar','назначен')
  if (groups) await supportTwo(player)
  else await playLighthouse(player, invite)
} catch(e) {
  if (page) {
    await shot('error')
    console.error((await page.locator('body').innerText()).slice(-900),errors,checks.slice(0,12))
  }
  throw e
} finally {
  await browser?.close()
  await service?.close()
  host.close()
}
