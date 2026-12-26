import test from 'node:test'
import assert from 'node:assert/strict'
import { actionArea, insideArea, boardLeader, scaleLimits, gridOffset, scrollFor, followScroll, viewport, cellWindow, sight, tileInfo, legendOf } from '../ui/camera.js'
import { actionKey, assignKey, defaults, keyLabel, profileKey, profileName, ownerOf, readKeys, writeKeys, directions, stepRepeater, higherCost } from '../ui/bindings.js'

test('Большая карта — камера сохраняет точку под мышью и отсекает заэкранные клетки', () => {
  for (const [width, height] of [[320, 150], [680, 284], [1012, 632], [1700, 980], [3400, 2000]]) {
    const area = { width, height, left: 0, top: 0 }
    const limits = scaleLimits(128, 96, area)
    assert.ok(limits.initial >= 24 && limits.initial <= limits.max)
    for (const size of [limits.min, limits.initial, limits.max]) {
      const point = { x: 65.345, y: 47.125 }
      const mouse = { x: width * .32, y: height * .71 }
      const offset = gridOffset(area, 128, 96, size)
      const scroll = scrollFor(area, 128, 96, size, point, mouse)
      assert.ok(Math.abs((mouse.x + scroll.left - offset.x) / size - point.x) <= .51 / size)
      assert.ok(Math.abs((mouse.y + scroll.top - offset.y) / size - point.y) <= .51 / size)
      const rect = viewport({ ...area, ...scroll }, 128, 96, size)
      const { x0, x1, y0, y1 } = cellWindow(rect, 128, 96)
      assert.ok(x0 <= point.x && x1 > point.x && y0 <= point.y && y1 > point.y)
      assert.ok((x1 - x0) * (y1 - y0) < 2250)
      for (const x of [0,128]) for (const y of [0,96]) {
        const pos = scrollFor(area, 128, 96, size, { x, y })
        const edge = viewport({ ...area, ...pos }, 128, 96, size)
        assert.equal(x ? edge.right : edge.left, x)
        assert.equal(y ? edge.bottom : edge.top, y)
      }
    }
  }
})

test('Миниатюрная карта центрируется, камера на краях не уходит за поле', () => {
  const box = { width: 820, height: 520, left: 0, top: 0 }
  assert.deepEqual(gridOffset(box, 5, 3, 100), { x: 160, y: 110 })
  assert.deepEqual(scrollFor(box, 5, 3, 100, { x: 99, y: -8 }), { left: 0, top: 0 })
  assert.deepEqual(viewport(box, 5, 3, 100), { left: 0, top: 0, right: 5, bottom: 3 })
})

