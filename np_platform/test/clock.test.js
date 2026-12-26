import assert from 'node:assert/strict'
import test from 'node:test'
import { gameTime } from '../packages/runner/ui/clock.js'

function simulated(advance) {
  let timer, enabled = true
  const changes = []
  const clock = gameTime({
    advance,
    available: () => enabled,
    change: s => changes.push(s),
    schedule(tick, ms) {
      assert.equal(timer, undefined, 'At most one pending step')
      timer = { tick, ms }
      return timer
    },
    cancel(pending) {
      assert.equal(pending,timer)
      timer = undefined
    },
  })
  return {
    clock, changes,
    allow(value) { enabled = value },
    queued: () => timer?.ms,
    tick() {
      const current = timer
      timer = undefined
      return current.tick()
    },
  }
}

test('Игровые часы ждут закрытия формы. Пропущенные деления не накапливаются', async () => {
  let time = 0
  const t = simulated(() => { time++; return {ok:true} })
  t.clock.start(5)
  assert.equal(t.queued(),5000)
  t.allow(false)
  await t.tick()
  await t.tick()
  assert.equal(time,0)
  t.allow(true)
  await t.tick()
  assert.equal(time,1)
  t.clock.stop()
  assert.equal(t.queued(),undefined)
  assert.deepEqual(t.changes,[5,null])
})

test('Остановка и новая партия при задержке ответа не заводят второй таймер', async () => {
  let reply
  const t = simulated(() => new Promise(resolve => { reply = resolve }))
  t.clock.start(1)
  const pending = t.tick()
  assert.equal(t.queued(),undefined)
  t.clock.stop()
  t.clock.start(10)
  reply({ok:false,code:'RULE'})
  await pending
  assert.equal(t.queued(),10000)
  assert.equal(t.clock.seconds,10)
  t.clock.stop()
})

test('Приоритет у команды игрока. Ошибка правила останавливает автоматические часы', async () => {
  const results = [{ok:false,code:'STALE'}, {ok:true}, {ok:false,code:'LIMIT'}]
  const t = simulated(() => results.shift())
  t.clock.start(1)
  await t.tick()
  assert.equal(t.queued(),1000)
  await t.tick()
  await t.tick()
  assert.equal(t.queued(),undefined)
  assert.deepEqual(t.changes,[1,null])
})
