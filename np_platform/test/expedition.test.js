import assert from 'node:assert/strict'
import test from 'node:test'
import { example } from '../desktop/examples.js'
import { buildProject, decodeSave, encodeSave } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'
import { rowArguments } from '../packages/runner/ui/sheets.js'
import { expeditionMap, stops } from '../tools/expedition-map.js'

const action = (action, target, actor = 'ira') => ({
  kind: 'action', actor, action, args: target ? { цель: target } : {},
})
const route = (x, y = 47, actor = 'ira') => ({ kind: 'route', action: 'Идти', actor, args: { x, y } })
const assign = (actor, player) => ({ kind: 'assign', actor, player })
const selected = (v, id = 'ira') => v.entities[id].fields
const panel = (v, key, id = 'ira') => v.entities[id].panels?.find(p => p.id === key)
const visible = v => v.map.fog.rows.join('').split('2').length - 1

async function table(seed = 123, edit) {
  const source = await example('expedition')
  edit?.(source)
  const build = buildProject(source)
  let session = createSession(build, { seed }), serial = 0
  function command(name, cmd) {
    const { sessionId, revision } = session.view(name)
    return { sessionId, revision, requestId: 'trip-' + (++serial), ...cmd }
  }
  function perform(name, cmd, allowed = true) {
    const before = !allowed && session.save()
    const result = session.dispatch(name, command(name, cmd))
    assert.equal(result.ok, allowed, JSON.stringify(cmd) + ' ' + (result.message ?? ''))
    if (!allowed) assert.deepEqual(session.save(), before)
    return result.view
  }
  function preview(name, cmd) {
    const before = session.save()
    const result = session.check(name, command(name, cmd))
    assert.deepEqual(session.save(), before)
    return result
  }
  function resume() {
    const data = encodeSave(build, session.save())
    session = createSession(build, { state: decodeSave(data, build) })
    return data
  }
  const gm = cmd => perform('gm', cmd)
  gm(assign('ira','a'))
  gm(assign('lev','b'))
  return {
    build, gm, preview, resume, view: id => session.view(id),
    a: (cmd, ok) => perform('a',cmd,ok), b: (cmd, ok) => perform('b',cmd,ok),
  }
}

test('Два игрока исследуют разную местность и передают предмет вместе с обзором', async () => {
  const { a, b, gm, view, resume } = await table()
  const p = view('a')
  assert.equal(p.entities.sentinel,undefined)
  assert.equal(p.entities.shield,undefined)
  assert.equal(p.entities.world.fields.земля,undefined)
  assert.deepEqual(panel(p,'gear').rows.filter(r => r.item).map(r => r.item), ['scope','sabre'])
  const equip = p.entities.ira.actions.find(a => a.name === 'Надеть')
  assert.deepEqual(rowArguments(equip,'scope'),{цель:'scope'})
  const looking = a(action('Надеть','scope'))
  assert.equal(selected(looking).зрение,12)
  assert.ok(visible(looking) > visible(p))
  const transfer = a(action('Отдать','scope'))
  assert.equal(selected(transfer).зрение,8)
  assert.equal(transfer.entities.scope,undefined)
  assert.equal(visible(transfer),visible(p))
  assert.ok(transfer.map.fog.rows.some(row => row.includes('1')))
  assert.equal(transfer.entities.ira.fields.надето,null)
  a(action('Надеть','scope'),false)
  const other = b(action('Надеть','scope','lev'))
  assert.equal(selected(other,'lev').зрение,11)
  assert.deepEqual(selected(other,'lev').вещи,['shield','glass','scope'])
  const before = other.map.fog.rows
  resume()
  assert.equal(view('b').entities.scope,undefined)
  assert.equal(visible(view('a')),0)
  gm(assign('lev','b'))
  assert.equal(selected(view('b'),'lev').надето,'scope')
  assert.deepEqual(view('b').map.fog.rows,before)
  gm(assign('lev',null))
  b(action('Снять','scope','lev'),false)
  assert.equal(visible(view('b')),0)
})