test('Туман скрывает рельеф, подписи и фигуры, разведанная местность не запоминает портрет', () => {
  const secret = { label: 'Закрытый персонаж', portrait: 'Скрытый портрет' }
  const map = { tiles: [[null, 2, 0, 1, 1]], fog: { rows: ['01220'] },
    landscape: { rows: [' AfpA'], legend: {
      A: { label: 'Берег', kind: 'sand', color: '#bBaAaa' },
      f: { label: 'Завал', kind: 'rock' },
      p: { label: 'Переправа', kind: 'bridge', color: 'url(about:blank)' },
    } } }
  const legend = legendOf(map)
  for (const x of [0, 1, 4]) {
    const item = tileInfo(map, legend, x, 0, secret)
    assert.doesNotMatch(JSON.stringify(item), /персонаж|портрет/)
    if (x === 1) {
      assert.match(item.label, /Берег.*Вне поля/)
      assert.equal(item.surface.color, '#bBaAaa')
    } else {
      assert.equal(item.light, 0)
      assert.equal(item.cost, null)
      assert.equal(item.surface, undefined)
    }
  }
  assert.match(tileInfo(map, legend, 2, 0).label, /Завал.*Непроходимо/)
  assert.equal(tileInfo(map, legend, 3, 0, secret).entity, secret)
  assert.match(legend.get('p').color, /^#[0-9a-f]{6}$/u)
  assert.equal(sight({ tiles: [[0]] }, 0, 0), 2)
  assert.equal(sight(map, 1, 1), 0)
})

test('Клавиши RU/EN независимы для ролей, конфликт меняет обе команды только по согласию', () => {
  const values = new Map()
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
  const player = defaults('player')
  assert.equal(player.place, undefined)
  assert.equal(keyLabel(player.north), '↑')
  assert.deepEqual(directions[ownerOf(player, 'ArrowRight')], [1, 0])
  assert.equal(assignKey(player, 'west', 'KeyQ'), null)
  assert.equal(assignKey(player, 'south', 'KeyQ'), 'west')
  assert.equal(ownerOf(player, 'ArrowLeft'), undefined)
  assert.equal(keyLabel('KeyW'), 'W · Ц')
  assert.equal(keyLabel('KeyD'), 'D · В')
  assert.equal(keyLabel('Escape'), '')
  assert.equal(ownerOf(player, 'Digit1'), 'slot1')
  assert.equal(assignKey(player, 'slot1', 'Digit2'), 'slot2')
  assert.equal(player.slot1, 'Digit1')
  assert.equal(assignKey(player, 'slot1', 'Digit2', true), null)
  assert.equal(player.slot2, 'Digit1')
  assert.equal(writeKeys('player', player, storage), true)
  assert.deepEqual(readKeys('player', storage), player)
  const gm = readKeys('gm', storage)
  assert.equal(gm.slot1, 'Digit1')
  assert.equal(gm.place, 'KeyP')
  assignKey(gm, 'place', 'KeyQ')
  writeKeys('gm', gm, storage)
  writeKeys('player', defaults('player'), storage)
  assert.equal(readKeys('gm', storage).place, 'KeyQ')
  assert.equal(readKeys('player', storage).slot1, 'Digit1')
  assert.throws(() => assignKey(player, 'place', 'KeyQ'))
  assert.throws(() => assignKey(player, 'walk', 'Escape'))
})

test('Завершение хода доступно по T в обеих раскладках и учитывает прежние назначения', () => {
  for (const role of ['gm', 'player']) {
    const profile = saved => readKeys(role, { getItem: () => JSON.stringify(saved) })
    assert.equal(defaults(role).endTurn, 'KeyT')
    assert.equal(keyLabel(defaults(role).endTurn), 'T · Е')
    assert.equal(profile({ endTurn: '' }).endTurn, '')
    assert.equal(profile({ endTurn: 'KeyF' }).endTurn, 'KeyF')
    const early = profile({ north: 'KeyT', south: 'KeyS' })
    assert.equal(early.endTurn, '')
    assert.equal(early.south, 'KeyS')
    assert.equal(ownerOf(early, 'KeyT'), 'north')
  }
})

test('Отключённое или повреждённое хранилище не ломает стол и не расширяет права', () => {
  for (const raw of ['!','{"walk":"Tab"}','{"walk":"KeyD"}','{"place":"KeyP","__proto__":"KeyV"}']) {
    assert.deepEqual(readKeys('player', { getItem: () => raw }), defaults('player'))
  }
  assert.equal(writeKeys('gm', defaults('gm'), { setItem() { throw Error('Нет доступа') } }), false)
})

test('Удержание шага ждёт ответ, отпускание сохраняет первый шаг, снятие управления всё отменяет', async () => {
  const timers = new Set()
  const key = stepRepeater(fn => { timers.add(fn); return fn }, fn => timers.delete(fn))
  let calls = 0, accepted = 0, finish
  const step = async current => {
    calls++
    await new Promise(resolve => { finish = resolve })
    if (current()) accepted++
    return true
  }
  const done = async () => {
    finish()
    await new Promise(resolve => setImmediate(resolve))
  }
  key.press('KeyQ', step, assert.fail)
  assert.equal(timers.size, 0)
  key.release('KeyQ')
  await done()
  assert.equal(accepted, 1)
  assert.equal(timers.size, 0)
  key.press('KeyQ', step, assert.fail)
  key.release('KeyW')
  await done()
  assert.equal(timers.size, 1)
  const [repeat] = timers
  timers.clear()
  repeat()
  assert.equal(timers.size, 0)
  key.release('KeyQ')
  await done()
  assert.equal(accepted, 2)
  key.press('KeyQ', step, assert.fail)
  key.stop()
  await done()
  assert.equal(accepted, 2)
  assert.equal(calls, 4)
  assert.equal(timers.size, 0)
})

test('Удержание не продолжает движение после отказа от ведущего', async () => {
  const key = stepRepeater(assert.fail)
  let calls = 0
  key.press('ArrowDown', async () => { calls++; return false }, assert.fail)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls, 1)
})

