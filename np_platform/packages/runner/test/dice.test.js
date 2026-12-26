import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { gameController } from '../../../desktop/game.js'
import { example } from '../../../desktop/examples.js'
import { createRunnerService } from '../index.js'

async function until(condition) {
  const end = Date.now() + 5000
  while (!condition()) {
    if (Date.now() >= end) throw Error('Сообщение не пришло в общий чат')
    await wait(10)
  }
}

async function room(t) {
  const gm = gameController()
  t.after(() => gm.close())
  gm.play(await example('barfight'), { seed:175 })
  const password = 'room-for-chat'
  const { endpoint } = await gm.table.host({ host:'127.0.0.1', port:0, name:'Ведущий', password })
  async function guest(name) {
    const client = createRunnerService()
    t.after(() => client.close())
    await client.join({ ...endpoint, name, password })
    return client
  }
  return { gm:gm.table, guest }
}

test('бросок участника приходит одинаковым всем и не расходует боевой бросок, ход или очки', async t => {
  const { gm, guest } = await room(t)
  const a = await guest('Кира'), b = await guest('Марк')
  const state = gm.save()
  await a.sendChat('/roll 2d6 + 3')
  await until(() => b.status().chat.length === 1)
  const first = gm.status().chat[0]
  assert.deepEqual(a.status().chat[0],first)
  assert.deepEqual(b.status().chat[0],first)
  assert.equal(first.from,a.status().me)
  assert.equal(first.roll.formula,'2d6+3')
  assert.equal(first.roll.values.length,2)
  assert.ok(first.roll.values.every(x=>Number.isInteger(x) && x>=1 && x<=6))
  assert.equal(first.roll.total,first.roll.values[0]+first.roll.values[1]+3)
  await a.sendChat('2d6+3 → 15')
  assert.equal(gm.status().chat.at(-1).roll,undefined)
  await assert.rejects(a.sendChat('/roll 2d'),/бросок/)
  await assert.rejects(a.sendChat({ roll:first.roll }))
  assert.equal(gm.status().chat.length,2)
  assert.deepEqual(gm.save(),state)
})

test('личное сообщение видят только ведущий и выбранный игрок, включая историю при повторном входе', async t => {
  const { gm, guest } = await room(t)
  const first = await guest('Кира')
  const target = await guest('Кира Речная')
  await assert.rejects(first.sendChat('/w Кира Речная тропа'),/ведущий/)
  await assert.rejects(gm.sendChat('/w Кира Речная секрет'),/кавычки/)
  await assert.rejects(gm.sendChat('/w Никто секрет'),/нет в комнате/)
  for (const typo of ['/w"Кира Речная" секрет','/wКира секрет','/whisper Кира секрет'])
    await assert.rejects(gm.sendChat(typo),/не отправлено/)
  assert.equal(gm.status().chat.length,0)
  await gm.sendChat('/w "Кира Речная" Тайный ход')
  await gm.sendChat('Все в сборе')
  await until(()=>target.status().chat.length === 2 && first.status().chat.length)
  assert.equal(target.status().chat[0].text,'Тайный ход')
  assert.equal(target.status().chat[0].whisper.id,target.status().me)
  assert.equal(gm.status().chat[0].whisper.id,target.status().me)
  assert.deepEqual(first.status().chat.map(e=>e.text),['Все в сборе'])
  target.leave()
  await until(()=>gm.status().members.length === 2)
  const other = await guest('Кира Речная')
  assert.deepEqual(other.status().chat.map(e=>e.text),['Все в сборе'])
})

test('одиночный стол поддерживает тот же формат ручного броска', async t => {
  const gm = gameController()
  t.after(()=>gm.close())
  gm.play(await example('lighthouse'))
  await gm.table.sendChat('/roll D20-1')
  const { roll } = gm.table.status().chat[0]
  assert.equal(roll.formula,'1d20-1')
  assert.equal(roll.total,roll.values[0]-1)
  assert.ok(roll.total>=0 && roll.total<=19)
  assert.equal(gm.dirty,false)
})