test('У заставы говорит один. Возврат к торговле, общая казна и награда за заказ сохраняются', async () => {
  const { a, b, view, gm, resume } = await table()
  const talk = a(action('Заговорить'))
  assert.ok(panel(talk,'post').rows.some(r=>r.actions.includes('Согласие')))
  assert.ok(!panel(view('b'),'post','lev').rows.some(r=>r.actions.includes('Согласие')))
  b(action('Согласие',null,'lev'),false)
  a(route(16))
  const join = b(action('Заговорить',null,'lev'))
  assert.equal(selected(join,'lev').говорит,true)
  b(action('Согласие',null,'lev'))
  const paid = b(action('Грамота',null,'lev'))
  assert.equal(selected(paid,'lev').совместнаяКасса,4)
  assert.equal(selected(paid,'lev').цена,3)
  const buy = b(action('Купить',null,'lev'))
  assert.equal(selected(buy,'lev').кошелёк,5)
  assert.equal(selected(buy,'lev').фляги,2)
  assert.equal(selected(buy,'lev').остаток,5)
  const sale = b(action('Продать',null,'lev'))
  assert.equal(selected(sale,'lev').кошелёк,6)
  assert.equal(selected(sale,'lev').остаток,6)
  b(action('Грамота',null,'lev'),false)
  a(route(18))
  const chest = a(action('Открыть','chest'))
  assert.ok(selected(chest).кошелёк <= 16)
  a(action('Открыть','chest'),false)
  assert.equal(a(route(25)).mode.id,'Travel')
  a(route(32))
  a(action('Зажечь','tower'))
  resume()
  gm(assign('ira','a'))
  gm(assign('lev','b'))
  const back = a(action('Домой'))
  assert.equal(back.entities.ira.position.x,12)
  const prize = b(action('Сдать',null,'lev'))
  assert.equal(selected(prize,'lev').совместнаяКасса,18)
  a(action('Сдать'),false)
  assert.equal(selected(view('a')).очки,2)
  a(action('Сила'))
  a(action('Зоркость'))
  a(action('Сила'),false)
  assert.equal(selected(view('a')).очки,0)
  assert.equal(selected(view('a')).опыт,10)
  assert.equal(selected(view('b'),'lev').опыт,10)
})

test('Без грамоты мост прерывает маршрут. Восстановление после удара не раскрывает бой удалённому игроку', async () => {
  const { a, b, view, gm, resume, preview } = await table()
  a(action('Заговорить'))
  a(action('Согласие'))
  a(route(18))
  const plan = preview('a',route(25))
  assert.ok(plan.ok)
  assert.deepEqual(plan.path.at(-1), {x:21,y:47})
  const start = a(route(25))
  assert.equal(start.mode.id,'Fight')
  assert.equal(selected(start).силы, selected(start).запас)
  assert.equal(start.entities.sentinel.fields.щит,14)
  assert.equal(view('b').entities.sentinel,undefined)
  const hit = action('Сбить','sentinel')
  const after = a(hit)
  assert.ok(after.entities.sentinel.fields.щит > 0)
  assert.equal(selected(after).силы,4)
  assert.ok(!view('b').journal.some(e=>e.action==='Сбить'))
  b(action('Сбить','sentinel','lev'),false)
  a({kind:'mode',mode:'Travel',actor:'ira'},false)
  resume()
  gm(assign('ira','a'))
  assert.deepEqual(view('a').entities.sentinel.fields,after.entities.sentinel.fields)
  const win = a(hit)
  assert.equal(win.entities.sentinel.fields.щит,0)
  assert.equal(selected(win).доверие,-1)
  assert.equal(selected(win).силы, 2)
  const travel = a({kind:'mode',mode:'Travel',actor:'ira'})
  assert.equal(selected(travel).силы, 2)
  const beyond = a(route(27))
  assert.equal(beyond.mode.id,'Travel')
  assert.equal(selected(beyond).силы, selected(beyond).запас)
  assert.equal(selected(beyond).здоровье, selected(win).здоровье)
  a(route(32))
  assert.equal(selected(a(action('Зажечь','tower'))).башня,true)
  a(action('Домой'))
  assert.equal(selected(a(action('Сдать'))).совместнаяКасса,24)
})

