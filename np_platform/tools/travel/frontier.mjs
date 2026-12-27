// Only the GM container receives the original project and images. Commands,
// asset bytes and views travel over Runner's TLS transport. The harness sees
// only small summaries, and uses the frozen campaign as the return oracle.
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'

const digest = data => createHash('sha256').update(data).digest('hex')

export function frontierPeer(runner) {
  let game
  return async ({ start, location, waitFor, message }) => {
    if (start) {
      const { gameController } = await import('../../desktop/game.js')
      const { example } = await import('../../desktop/examples.js')
      const host = Object.values(networkInterfaces()).flat().find(v => !v.internal && v.family === 'IPv4')?.address
      assert.ok(host, 'Missing Docker bridge address')
      const portrait = (name, data) => ({ name, mime: 'image/png', data: data.toString('base64') })
      const source = await example('tidegate', portrait, new URL('../../web/portraits/', import.meta.url))
      game = gameController({ runner: () => runner })
      game.play(source, { seed: 414 })
      const { endpoint } = await runner.host({ host, port: 0, password: start })
      const art = Object.fromEntries(Object.entries(source.assets).map(([id,a]) => [id, digest(Buffer.from(a.data,'base64'))]))
      return { endpoint, art }
    }
    if (message) return runner.sendChat(message)
    if (location) {
      const { sessionId, revision } = runner.status().view
      const result = game.table.dispatch({ sessionId, revision, requestId: randomUUID(), ...location })
      assert.ok(result.ok, result.message)
    }
    const until = Date.now() + 20000
    while (waitFor) {
      const { view, connection } = runner.status()
      assert.equal(connection, 'client')
      if (view.sessionId === waitFor.sessionId && view.revision === waitFor.revision) break
      assert.ok(Date.now() < until, 'Guest did not receive ' + waitFor.stage)
      await wait(10)
    }
    const { portraits, members, view, chat, excursion } = runner.status()
    assert.equal(members.filter(m => m.online).length, 6)
    if (!game) {
      assert.equal(view.role, 'player')
      assert.equal(excursion, undefined)
      assert.equal(existsSync(new URL('../../examples/art/tidegate-court.jpg', import.meta.url)), false)
      assert.equal(existsSync(new URL('../../examples/tidegate.json', import.meta.url)), false)
      assert.equal(view.assignments, undefined)
      assert.ok(!JSON.stringify(view).includes('Лунная тропа 72'))
    }
    const art = {}
    for (const [id,url] of Object.entries(portraits)) art[id] = digest(Buffer.from(url.slice(url.indexOf(',')+1),'base64'))
    const { map, revision, sessionId, entities } = view
    return {
      sessionId, revision, art, grid: map.grid ?? 'square', mode: view.mode.id, turn: view.turns.current,
      board: map.board?.id, mask: map.fog?.rows.join('').replaceAll('0','').length,
      assigned: Object.values(entities).filter(e => e.assigned).map(e => e.id).sort(),
      chat: chat.at(-1)?.text, data: game && digest(game.download()),
      shield: entities.watch?.fields.печать, task: entities.ira?.fields.задача,
    }
  }
}

