// Real browser controls against a local source tree or the extracted Web distribution.
// node tools/travel/browser.mjs [--web=dir] [--shots=dir] [--party] [--lobby] [--practice] [--fight]
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { setTimeout as wait } from 'node:timers/promises'

const { values } = parseArgs({ options: {
  web: { type: 'string' }, shots: { type: 'string' },
  practice: { type: 'boolean' }, party: { type: 'boolean' }, fight: { type: 'boolean' }, lobby: { type: 'boolean' },
  grouping: { type: 'boolean' },
} })
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const moduleAt = path => import(values.web ? pathToFileURL(resolve(values.web, path)) : new URL('../../' + path, import.meta.url))
const { serveRunner } = await moduleAt('web/server.js')
const { gameController } = await moduleAt('desktop/game.js')
const { example } = await moduleAt('desktop/examples.js')
const browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : {}) })
const errors = []
const actors = ['p1', 'p2', 'p3', 'p4', 'p5']
const cell = (x,y) => '[data-cell="' + x + ',' + y + '"]'
const actor = id => '[data-actor="' + id + '"]'
const tool = id => '[data-runner="' + id + '"]'
const visible = (p,selector) => p.locator(selector).first().waitFor({ state: 'visible' })

async function openPage() {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, locale: 'ru-RU' })
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => { if (!r.ok() && r.status() >= 400) errors.push(new URL(r.url()).pathname + ' ' + r.status()) })
  page.setDefaultTimeout(7500)
  return page
}

async function shot(page, id, targets) {
  if (!values.shots) return
  await page.mouse.move(2, 2)
  await wait(300)
  const rects = []
  for (const selector of targets) {
    const rect = await page.locator(selector).first().boundingBox()
    assert.ok(rect && rect.x >= 0 && rect.x + rect.width <= 1367 && rect.y >= 0 && rect.y + rect.height <= 769, selector)
    rects.push(rect)
  }
  await mkdir(values.shots, { recursive: true })
  await page.screenshot({ path: join(values.shots, id + '.jpg'), quality: 91 })
  await writeFile(join(values.shots,id + '.json'), JSON.stringify(rects))
}

async function rendered(page, revision) {
  await page.waitForFunction(n => document.querySelector('.rn-footer')?.title?.match(/\d+$/)?.[0] === String(n), revision)
  await page.locator('.rn-game[aria-busy="true"]').waitFor({ state: 'hidden' })
}

async function issue(page, run, waitForPaint = true) {
  const [response] = await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/dispatch')), run()])
  const { result, status } = await response.json()
  assert.ok(result.ok && !result.duplicate, JSON.stringify(result))
  if (waitForPaint) await rendered(page, status.view.revision)
  return status.view
}

async function drag(page, from, to) {
  const center = async selector => {
    const box = await page.locator(selector).boundingBox()
    return [box.x + box.width/2, box.y + box.height/2]
  }
  await page.mouse.move(...await center(from))
  await page.mouse.down()
  await page.mouse.move(...await center(to), { steps: 12 })
  await page.mouse.up()
}

