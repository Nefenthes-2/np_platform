import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../desktop/examples.js'
import { library } from '../desktop/catalog.js'
import { page, home } from '../desktop/protocol.js'
import { withinEarshot } from '../desktop/sound.js'
import { createSession } from '../packages/engine/index.js'
import { mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildProject, decodeSave, encodeSave, exportProject, decodeProject } from '../packages/project/index.js'

test('Каждая запись полки открывается как проект. Сборка, карта и все начальные позиции доступны после переноса', async t => {
  const dir = await mkdtemp(join(tmpdir(),'NP-library-'))
  const files = []
  t.after(async () => {
    for(const file of files) await unlink(file)
    await rmdir(dir)
  })
  const keys = new Set(library.map(s=>s.key))
  assert.equal(keys.size,library.length)
  for (const {key,cover} of library) {
    const source = await example(key)
    const build = buildProject(source)
    const file = join(dir,files.length + '.npprj')
    await exportProject(file,source)
    files.push(file)
    const opened = buildProject(decodeProject(await readFile(file),'import.npprj'))
    assert.equal(opened.id,build.id,key)
    const room = createSession(opened,{seed:27})
    const first = room.view('gm')
    assert.deepEqual(first.roster,opened.scene.participants,key)
    for (const id of opened.scene.map?.pieces ?? []) {
      const field = opened.scene.map.presence?.[id]
      const entity = first.entities[id]
      assert.ok(entity, key + '/' + id)
      if (field && entity.fields[field] === false) assert.equal(entity.position, undefined, id)
      else assert.ok(entity.position, id)
    }
    const art = await page({url:new URL('../examples/art/'+cover,home).href,method:'GET'})
    assert.equal(art.status,200,key)
    assert.ok((await art.arrayBuffer()).byteLength > 50)
    const saved = decodeSave(encodeSave(build,room.save()),opened)
    const restored = createSession(opened,{state:saved}).view('gm')
    assert.deepEqual(restored.entities,first.entities)
  }
})

async function desk(seed) {
  const build = buildProject(await example('parcel'))
  let session = createSession(build,{seed}), counter = 0
  function send(user, body, allow=true) {
    const { sessionId,revision } = session.view(user)
    const old = !allow && session.save()
    const result = session.dispatch(user,{sessionId,revision,requestId:++counter,...body})
    assert.equal(result.ok,allow,JSON.stringify(body)+' '+ (result.message || ''))
    if (!allow) assert.deepEqual(session.save(),old)
    return result.view
  }
  const assign = () => send('gm',{kind:'assign',actor:'ira',player:'p'})
  assign()
  return {
    assign,
    current: () => session.view('p'),
    action: (action,args={},ok=true) => send('p',{kind:'action',actor:'ira',action,args},ok),
    go: (x,y=4) => send('p',{kind:'route',actor:'ira',action:'Идти',args:{x,y}}),
    restore() {
      const file = encodeSave(build,session.save())
      session = createSession(build,{state:decodeSave(file,build)})
    },
  }
}

test('Две карты с независимой разведкой. В комнате выдачи игрок не видит сейф, на складе не достаёт до мастера',async()=>{
  const { current,restore,assign,action,go } = await desk(123)
  const start = current()
  assert.equal(start.map.board.id,'yard')
  assert.equal(start.map.tiles.length,9)
  assert.equal(start.entities.safe,undefined)
  assert.equal(start.entities.door,undefined)
  assert.deepEqual(withinEarshot(start).map(l=>l.id),['postman'])
  action('Подпись',{имя:'Гроза'})
  action('Проводник')
  action('Техника')
  action('Начать',{},false)
  action('Техника')
  action('Начать')
  action('Заново',{},false)
  action('Взять',{цель:'safe'},false)
  go(8)
  const near = go(9)
  assert.deepEqual(withinEarshot(near),[])
  const depot = action('Перейти',{цель:'gate'})
  assert.equal(depot.map.board.label,'Склад')
  assert.equal(depot.map.tiles.length,7)
  assert.equal(depot.entities.postman,undefined)
  assert.equal(depot.entities.gate,undefined)
  assert.equal(depot.entities.safe,undefined)
  go(4,5)
  go(7,5)
  const carrying = action('Взять',{цель:'safe'})
  assert.equal(carrying.entities.ira.fields.везу,true)
  restore()
  assert.equal(current().entities.ira,undefined)
  assign()
  assert.equal(current().entities.ira.fields.позывной,'Гроза')
  assert.deepEqual(current().map,carrying.map)
  action('Сдать',{цель:'postman'},false)
  go(4,5)
  go(2,4)
  const yard = action('Перейти',{цель:'door'})
  assert.deepEqual(yard.map,near.map)
  assert.equal(yard.entities.safe,undefined)
  assert.equal(yard.entities.ira.fields.везу,true)
  go(4)
  go(3)
  const done=action('Сдать',{цель:'postman'})
  assert.equal(done.entities.ira.fields.марки,12)
  restore()
  assign()
  action('Сдать',{цель:'postman'},false)
  assert.equal(current().entities.ira.fields.марки,12)
})

test('Ученик меняет выбор до выхода. Механик открывает замок без штрафа за неудачу',async()=>{
  const {go,action} = await desk(9)
  action('Проводник')
  action('Наблюдение')
  action('Заново')
  const pick = action('Механик').entities.ira.fields
  assert.deepEqual([pick.свободно,pick.зрение,pick.слесарь],[2,3,3])
  action('Техника')
  action('Техника')
  action('Начать')
  go(6)
  go(9)
  action('Перейти',{цель:'gate'})
  go(4,5)
  go(7,5)
  const opened = action('Взять',{цель:'safe'}).entities.ira.fields
  assert.equal(opened.везу,true)
  assert.equal(opened.попытки,0)
})