test('У Иры не хватает силы для щита. Подгонка и бонус сабли при ранении видны до экипировки', async () => {
  const { a, b, gm, view, resume } = await table()
  b(action('Отдать','shield','lev'))
  const first = view('a')
  assert.equal(first.entities.shield.fields.допуск,'Недостаточно силы')
  assert.equal(first.entities.shield.fields.разницаАтаки,-2)
  a(action('Надеть','shield'),false)
  const altered = a(action('Баланс','shield'))
  assert.equal(altered.entities.shield.fields.минимум,3)
  assert.equal(selected(altered).кошелёк,6)
  a(action('Баланс','shield'),false)
  const shield = a(action('Надеть','shield'))
  assert.equal(selected(shield).атака,4)
  gm({kind:'set',actor:'ira',field:'здоровье',value:11})
  const comparison = view('a').entities.sabre.fields.разницаАтаки
  assert.equal(comparison,4)
  assert.equal(selected(a(action('Надеть','sabre'))).атака,selected(shield).атака + comparison)
  resume()
  gm(assign('ira','a'))
  assert.equal(view('a').entities.shield.fields.минимум,3)
  const healed = a(action('Перевязка'))
  assert.equal(selected(healed).атака,6)
  assert.equal(selected(healed).фляги,0)
  assert.ok(!panel(healed,'gear').rows.some(r=>r.actions.includes('Перевязка')))
  a(action('Перевязка'),false)
})

test('Размен сохраняет сдачу, а кости переводят ровно одну монету между игроком и лавкой', async () => {
  const { a, view, resume, gm } = await table()
  const sealed = selected(a(action('Свернуть')))
  assert.equal(sealed.марки,1)
  assert.equal(sealed.кошелёк,3)
  a(action('Свернуть'),false)
  const change = selected(a(action('Размен')))
  assert.equal(change.марки,0)
  assert.equal(change.кошелёк,8)
  const balance = () => selected(view('a')).кошелёк + view('gm').entities.ranger.fields.выручка
  const total = balance()
  for (const [command, low] of [['Мало',true],['Много',false]]) {
    const cash = selected(view('a')).кошелёк
    const result = selected(a(action(command)))
    assert.equal(result.кошелёк - cash, (result.грань <= 3) === low ? 1 : -1)
    assert.equal(balance(),total)
    resume()
    gm(assign('ira','a'))
    assert.equal(selected(view('a')).грань,result.грань)
    assert.equal(balance(),total)
  }
  gm({kind:'set',actor:'ira',field:'кошелёк',value:0})
  a(action('Мало'),false)
})

test('Травник открывается за опыт. Только пройденные клетки восстанавливают сбор', async () => {
  const { a, view, gm, resume, preview } = await table()
  a(action('Травник'),false)
  gm({kind:'set', actor:'ira', field:'опыт', value:10})
  a(action('Травник'))
  a(action('Травник'),false)
  a(action('Сбор'),false)
  a(route(16))
  a(route(16,50))
  const before = selected(view('a')).травы
  const trip = selected(a(action('Сбор')))
  assert.equal(trip.травы,before+2)
  assert.equal(trip.доСбора,6)
  const planned = preview('a',route(19,50))
  assert.ok(planned.ok)
  // The cheap detour takes five steps and costs seven. Moving directly costs nine.
  assert.equal(planned.path.length,5)
  assert.equal(planned.costs[0].amount,7)
  assert.equal(selected(view('a')).доСбора,6)
  a(action('Сбор'),false)
  const arrived = selected(a(route(19,50)))
  assert.equal(arrived.расход - trip.расход, 7)
  assert.equal(arrived.силы, arrived.запас)
  resume()
  gm(assign('ira','a'))
  assert.equal(selected(view('a')).доСбора,6 - planned.path.length)
  a(route(16,50))
  assert.equal(selected(a(action('Сбор'))).доСбора,6)
})

test('Ведущий меняет ветку без раскрытия своей подсказки и без повторной выдачи опыта', async () => {
  const { a, gm, view, resume } = await table()
  a(action('Заговорить'))
  a(action('Согласие'))
  assert.ok(panel(view('gm'),'director'))
  assert.equal(panel(view('a'),'director'),undefined)
  assert.doesNotMatch(JSON.stringify(view('a')), /Поручиться|ЗакрытьЗаказ|Другая группа/)
  a(action('Поручиться'),false)
  a(action('ЗакрытьЗаказ'),false)
  gm(action('Поручиться'))
  const passed = gm(action('ЗакрытьЗаказ'))
  assert.equal(passed.entities.tower.fields.горит,true)
  assert.equal(panel(passed,'director'),undefined)
  resume()
  gm(assign('ira','a'))
  assert.equal(selected(view('a')).опыт,5)
  assert.equal(selected(a(action('Сдать'))).опыт,10)
  a(action('Сдать'),false)
})