async function practice() {
  const server = await serveRunner({ port: 0 })
  const p = await openPage()
  const key = name => issue(p,() => p.keyboard.press(name))
  try {
    await p.goto(server.url)
    const story = '[data-story="travel-five"]'
    await p.locator(story).click()
    await p.locator('#scene-art').evaluate(image => image.decode())
    const training = '[data-operation="practice"]'
    await shot(p,'library',[story,training])
    await p.locator('[data-operation="guide"]').click()
    await visible(p,'#guide[open]')
    assert.equal(await p.locator('#guide li').count(),5)
    await p.keyboard.press('Escape')
    const [opening] = await Promise.all([p.waitForResponse(r => r.url().endsWith('/api/practice')), p.locator(training).click()])
    const { status } = await opening.json()
    assert.ok(status.practice)
    for (const id of actors) assert.ok(status.view.entities[id].controlled)
    await rendered(p,status.view.revision)
    assert.equal(await p.locator(tool('endTurn')).count(),0)
    await p.locator(actor('p1')).click()
    await shot(p,'start',[actor('p1'),cell(2,2),cell(2,4)])
    const v1 = await key('ArrowDown')
    assert.deepEqual(v1.entities.p1.position,{ x:2, y:3 })
    await shot(p,'through',[cell(2,3),cell(2,4)])
    const v2 = await key('ArrowDown')
    assert.deepEqual(v2.entities.p1.position,{ x:2, y:4 })
    assert.deepEqual(v2.entities.p2.position,{ x:2, y:4 })
    assert.equal(v2.entities.p1.fields.steps,2)
    assert.equal(v2.entities.p1.fields.energy,998)
    assert.deepEqual(v2.map.stacks,[{ x:2, y:4, ids:['p2','p1'] }])
    await visible(p,cell(2,4)+':focus')
    assert.equal(await p.locator(cell(2,4)+' .rn-stack-size').innerText(),'2')
    await shot(p,'select',[cell(2,4),cell(3,4),actor('p2')])
    await p.locator(cell(2,4)).click()
    await visible(p,'.rn-stack-list')
    assert.deepEqual(await p.locator('[data-stack-actor]').evaluateAll(list => list.map(b => b.dataset.stackActor)),['p1','p2'])
    await shot(p,'stack',['[data-stack-actor="p2"]'])
    await p.locator('[data-stack-actor="p2"]').click()
    await visible(p,actor('p2') + '.rn-mark')
    const v3 = await key('ArrowRight')
    assert.deepEqual(v3.entities.p2.position,{ x:3, y:4 })
    assert.equal(v3.entities.p1.fields.steps,2)
    assert.equal(v3.map.stacks,undefined)
    assert.equal(await p.locator('[data-stack-size]').count(),0)
    await shot(p,'pick',[actor('p2'),cell(3,4),cell(6,4)])
    const confirm = tool('confirm') + ':enabled'
    await drag(p,cell(3,4),cell(6,4))
    await visible(p,confirm)
    await shot(p,'route',[cell(6,4),confirm])
    await p.keyboard.press('Escape')
    await rendered(p,v3.revision)
    await drag(p,cell(3,4),cell(6,4))
    await visible(p,confirm)
    const v4 = await issue(p, () => p.locator(confirm).click())
    assert.equal(v4.revision,v3.revision + 1)
    assert.deepEqual(v4.entities.p2.position,{ x:6,y:4 })
    assert.equal(v4.entities.p2.fields.energy,996)
    assert.equal(v4.entities.p2.fields.steps,4)
    await shot(p,'arrived',[cell(6,4),tool('journal')])
    for (const e of v4.journal) assert.equal(e.travel,true)
    await p.locator(tool('journal')).first().click()
    await visible(p,'.rn-journal .rn-travel-run')
    assert.equal(await p.locator('.rn-entries .rn-travel-run').count(),1)
    assert.equal(await p.locator('.rn-entries .rn-log-row').count(),1)
    const toggle = '.rn-journal [data-travel-start]'
    await visible(p,toggle)
    assert.equal(await p.locator(toggle).getAttribute('aria-expanded'),'false')
    await shot(p,'journal',[toggle])
    await p.locator(toggle).click()
    assert.equal(await p.locator('.rn-travel-history .rn-log-row').count(),4)
    await shot(p,'history',[toggle,'.rn-travel-history .rn-log-row'])
    await p.keyboard.press('Escape')
    await rendered(p,v4.revision)
    console.log('Practice: five heroes, shared square, pick lower hero, drag/cancel/confirm and four journal records OK')
  } finally { await p.context().close(); await server.close() }
}