test('Удержание прекращается перед более дорогим шагом или новым видом расхода', () => {
  const ordinary = { id: 'hero', field: 'сила', amount: 1 }
  assert.equal(higherCost(null, [ordinary]), false)
  assert.equal(higherCost([ordinary], []), false)
  assert.equal(higherCost([ordinary], [{...ordinary}]), false)
  assert.equal(higherCost([ordinary], [{...ordinary, amount: 2}]), true)
  assert.equal(higherCost([], [ordinary]), true)
  assert.equal(higherCost([ordinary], [{...ordinary, field:'топливо'}]), true)
  assert.equal(higherCost([ordinary], [{...ordinary, id:'ship'}]), true)
})

test('Клавиша действия хранит героя и имя команды, а профили имён и ролей разделены', () => {
  const values = new Map()
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
  const view = { role:'player', name:'Обсерватория' }
  const state = { view, me:'own', members:[{id:'gm', name:'Марк'}, {id:'own', name:'Кира'}] }
  const profile = profileName(state)
  assert.equal(profile,'Кира')
  assert.notEqual(profileName({...state, practice:true}),profile)
  assert.notEqual(profileKey('gm',profile),profileKey('player',profile))
  const actor = { id:'hero',type:'Техник' }
  const actions = [{name:'Передать'},{name:'Шаг'}]
  const id = actionKey(view, actor, actions[1])
  const player = defaults('player')
  player[id] = ''
  assignKey(player, id, 'KeyX')
  writeKeys('player',player,storage,profile)
  const stored = readKeys('player',storage,'кира')
  assert.equal(ownerOf(stored, 'KeyX'), actionKey(view,actor,actions.reverse()[0]))
  assert.equal(stored[actionKey(view,{...actor,id:'other'},actions[0])],undefined)
  assert.equal(readKeys('player',storage,'Марк')[id],undefined)
  assert.equal(readKeys('gm',storage,profile)[id],undefined)
  assert.equal(ownerOf(stored,'Digit1'),'slot1')
})

test('Переход между картами возвращает к участнику хода или выбранному герою с позицией', () => {
  const view = { role:'player', turns:{mode:'free',current:null}, entities:{
    item: {id:'item', controlled:true},
    tree: {id:'tree', position:{x:1,y:7}},
    a: {id:'a', controlled:true, position:{x:2,y:4}},
    b: {id:'b', controlled:true, position:{x:8,y:4}},
  } }
  assert.equal(boardLeader(view,'b'), 'b')
  assert.equal(boardLeader(view,'tree'), 'a')
  view.turns = {mode:'turns',current:'b'}
  assert.equal(boardLeader(view,'a'), 'b')
  delete view.entities.b.position
  assert.equal(boardLeader(view,'b'), 'a')
  delete view.entities.a.controlled
  assert.equal(boardLeader(view,'a'), undefined)
  view.entities.a.assigned = true
  assert.equal(boardLeader(view,'tree'), 'a')
  delete view.entities.a.assigned
  view.role = 'gm'
  assert.equal(boardLeader(view,'item'), 'tree')
})