test('У моста. Оклик без грамоты начинает бой. С грамотой можно идти дальше. Первый удар меняет репутацию', async () => {
  for (const [command, permit] of [['Окликнуть', false], ['Вызов', false], ['Окликнуть', true]]) {
    const { a, preview, gm, resume, view } = await table(9)
    a(action('Заговорить'))
    a(action('Согласие'))
    if (permit) a(action('Грамота'))
    const shore = a(route(19))
    const cmd = action(command, 'sentinel')
    assert.ok(panel(shore, 'path').rows.some(r => r.actions.includes(command)))
    assert.equal(shore.mode.id, 'Travel')
    assert.ok(preview('a', cmd).ok)
    const result = a(cmd)
    assert.equal(result.mode.id, permit ? 'Travel' : 'Fight')
    assert.equal(result.revision, shore.revision + 1)
    assert.equal(selected(result).доверие, permit ? 1 : command === 'Вызов' ? -1 : 0)
    assert.equal(result.entities.world.fields.тревога, undefined)
    if (command === 'Вызов') assert.ok(result.entities.sentinel.fields.щит < 14)
    else assert.equal(result.entities.sentinel.fields.щит, 14)
    if (!permit) assert.equal(result.turns.current, 'ira')
    const receipts = view('gm').journal.at(-1).receipts
    assert.equal(receipts.flatMap(r => r.rolls).length, Number(command === 'Вызов'))
    resume()
    gm(assign('ira','a'))
    assert.deepEqual(view('a').turns, result.turns)
    a(cmd, false)
    if (permit) assert.equal(a(route(22)).mode.id,'Travel')
    else {
      const advance = a({kind:'route',actor:'ira',action:'Манёвр',args:{x:21,y:47}})
      assert.equal(advance.turns.current,'ira')
      const attack = a(action('Сбить','sentinel'))
      assert.ok(attack.entities.sentinel.fields.щит < result.entities.sentinel.fields.щит)
    }
  }
})

test('После нападения дозорный выходит на свободную клетку. До этого его нельзя выбрать даже по ID', async () => {
  for (const move of [false, true]) {
    const { a, b, preview, gm, resume, view } = await table(9)
    a(action('Заговорить'))
    a(action('Согласие'))
    if (move) gm({ kind: 'place', actor: 'chest', x: 24, y: 46 })
    a(route(19))
    const fight = a(action('Вызов', 'sentinel'))
    assert.equal(fight.entities.watch, undefined)
    assert.equal(view('gm').entities.watch.position, undefined)
    assert.equal(view('a').map.tiles[46][24], 2)
    a({ kind:'route', actor:'ira', action:'Манёвр', args:{x:21, y:47} })
    const reserve = action('Сбить', 'watch')
    assert.equal(preview('a', reserve).ok, false)
    a(reserve, false)
    a(action('Сбить', 'sentinel'))
    resume()
    gm(assign('ira','a'))
    gm(assign('lev','b'))
    assert.equal(view('a').entities.watch, undefined)
    const entrance = a(action('Сбить', 'sentinel'))
    assert.deepEqual(entrance.entities.watch.position, { x: 24, y: move ? 48 : 46 })
    assert.equal(entrance.entities.watch.fields.щит, 6)
    assert.equal(entrance.modes.length, 0)
    assert.equal(view('b').entities.watch, undefined)
    assert.doesNotMatch(JSON.stringify(view('b')), /"watch"|второй дозорный/i)
    resume()
    gm(assign('ira','a'))
    gm(assign('lev','b'))
    assert.deepEqual(view('a').entities.watch, entrance.entities.watch)
    a({kind:'endTurn',actor:'ira'})
    b({kind:'endTurn',actor:'lev'})
    const end = a(reserve)
    assert.equal(end.entities.watch.fields.щит,0)
    assert.equal(selected(end).трофеи,2)
    a(reserve, false)
    assert.equal(a({kind:'mode',mode:'Travel',actor:'ira'}).mode.id,'Travel')
  }
})