async function grouping() {
  const server = await serveRunner({ port:0 })
  const p = await openPage()
  try {
    await p.goto(server.url)
    await p.locator('[data-story="travel-five"]').click()
    await p.locator('[data-operation="practice"]').click()
    await p.locator(actor('p1')).click()
    const confirm = tool('confirm') + ':enabled'
    await shot(p, 'group-start', [cell(2,2),cell(2,4)])
    await drag(p, cell(2,2), cell(2,4))
    await visible(p, confirm)
    assert.match(await p.locator('.rn-preview').innerText(), /Вместе/)
    await shot(p, 'group-drag', [cell(2,4),confirm])
    const first = await issue(p, () => p.locator(confirm).click())
    assert.deepEqual(first.map.stacks, [{ x:2, y:4, ids:['p2','p1'] }])
    await shot(p, 'group-next', [actor('p3'),cell(2,6),cell(2,4)])
    await p.locator(actor('p3')).click()
    await issue(p, () => p.keyboard.press('ArrowUp'))
    const before = await issue(p, () => p.keyboard.press('ArrowUp'))
    assert.deepEqual(before.map.stacks, [{ x:2, y:4, ids:['p2','p1','p3'] }])
    await visible(p,cell(2,4)+':focus')
    assert.equal(await p.locator(cell(2,4)+' .rn-stack-size').innerText(), '3')
    await shot(p, 'group-three', [cell(2,4),tool('mode')])
    await p.locator(tool('mode')).first().click()
    await shot(p, 'group-mode', ['[data-mode-id="Fight"]'])
    await p.locator('[data-mode-id="Fight"]').click()
    await visible(p, tool('confirmMode'))
    assert.match(await p.locator('.rn-dialog').innerText(), /без платы/)
    await shot(p, 'group-confirm', [tool('confirmMode')])
    const next = await issue(p, () => p.locator(tool('confirmMode')).click())
    assert.equal(next.revision, before.revision + 1)
    assert.equal(next.mode.id, 'Fight')
    assert.equal(next.map.stacks, undefined)
    assert.equal(next.turns.current, 'p1')
    for (const [id,x,y] of [['p1',2,3],['p2',2,4],['p3',3,4]]) {
      assert.deepEqual(next.entities[id].position, {x,y})
      for (const name of ['steps','energy']) assert.equal(next.entities[id].fields[name], before.entities[id].fields[name])
      await visible(p, cell(x,y)+'.rn-piece')
    }
    assert.equal(await p.locator('.rn-stack-size').count(),0)
    await shot(p, 'group-fight', [cell(2,4),cell(2,3),cell(3,4),tool('endTurn')])
    console.log('Three travellers by drag and keys, confirmed combat formation without extra steps or costs OK')
  } finally { await p.context().close(); await server.close() }
}

async function fight() {
  const server = await serveRunner({ port:0 })
  const p = await openPage()
  try {
    await p.goto(server.url)
    await p.locator('[data-story="travel-five"]').click()
    const [opening] = await Promise.all([p.waitForResponse(r => r.url().endsWith('/api/practice')),
      p.locator('[data-operation="practice"]').click()])
    const { status } = await opening.json()
    await rendered(p,status.view.revision)
    await p.locator(actor('p1')).click()
    const issued = []
    p.on('request',req => {
      if (req.url().endsWith('/api/dispatch')) issued.push(req.postDataJSON())
    })
    const finish = tool('endTurn') + ':enabled'
    await p.keyboard.down('ArrowRight')
    try {
      await p.locator(finish).waitFor({ state: 'visible', timeout: 20000 })
      await wait(550)
    } finally { await p.keyboard.up('ArrowRight') }
    assert.equal(issued.length,31,'Holding the arrow should stop on the mode boundary')
    await rendered(p,status.view.revision+31)
    assert.deepEqual(issued.at(-1).args,{ x:33,y:2 })
    await shot(p,'fight',[finish,tool('bindings')])
    await p.keyboard.press('ArrowRight')
    const aim = tool('confirm') + ':enabled'
    await visible(p,aim)
    await shot(p,'aim',[cell(33,2),cell(34,2),aim])
    await p.keyboard.press('Escape')
    await visible(p,finish)
    assert.equal(issued.length,31,'An unconfirmed combat step changed the world')
    const next = await issue(p, () => p.keyboard.press('t'))
    assert.equal(next.turns.current,'p2')
    assert.equal(next.mode.id,'Fight')
    await p.keyboard.press('k')
    const bind = '[data-bind="endTurn"]'
    await p.locator(bind).scrollIntoViewIfNeeded()
    assert.match(await p.locator(bind).textContent(),/T/)
    await p.locator(bind).click()
    await p.keyboard.press('f')
    await shot(p,'hotkey',[bind,tool('saveKeys')])
    await p.locator(tool('saveKeys')).click()
    await p.keyboard.press('t')
    await wait(200)
    assert.equal(issued.length,32,'The old binding still ended a turn')
    const third = await issue(p, () => p.keyboard.press('f'))
    assert.equal(third.turns.current,'p3')
    assert.equal(third.revision,status.view.revision+33)
    console.log('31 cells into Fight, stop on the boundary, T for the first turn and remapped F for the second OK')
  } finally { await p.context().close(); await server.close() }
}