test('Область действия по центрам клеток ограничена видимым участком и не меняет ходьбу', () => {
  const shape = (shape, radius) => actionArea({ kind:'cell', area: { shape, radius } })
  const center = { x:4, y:6, light:2 }
  const inRange = (spec, x, y, light = 2) => insideArea(spec, center, { x:4+x, y:6+y, light })
  for (const [name, expected] of [['square',49],['diamond',25],['circle',29]]) {
    const spec = shape(name,3)
    let count = 0
    for (let x=-4; x<=4; x++) for (let y=-4; y<=4; y++) if (inRange(spec,x,y)) count++
    assert.equal(count,expected)
    assert.equal(inRange(spec,3,0),true)
    assert.equal(inRange(spec,0,1,1),false)
    assert.equal(inRange(spec,0,0,0),false)
    assert.equal(insideArea(spec, {...center,light:1},center),false)
    assert.equal(inRange(shape(name,32),0,-32),true)
    assert.equal(inRange(shape(name,32),33,0),false)
  }
  assert.equal(actionArea({ kind:'cell', movement:true, area:{shape:'square',radius:1} }),null)
  assert.equal(actionArea({ kind:'entity', area:{shape:'square',radius:1} }),null)
  for (const radius of [0,-1,'2',1.5,33]) assert.equal(shape('square',radius),null)
  for (const unknown of ['__proto__','triangle','']) assert.equal(shape(unknown,1),null)
})

test('Камера у края оставляет место для боя и остаётся неподвижной при втором шаге', () => {
  const size = 52, area = {width:933, height:486}
  const hero = {x:12,y:47}, bank = {x:19,y:47}, fight = {x:21,y:47}
  const start = {...area,...scrollFor(area,128,96,size,{x:12.5,y:47.5})}
  const near = followScroll(start,128,96,size,hero,bank)
  assert.equal(near.top,start.top)
  assert.ok(near.left > start.left)
  const next = followScroll({...area,...near},128,96,size,bank,fight)
  assert.deepEqual(next,near)
  const visible = viewport({...area,...next},128,96,size)
  assert.ok(visible.right >= 26, 'Страж целиком в пределах окна')
  assert.ok((visible.right - fight.x - 1) * size >= area.width * .2)
  const same = {left:start.left,top:start.top}
  // Соседняя клетка в центре и намеренно отведённый край.
  assert.deepEqual(followScroll(start,128,96,size,hero,{x:13,y:47}),same)
  assert.deepEqual(followScroll(start,128,96,size,{x:18,y:47},bank,true),same)
  assert.deepEqual(followScroll(start,128,96,size,bank,{x:18,y:47}),same)
})

test('Запас камеры симметричен и не уводит окно за карту при разных размерах', () => {
  for (const [width,height,size] of [[933,490,52],[392,284,46],[310,134,24],[328,138,121]]) {
    const box = {width,height}
    const from = {x:60,y:40}
    const area = {...box,...scrollFor(box,128,96,size,{x:60.5,y:40.5})}
    for (const axis of ['x','y']) for (const sign of [-1,1]) {
      const horizontal = axis === 'x'
      const pixels = horizontal ? width : height
      const step = Math.floor((pixels / size - 1) / 2)
      if (!step) continue
      const to = {...from,[axis]:from[axis]+sign*step}
      const next = followScroll(area,128,96,size,from,to)
      assert.equal(horizontal ? next.top : next.left, horizontal ? area.top : area.left)
      const rect = viewport({...box,...next},128,96,size)
      const room = sign > 0 ? (horizontal ? rect.right : rect.bottom) - to[axis] - 1
        : to[axis] - (horizontal ? rect.left : rect.top)
      assert.ok(room*size >= Math.min(pixels*.2,(pixels-size)/2) - 1)
    }
    const end = scrollFor(box,128,96,size,{x:128,y:96})
    assert.deepEqual(followScroll({...box,...end},128,96,size,{x:126,y:94},{x:127,y:95}),end)
    assert.deepEqual(followScroll({...box,top:0,left:0},128,96,size,{x:1,y:1},{x:0,y:0}),{left:0,top:0})
  }
  assert.deepEqual(followScroll({width:800,height:640,left:0,top:0},5,3,80,
    {x:3,y:1},{x:4,y:2}),{left:0,top:0})
})