test('Зона события не зависит от цены шага. Две разведки маршрута не запускают помеху', async () => {
  const { b, preview, view, resume, gm } = await table(123, source => {
    // Автор добавляет ровно одну клетку события на обычном тракте.
    source.campaign.entities.world.fields.опасность[48][13] = 100
  })
  b(action('Надеть', 'glass', 'lev'))
  const step = route(13, 48, 'lev')
  const cost = view('b').map.tiles[48][13]
  assert.equal(cost, 1)
  assert.ok(preview('b', step).ok)
  assert.ok(preview('b', step).ok)
  assert.equal(selected(view('b'), 'lev').помеха, 0)
  assert.equal(view('b').entities.world.fields.опасность, undefined)
  assert.equal(selected(view('b'), 'lev').шансПомехи, undefined)
  const result = b(step)
  assert.equal(selected(result, 'lev').помеха, 3)
  assert.equal(selected(result, 'lev').расход, cost)
  assert.equal(selected(result, 'lev').силы, selected(result, 'lev').запас)
  resume()
  gm(assign('lev','b'))
  assert.equal(selected(view('b'), 'lev').помеха, 3)
  assert.equal(selected(b(route(14,48,'lev')), 'lev').помеха, 2)
  assert.deepEqual(gm({kind:'time',amount:5}).journal.at(-1).receipts[0].rolls, [])
})

test('У помехи визира есть место, вероятность и интервал. Снятие предмета исключает дальнейший риск', async () => {
  const { b, gm, view, resume } = await table(123)
  const watch = () => gm({kind:'time',amount:5}).journal.at(-1).receipts.at(0)
  b(action('Надеть','glass','lev'))
  assert.deepEqual(watch().rolls,[])
  gm({kind:'place',actor:'lev',x:16,y:50})
  assert.equal(watch().rolls[0].total,79)
  resume()
  gm(assign('lev','b'))
  assert.equal(watch().rolls[0].total,18)
  const impaired = view('b')
  assert.equal(selected(impaired,'lev').зрение,8)
  assert.equal(selected(impaired,'lev').помеха,3)
  assert.equal(impaired.timers,undefined)
  const healed = b(action('Перевязка',null,'lev'))
  assert.equal(selected(healed,'lev').зрение,10)
  assert.equal(selected(healed,'lev').фляги,0)
  b(action('Снять','glass','lev'))
  assert.deepEqual(watch().rolls,[])
  assert.equal(selected(view('b'),'lev').помеха,0)
})

test('Открытая крышка не гарантирует добычу, редкий бросок не превышает запас тайника',async () => {
  for (const [seed,coins,grass] of [[1,0,1],[4,3,0],[160,0,0],[198,8,0]]) {
    const {a,view,preview} = await table(seed)
    a(route(18))
    const search = action('Открыть','chest')
    const before = selected(view('a')).кошелёк
    assert.ok(preview('a',search).ok)
    const result = a(search)
    assert.equal(selected(result).кошелёк,before+coins)
    assert.equal(selected(result).травы,grass)
    assert.equal(selected(result).трофеи,Number(coins>0))
    assert.equal(Object.hasOwn(result.entities.chest.fields, 'цена'), false)
    assert.ok(selected(result).монетыТайника <= view('gm').entities.chest.fields.цена)
    a(search,false)
  }
})

test('Свет даёт две клетки обзора только несущему фонарь, а выключение сохраняет остаток масла',async () => {
  const {a,view,resume,gm,preview}=await table()
  gm({kind:'set',actor:'ira',field:'здоровье',value:17})
  gm({kind:'set',actor:'ira',field:'силы',value:0})
  const lit = a(action('Фонарь'))
  assert.equal(selected(lit).зрение,10)
  assert.equal(selected(lit).силы,0)
  assert.equal(selected(view('b'),'lev').зрение,7)
  const step = {kind:'action',actor:'ira',action:'Идти',args:{x:13,y:47}}
  assert.deepEqual(preview('a',step).costs, [{id:'ira',field:'силы',amount:1}])
  const first = selected(a(step))
  assert.deepEqual([first.силы,first.топливо,first.здоровье,first.шаги], [6,3,17,1])
  const walk = a(route(14))
  assert.equal(selected(walk).топливо,2)
  assert.equal(selected(walk).силы,6)
  a(action('Погасить'))
  assert.equal(selected(a(route(13))).топливо,2)
  a(action('Фонарь'))
  resume()
  gm(assign('ira','a'))
  const dark = a(route(15))
  assert.equal(selected(dark).топливо,0)
  assert.equal(selected(dark).силы,6)
  assert.equal(selected(dark).здоровье,17)
  assert.equal(selected(dark).свет,false)
  assert.equal(selected(dark).зрение,8)
  a(action('Фонарь'),false)
  const filled = a(action('Масло'))
  assert.equal(selected(filled).топливо,4)
  assert.equal(selected(filled).кошелёк,7)
})