async function party() {
  const gm = gameController()
  const clients = [], password = randomUUID()
  let service
  try {
    gm.play(await example('travel-five'))
    const { endpoint: { port } } = await gm.table.host({ host:'127.0.0.1', port:0, name:'Ведущий', password })
    service = await serveRunner({ desktopPort:port, port:0, returnWindowMs:800 })
    const view = () => gm.table.status().view
    for (const id of actors) {
      const p = await openPage()
      const results = []
      clients.push({ p,id,results })
      await p.goto(service.url + '?join=' + port)
      assert.deepEqual(errors, [], 'Browser modules must load before sign-in')
      await p.locator('.rn-overlay input[name="name"]').fill('Игрок ' + id[1])
      await p.locator('.rn-overlay input[name="password"]').fill(password)
      const [login] = await Promise.all([p.waitForResponse(r => r.url().endsWith('/api/join')),p.locator(tool('join')).first().click()])
      const { status } = await login.json()
      assert.equal(status.view.role,'player')
      assert.ok(gm.table.dispatch({ kind:'assign',actor:id,player:status.me }).ok)
      await p.locator(actor(id)+'.rn-mine').click()
      p.on('response',r => {
        if (r.url().endsWith('/api/dispatch')) results.push(r.json().then(({result}) => ({...result,cmd:r.request().postDataJSON()})))
      })
    }
    await Promise.all(clients.map(({p}) => rendered(p,5)))
    assert.equal(await clients[0].p.locator(actor('p5')).count(),0)
    await shot(clients[0].p,'guest',[actor('p1'),cell(2,2)])
    const deadline = Date.now()+10000
    try {
      await Promise.all(clients.map(({p}) => p.keyboard.down('ArrowRight')))
      for (;;) {
        const { entities } = view()
        if (actors.every(id => entities[id].fields.steps >= 5)) break
        assert.ok(Date.now()<deadline, 'Stalled after ' + actors.map(id => entities[id].fields.steps))
        await wait(15)
      }
    } finally { await Promise.all(clients.map(({p}) => p.keyboard.up('ArrowRight'))) }
    await wait(650)
    const end = view()
    assert.equal(end.mode.id,'Travel')
    await Promise.all(clients.map(({p}) => rendered(p,end.revision)))
    const counts = []
    for (const { p,id,results } of clients) {
      const rows = await Promise.all(results)
      const receipts = end.journal.filter(e => e.command.actor === id && e.kind === 'action')
      const e = end.entities[id]
      assert.equal(rows.length,receipts.length)
      assert.ok(rows.every(r => r.ok && !r.duplicate && r.cmd.actor === id), JSON.stringify(rows))
      assert.equal(new Set(rows.map(r => r.cmd.requestId)).size,rows.length)
      assert.equal(e.fields.steps,rows.length)
      assert.equal(e.fields.energy,1000 - rows.length)
      assert.deepEqual(e.position,{ x:2+rows.length, y:Number(id[1])*2 })
      await visible(p, cell(e.position.x,e.position.y)+'.rn-piece')
      await visible(p, actor(id)+'.rn-mine.rn-mark')
      counts.push(rows.length)
    }
    assert.equal(end.revision,5+counts.reduce((sum,n) => sum+n,0))
    assert.equal(view().revision,end.revision,'Movement continued after keyup')
    console.log('Five browser clients holding arrows, committed steps by player:',counts,'revision:',end.revision)
  } finally {
    await Promise.all(clients.map(({p}) => p.context().close()))
    try { await service?.close() } finally { gm.close() }
  }
}

