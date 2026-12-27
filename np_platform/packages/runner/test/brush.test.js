import test from 'node:test'
import { strict as assert } from 'node:assert'
import { boardPoint, arcLength, recordPoint, seatColor, strokePoints } from '../ui/brush.js'
import { inkSegments, eraseTarget, visibleInk } from '../ui/ink.js'
import { createSketches } from '../src/sketches.js'

const p = (x,y) => ({x,y})
const from = p(.45, .2), to = p(3.21, .3)
const curve = { from, via: [p(.6, 2.6), p(3.4, 2.5)], to, shape: 'arrow', color: '#FFD166', id: 'a', owner: 'first' }

test('От руки · начало и конец внутри клетки, сдвиг меньше пикселя не даёт дрожания', () => {
  assert.deepEqual(boardPoint(.164812, .2481, 4, 2), p(.165,.248))
  assert.deepEqual(boardPoint(3.99997, 1.99995, 4, 2), p(3.999,1.999))
  for (const [x,y] of [[4,0],[1,2],[-.001,0],[0,NaN],[0,Infinity]]) assert.equal(boardPoint(x, y, 4, 2), undefined)
  const trace = [from]
  recordPoint(trace,p(.46,.20),64)
  assert.deepEqual(trace,[from])
  recordPoint(trace,p(.47,.23),64)
  assert.equal(trace.length,2)
  recordPoint(trace,p(1.63,2.1),64)
  const path = strokePoints(trace, to, 64, true)
  assert.deepEqual(path[0], from)
  assert.deepEqual(path.at(-1), to)
  assert.ok(path.length > 3 && path.some(v => v.y > 1.9))
  assert.deepEqual(strokePoints(trace, to, 64, false),[from,to])
})

test('От руки · окружность замыкается и ластик проверяет сам штрих, а не его габариты', () => {
  const ring = Array.from({length: 160}, (_,i) => p(4 + 2 * Math.cos(i*Math.PI/80),3 + 2 * Math.sin(i*Math.PI/80)))
  const points = strokePoints(ring, ring[0], 58, true)
  assert.ok(Math.abs(arcLength(points) - Math.PI * 4) < .15)
  const line = { ...curve, from: points[0], to: points.at(-1), via: points.slice(1,-1), shape: 'line' }
  assert.equal(eraseTarget([line],p(4,3),58,'first',false),undefined)
  assert.equal(eraseTarget([line],p(6,3),58,'first',false),line)
  assert.equal(eraseTarget([line],p(4,5),58,'second',false),undefined)
  assert.equal(eraseTarget([line],p(4,5),58,'gm',true),line)
})

test('От руки · видимость по всей кривой, в том числе когда прямая между концами скрыта', () => {
  const tiles = [[1,null,1,1],[1,null,1,1],[1,1,1,1]]
  const view = { scene: 'field', sessionId: 'aa', revision: 1, map: { tiles } }
  const game = createSketches(() => 'a')
  const { owner, id, ...line } = curve
  const body = { kind:'sketch', board:'field', op:'add', line, sessionId:'aa', revision:1, requestId:1 }
  assert.ok(game.dispatch(owner, view, body).ok)
  assert.deepEqual(visibleInk(tiles, [curve]), [curve])
  assert.deepEqual(game.visible(view), [curve])
  tiles[2][2] = null
  assert.deepEqual(visibleInk(tiles, [curve]), [])
  assert.deepEqual(game.visible(view), [])
  assert.equal(game.dispatch(owner, view, {...body,requestId:2}).ok,false)
  tiles[2][2] = 0
  assert.equal(game.visible(view).length,1)
  for(const via of [null, [], [null], [p(5,1)], [p(.5, NaN)], Array(127).fill(p(1,2))])
    assert.deepEqual(visibleInk(tiles,[{...curve,via}]),[])
})

test('От руки · направление последнего поворота и два встречных конца', () => {
  const line = {...curve,from:p(0,0),via:[p(2,0),p(2,4)],to:p(1,4)}
  const arrows = inkSegments(line, 54)
  assert.equal(arrows.length,5)
  assert.deepEqual(arrows.at(-2)[1],line.to)
  assert.deepEqual(arrows.at(-1)[0],line.to)
  assert.ok(arrows.at(-1)[1].x > 1 && arrows.at(-2)[0].x > 1)
  const reverse = inkSegments({...line,shape:'inward'}, 54)
  assert.ok(reverse.at(-4)[1].x > line.from.x && reverse.at(-2)[1].x > line.to.x)
  assert.equal(eraseTarget([line],p(2,3),54,'first',false),line)
  assert.equal(eraseTarget([line],p(.5,2),54,'first',false),undefined)
})

test('От руки · 20 000 отсчётов остаются одним штрихом с ограниченным числом точек', () => {
  const trace = [from]
  for(let i=1;i<=20000;i++) {
    recordPoint(trace,boardPoint((i % 1120)/10, 48 + 38 * Math.sin(i / 14),128,96),56)
    assert.ok(trace.length < 512)
  }
  const pts=strokePoints(trace,to,56,true)
  assert.ok(pts.length > 2 && pts.length <= 128)
  assert.deepEqual(pts[0],from)
  assert.deepEqual(pts.at(-1),to)
  assert.ok(pts.every(p=>Number.isFinite(p.x) && Number.isFinite(p.y)))
})

test('Цвета · 24 места и ведущий отличаются, уход соседа не меняет цвет', () => {
  const players = Array.from({ length: 24 }, (_, i) => ({ id:'p' + i, inkSlot:i + 1 }))
  const colors = [{id:'gm'}, ...players].map(seatColor)
  assert.ok(colors.every(c => /^#[0-9A-F]{6}$/.test(c)))
  assert.equal(new Set(colors).size,25)
  assert.equal(seatColor(players[12],1),colors[13])
  assert.equal(seatColor({id:'gm'}, 2),colors[0])
  assert.equal(seatColor({id:'legacy'}, 1), colors[1])
})