test('Переход по болоту проходит один раз даже после нескольких проверок и загрузки', async () => {
  const { a, view, preview, resume, gm } = await table()
  a(action('Надеть','scope'))
  a(route(16))
  const toReeds = route(16,50)
  const one = preview('a',toReeds)
  assert.ok(one.ok)
  assert.deepEqual(preview('a',toReeds),one)
  assert.equal(selected(view('a')).травы,0)
  a(toReeds)
  resume()
  gm(assign('ira','a'))
  for (let n=0;n<16 && selected(view('a')).травы<2;n++) a(route(n%2?16:17,50))
  const collected = selected(view('a')).травы
  assert.ok(collected>=2)
  const brew = a(action('Сварить'))
  assert.equal(selected(brew).травы,collected-2)
  assert.equal(selected(brew).фляги,2)
  a(action('Перевязка'),false)
})

// The itinerary names only junctions a cartographer would put on a map.
// Every actual step is chosen using the current player's visible terrain.
function walkTo(view, play, x, y) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const { entities, map } = view('a')
    const start = entities.ira.position
    if (start.x === x && start.y === y) return
    const blocked = new Set(Object.values(entities).filter(e=>e.position)
      .map(e=>e.position.x + ',' + e.position.y))
    const path = [start]
    const score = p => Math.abs(x - p.x) + Math.abs(y - p.y)
    let best = start
    for (const cell of path) {
      for (const [dx,dy] of [[0,1],[0,-1],[-1,0],[1,0]]) {
        const p = { x:cell.x + dx, y:cell.y + dy }
        const key = p.x + ',' + p.y
        if (!map.tiles[p.y]?.[p.x] || blocked.has(key) || map.fog.rows[p.y][p.x] !== '2') continue
        path.push(p)
        blocked.add(key)
        if (score(p) < score(best)) best = p
      }
    }
    assert.notEqual(best,start,'Дорога прервалась на ' + JSON.stringify({start,x,y}))
    const after = play(route(best.x,best.y))
    assert.deepEqual(after.entities.ira.position,best)
    assert.equal(after.mode.id,'Travel')
  }
  assert.fail('Не удалось дойти до ' + x + ',' + y)
}

test('Дороги связывают все четыре вехи с заставой, игрок доходит до каждой и заканчивает разведку', async () => {
  const { a, gm, view, resume, build } = await table()
  const {landscape,costs} = expeditionMap()
  assert.equal(landscape.rows.length,96)
  assert.equal(landscape.rows[0].length,128)
  assert.deepEqual(landscape, build.scene.map.landscape)
  assert.deepEqual(costs, build.script.entities.world.fields.земля)
  a(action('Заговорить'))
  a(action('Согласие'))
  a(action('Грамота'))
  a(action('Надеть','scope'))
  const itinerary = {
    north: [[12,24],[26,24],[47,14],[64,14]],
    ruin: [[77,21],[88,21],[105,32],[109,32]],
    coast: [[111,38],[111,73],[101,73],[98,78]],
    reed: [[80,73],[61,73],[48,79],[39,79]],
  }
  for(const [id,,x,y] of stops) {
    for (const [i,j] of itinerary[id]) walkTo(view,a,i,j)
    walkTo(view,a,x,y+1)
    a(action('Отметить',id))
    a(action('Отметить',id),false)
  }
  resume()
  gm(assign('ira','a'))
  assert.equal(selected(view('a')).разведано,4)
  assert.equal(selected(view('a')).опыт,20)
  assert.equal(selected(view('a')).совместнаяКасса,16)
})