// A GM and five players in the same browser profile. With six long-polls the
// local Web server must still accept joins, assignments and player commands.
async function lobby() {
  const temp = createServer().listen(0,'127.0.0.1')
  await once(temp,'listening')
  const port = String(temp.address().port)
  const closed = once(temp,'close')
  temp.close()
  await closed
  const service = await serveRunner({ port:0, returnWindowMs:800 })
  const gm = await openPage(), players = []
  const password = randomUUID()
  const name = '.rn-overlay input[name="name"]'
  const pass = '.rn-overlay input[name="password"]'
  const address = '.rn-overlay input[name="port"]'
  const story = '[data-story="travel-five"]', host = '[data-operation="play"]'
  const link = tool('invite')
  const assign = async (id, player) => {
    const row = '.rn-lobby [data-assign="' + id + '"]'
    const select = row+' select'
    await gm.locator(select).selectOption({label:player})
    const button = gm.locator(row).getByRole('button',{name:'Назначить',exact:true})
    if (id === 'p1') {
      await button.scrollIntoViewIfNeeded()
      await shot(gm,'assign',[select,row+' button[type="submit"]'])
    }
    const view = await issue(gm, () => button.click())
    return view.assignments[id]
  }
  try {
    gm.setDefaultTimeout(15000)
    await gm.goto(service.url)
    await gm.locator(story).click()
    await gm.locator('#scene-art').evaluate(image=>image.decode())
    await shot(gm,'for-gm',[story,host])
    await gm.locator(host).click()
    await visible(gm,tool('room'))
    await shot(gm,'room',[tool('room')])
    await gm.locator(tool('room')).first().click()
    await gm.locator(address).fill(port)
    await shot(gm,'password',[address,pass,tool('host')])
    await gm.locator(pass).fill(password)
    await gm.locator(tool('host')).click()
    await visible(gm, link)
    assert.equal(await gm.locator(link).getAttribute('href'),'/?join='+port)
    await shot(gm,'invite',[link])
    for (const id of actors) {
      const guestName = 'Гость ' + id[1]
      const opening = gm.context().waitForEvent('page', {timeout:10000})
      await gm.locator(link).click()
      const p = await opening
      p.setDefaultTimeout(15000)
      p.on('pageerror', e => errors.push(e.message))
      await p.locator(name).fill(guestName)
      if (id === 'p1') await shot(p,'join',[name,pass,tool('join')])
      await p.locator(pass).fill(password)
      const [login] = await Promise.all([p.waitForResponse(r => r.url().endsWith('/api/join')),p.locator(tool('join')).click()])
      const { status } = await login.json()
      assert.equal(status.view.role,'player')
      assert.equal(Object.keys(status.view.entities).length,0)
      await gm.bringToFront()
      assert.equal(await assign(id, guestName),status.me)
      await p.bringToFront()
      await p.locator(actor(id)+'.rn-mine').click()
      players.push({id,p})
    }
    await gm.bringToFront()
    await gm.keyboard.press('Escape')
    await Promise.all([gm,...players.map(v=>v.p)].map(p=>rendered(p,5)))
    const allPages = [gm, ...players.map(v => v.p)]
    const waves = []
    const ticks = new Map()
    for (const { p } of players) p.on('response', r => {
      const key = new URL(r.url()).pathname
      if (key === '/api/check' || key === '/api/dispatch') {
        const { requestStart, responseStart } = r.request().timing()
        if (requestStart < 0 || responseStart < requestStart) return
        if (!ticks.has(key)) ticks.set(key, [])
        ticks.get(key).push([requestStart, responseStart - requestStart])
      }
    })
    for (let wave = 1; wave <= 8; wave++) {
      const x = wave % 2 ? 3 : 2
      await wait(100)
      const start = Date.now()
      // The browser can coalesce intermediate paints while all five move.
      // Require each acknowledgment and verify the final revision on all six pages.
      const moves = await Promise.all(players.map(({p}) => issue(p, () =>
        p.keyboard.press(wave % 2 ? 'ArrowRight' : 'ArrowLeft'), false)))
      for (const [i,v] of moves.entries()) {
        assert.deepEqual(v.entities[actors[i]].position, {x, y:2+i*2})
        assert.equal(v.entities[actors[i]].fields.energy,1000-wave)
        assert.equal(v.entities[actors[i]].fields.steps,wave)
      }
      await Promise.all(allPages.map(p=>rendered(p,5+5*wave)))
      waves.push(Date.now()-start)
      for (const [i,{p,id}] of players.entries()) {
        await visible(gm,cell(x,2+i*2)+'.rn-piece')
        await visible(p,cell(x,2+i*2)+'.rn-piece.rn-mine')
        await visible(p,actor(id)+'.rn-mark')
      }
    }
    const stats = list => {
      const sorted = [...list].sort((a,b) => a-b)
      return ['ms', sorted.length, ...[.5,.95,1].map(q => Math.round(sorted[Math.ceil(sorted.length*q)-1]))]
    }
    console.log('Lobby: one profile, six tabs, private fog, 5 assignments and 40 steps OK')
    console.log('Waves', JSON.stringify(waves), 'samples / median / p95 / max', stats(waves))
    for (const [name,t] of ticks) console.log(name, 'to request', stats(t.map(v=>v[0])), 'to response', stats(t.map(v=>v[1])))
  } finally { await gm.context().close(); await service.close() }
}

try {
  const all = !values.party && !values.practice && !values.fight && !values.lobby && !values.grouping
  if (all || values.lobby) await lobby()
  if (all || values.party) await party()
  if (all || values.practice) await practice()
  if (all || values.grouping) await grouping()
  if (all || values.fight) await fight()
  assert.deepEqual(errors,[])
} finally { await browser.close() }
