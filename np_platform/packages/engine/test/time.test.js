import assert from 'node:assert/strict'
import test from 'node:test'
import { example } from '../../../desktop/examples.js'
import { buildProject, decodeSave, encodeSave } from '../../project/index.js'
import { createSession } from '../index.js'

async function workshop() {
  const d = await example('workshop')
  d.rules.types.Мастер.triggers = {
    Repair: { event:'repair', do:['self.энергия += 1'] },
    Batch: { event:'batch', do:['self.энергия *= 2'] },
  }
  d.campaign.scene.timers = [
    {id:'а',event:'repair',every:2,modes:['Travel']},
    {id:'а',event:'batch',every:3},
  ]
  d.campaign.scene.modes = { Fight:{flow:'turns',initiative:{field:'опыт'}} }
  return d
}

function play(build, options = {}) {
  let session = createSession(build, {seed: 51, ...options}), serial = 0
  function ask(command, who = 'gm', ok = true) {
    const {sessionId,revision} = session.view(who)
    const request = { sessionId,revision,requestId:++serial,...command }
    const before = !ok && session.save()
    const result = session.dispatch(who,request)
    assert.equal(result.ok,ok,result.message)
    if (!ok) assert.deepEqual(session.save(),before)
    return result
  }
  return {
    ask,
    gm: cmd => ask(cmd).view,
    view: (who='gm') => session.view(who),
    resume: () => {
      const data = decodeSave(encodeSave(build,session.save()),build)
      session = createSession(build,{state:data})
    },
    save: () => session.save(),
  }
}
const time = amount => ({kind:'time',amount})
const mode = mode => ({kind:'mode',mode})
const skill = (actor,value) => ({kind:'set',actor,field:'опыт',value})

test('Ускорение времени воспроизводит все границы. При совпадении сначала ремонт, потом выпуск партии', async () => {
  const build = buildProject(await workshop())
  const fast = play(build)
  const after = fast.gm(time(6))
  assert.equal(after.entities.а.fields.энергия,20)
  assert.deepEqual(after.journal.at(-1).receipts.map(r => [r.at,r.events[0].name]),[
    [2,'repair'],[3,'batch'],[4,'repair'],[6,'repair'],[6,'batch'],
  ])
  const manual = play(build)
  for (let i=0;i<6;i++) {
    if (i===4) manual.resume()
    manual.gm(time(1))
  }
  assert.deepEqual(manual.save().world,fast.save().world)
  fast.resume()
  assert.equal(fast.view().time,6)
  assert.equal(fast.view('guest').timers,undefined)
  assert.deepEqual(fast.view('guest').journal,[])
  assert.equal(fast.ask(time(5),'guest',false).code,'FORBIDDEN')
})

test('Во время боя отложенные срабатывания мастерской не накапливаются. Пауза и слишком большой шаг не меняют мир', async () => {
  const {gm,ask,resume} = play(buildProject(await workshop()))
  gm({kind:'pause',paused:true})
  assert.equal(ask(time(3),'gm',false).code,'PAUSED')
  gm({kind:'pause',paused:false})
  gm(mode('Fight'))
  assert.equal(gm(time(5)).entities.а.fields.энергия,6)
  gm(mode('Travel'))
  assert.equal(gm(time(1)).entities.а.fields.энергия,14)
  resume()
  assert.equal(ask(time(86400),'gm',false).code,'TIME')
  assert.equal(gm(time(1)).time,7)
})

test('Сбой позднего обработчика откатывает и первый бросок, и часы, и журнал', async () => {
  const data = await workshop()
  const t = data.rules.types.Мастер.triggers
  t.Repair.do = ["self.энергия += roll('d6')"]
  t.Batch.do = Array(8).fill('self.энергия -= 1')
  const build = buildProject(data)
  const slow = play(build,{maxSteps:5})
  assert.equal(slow.ask(time(3),'gm',false).code,'LIMIT')
  slow.gm(time(2))
  const fresh = play(build)
  fresh.gm(time(2))
  assert.deepEqual(slow.save().world,fresh.save().world)
})

test('Инициатива фиксируется на входе. После загрузки новый рейтинг действует только в следующей встрече', async () => {
  const data = await workshop()
  const build = buildProject(data)
  const {gm,resume,view,save} = play(build)
  assert.deepEqual(gm(mode('Fight')).turns.order,['б','а'])
  assert.deepEqual(save().journal[0].initiative,[5,7])
  assert.equal(view('guest').journal.length,0)
  gm(skill('а',10))
  resume()
  assert.equal(view().turns.current,'б')
  assert.equal(gm({kind:'endTurn',actor:'б'}).turns.current,'а')
  gm(mode('Travel'))
  assert.deepEqual(gm(mode('Fight')).turns.order,['а','б'])
  const broken = save()
  delete broken.journal.at(-1).initiative
  assert.throws(()=>createSession(build,{state:broken}),/инициатив/)
  resume()
  assert.equal(view().turns.current,'а')
})

test('Меньший результат первым, равные сохраняют порядок состава, первый раунд восстанавливается после расхода', async () => {
  const data = await workshop()
  data.campaign.scene.mode = 'Fight'
  data.campaign.scene.modes.Fight.initiative.descending = false
  const {gm,resume,view,save} = play(buildProject(data))
  assert.deepEqual(save().opening,[5,7])
  gm(skill('а',9))
  resume()
  assert.deepEqual(view().turns.order,['а','б'])
  gm(mode('Travel'))
  assert.deepEqual(gm(mode('Fight')).turns.order,['б','а'])
  gm(mode('Travel'))
  gm(skill('б',9))
  assert.deepEqual(gm(mode('Fight')).turns.order,['а','б'])
})