export async function runFrontier([gm, ...guests], report) {
  const password = randomUUID()
  const { endpoint, art } = await gm.rpc('frontier', { start: password })
  const users = await Promise.all(guests.map(g => g.rpc('join', { actor:g.role, options:{ ...endpoint, password } })))
  assert.equal(new Set(users).size, 5)
  const [a,b,observer] = guests
  const send = async (peer,cmd) => {
    const reply = await peer.rpc('dispatch',{ cmd })
    assert.ok(reply.ok, peer.role + ' ' + JSON.stringify(cmd) + ' ' + reply.code)
  }
  const route = (actor,x,y,action='Идти') => ({kind:'route',actor,action,args:{x,y}})
  const action = (actor,action,args={}) => ({kind:'action',actor,action,args})
  const shoot = actor => action(actor,'Выстрел',{цель:'watch'})
  const participants = ['ira','lev']
  const rows = report.checkpoints = []
  async function check(stage, board, pictures, location) {
    const start = Date.now()
    const host = await gm.rpc('frontier',{ location })
    const { sessionId, revision } = host
    const frames = await Promise.all(guests.map(p => p.rpc('frontier',{waitFor:{sessionId,revision,stage}})))
    assert.equal(host.grid, board === 'river' ? 'square' : 'hex')
    const expected = Object.fromEntries(pictures.map(id=>[id,art[id]]))
    // The GM can inspect the sentinel off-board and after its defeat.
    // Guests receive its portrait only while it is actually on their board.
    assert.deepEqual(host.art,board === 'trail' ? expected : { ...expected, panel: art.panel })
    for (const [i,v] of frames.entries()) {
      assert.equal(v.grid,host.grid)
      assert.equal(v.mode,host.mode)
      assert.equal(v.turn,host.turn)
      assert.deepEqual(v.assigned, i<2 ? [participants[i]] : [])
      if (board === 'trail') {
        assert.ok(i<2 ? v.mask > 0 : v.mask === 0)
        if (i>=2) assert.deepEqual(v.art,{})
        else {
          assert.equal(v.art[participants[i]],expected[participants[i]])
          for (const id of Object.keys(v.art)) assert.equal(v.art[id], expected[id])
        }
      } else {
        assert.equal(v.board,board)
        assert.deepEqual(v.art,expected)
        assert.equal(v.shield,pictures.includes('panel') ? host.shield : undefined)
        assert.equal(v.task,host.task)
      }
      if (stage==='resumed') assert.equal(v.chat,'Встреча во дворе')
    }
    rows.push({stage,board,revision,grid:host.grid,ms:Date.now()-start})
    return host
  }
  for(const [i,actor] of participants.entries()) await send(gm,{kind:'assign',actor,player:users[i]})
  const river = [...participants,'riverArt'], court = [...participants,'panel','courtArt']
  await check('bridge','river',river)
  assert.equal((await observer.rpc('dispatch',{cmd:route('ira',20,8)})).code,'CONTROL')
  await send(a,route('ira',20,8))
  await send(a,action('ira','Войти'))
  assert.equal((await check('courtyard','court',court)).shield,6)
  assert.equal((await b.rpc('dispatch',{cmd:shoot('lev')})).code,'TURN')
  await send(a,route('ira',5,4,'Манёвр'))
  await send(a,shoot('ira'))
  await send(a,{kind:'endTurn',actor:'ira'})
  const before = await check('half','court',court)
  assert.equal(before.shield,3)
  assert.equal(before.turn,'lev')
  await a.rpc('frontier',{message:'Встреча во дворе'})
  const options = { actors:participants, grid:'hex', biome:'forest', seed:'Лунная тропа 72',
    density:55, size:'large', fog:true }
  const side = await check('fog','trail',participants,{kind:'excursion',options})
  assert.notEqual(side.sessionId,before.sessionId)
  assert.equal((await observer.rpc('dispatch',{cmd:{kind:'returnTrip'}})).code,'FORBIDDEN')
  const after = await check('resumed','court',court,{kind:'returnTrip'})
  assert.notEqual(after.sessionId,before.sessionId)
  assert.equal(after.data,before.data)
  assert.equal(after.turn,'lev')
  await send(b,route('lev',5,5,'Манёвр'))
  await send(b,shoot('lev'))
  await check('seal','court',[...participants,'courtArt'])
  await send(b,action('lev','Выйти'))
  await check('return','river',river)
  await send(b,route('lev',30,7))
  await send(b,action('lev','Открыть'))
  const end = await check('victory','river',river)
  assert.match(end.task,/Ворота открыты/)
  report.summary = { players:2, observers:3, checked:rows.length*guests.length,
    saveIdentical:true, victory:true, court:art.courtArt, river:art.riverArt }
}
