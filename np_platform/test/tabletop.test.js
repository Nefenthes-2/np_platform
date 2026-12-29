import test from 'node:test'
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { home, page, makerHome, makerPage } from '../desktop/protocol.js'
import { createSession } from '../packages/engine/index.js'
import { buildProject, decodeProject, encodeProject, decodeSave, encodeSave } from '../packages/project/index.js'
import { readLayout } from '../packages/runner/ui/layout.js'
import { panelPosition } from '../packages/runner/ui/panels.js'
import { defaults, readKeys } from '../packages/runner/ui/bindings.js'

test('Desktop · вся цепочка импортов Maker и Runner доступна по np://, транспорт остаётся закрытым', async () => {
  for (const [component, start, read, expected, other] of [
    ['runner', home, page, ['runner/src/sketches.js', 'runner/ui/layout.css', 'runner/ui/ink.css', 'runner/ui/panels.js'], 'maker'],
    ['maker', makerHome, makerPage, ['maker/team-forms.js', 'maker/view.js'], 'runner'],
  ]) {
    const sources = new Set([start])
    const get = url => read({ method: 'GET', url })
    for (const url of sources) {
      assert.ok(!url.includes('/packages/' + other + '/'), component + ' must not load ' + url)
      const response = await get(url)
      assert.equal(response.status, 200, url)
      const source = await response.text()
      const imports = url.endsWith('.html') ? /<(?:link|script)\b[^>]*?(?:href|src)="([^"]+\.(?:js|css))"/g :
        url.endsWith('.css') ? /@import\s+['"]([^'"]+)['"]/g :
          /^\s*(?:import|export)\s+(?:[^'";]*?\bfrom\s*)?['"]([^'"]+)['"]/gm
      for (const [, path] of source.matchAll(imports)) sources.add(new URL(path, url).href)
      if (url.endsWith('.js')) for (const [, path] of source.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g))
        sources.add(new URL(path, url).href)
    }
    for (const name of [...expected, 'shared/generator-editor.js'])
      assert.ok(sources.has('np://desktop/packages/' + name), name)
    for (const path of ['runner/src/client.js', 'runner/src/room.js', 'runner/src/channel.js', 'engine/index.js', other + '/view.js', other + '/style.css'])
      assert.equal((await get('np://desktop/packages/' + path)).status, 404)
    assert.equal((await get(other === 'maker' ? makerHome : home)).status, 404)
  }
})

test('Окна · неполные и повреждённые предпочтения не прячут управление', () => {
  const expected = { classic: false, flipped: false, floating: [], dimensions: {} }
  for (const value of [null,'','{', '[]', 17, '{"floating":"quick","dimensions":{"right":"234"}}'])
    assert.deepEqual(readLayout(value), expected)
  assert.deepEqual(readLayout(JSON.stringify({
    classic: true, flipped: 1, floating: ['__proto__', 'quick', 'quick', 'wrong'],
    dimensions: { party: -100, quick: 5000, deck: 96.6, right: -2, bogus: 11 },
  })), {
    classic: true, flipped: false, floating: ['quick'], dimensions: { party: 124, quick: 182, deck: 97, right: 244 },
  })
  const rect = { width: 275, height: 190 }
  for (const width of [249, 320, 1366]) for (const height of [180, 680, 768]) {
    const area = { left: 3, top: 47, width, height }
    for (const move of [-3, 0, 0.5, 1, 94]) {
      const {x,y} = panelPosition(area, rect, { x: move, y: 1 - move })
      assert.ok(x >= 3 && x <= 3 + Math.max(width - rect.width, 0))
      assert.ok(y >= 47 && y <= 47 + Math.max(height - rect.height, 0))
    }
  }
})

test('Клавиши · старое T передаёт один ход, отдельная команда не наследует клавишу', () => {
  for (const role of ['gm', 'player']) {
    const old = defaults(role)
    delete old.endTeam
    const keys = readKeys(role, { getItem: () => JSON.stringify(old) })
    assert.deepEqual(keys, { ...old, endTeam: '' })
    assert.equal(keys.endTurn, 'KeyT')
  }
})

const source = JSON.parse(await readFile(new URL('../examples/relay.json', import.meta.url), 'utf8'))
const build = buildProject(decodeProject(encodeProject(source)))
function game(state) {
  const session = createSession(build, { state, seed: 1 })
  const send = (kind, actor, args = {}) => {
    const { sessionId, revision } = session.view('gm')
    return session.dispatch('gm', { sessionId, revision, requestId: revision + 1, kind, actor, ...args })
  }
  function doIt(...args) {
    const result = send(...args)
    assert.ok(result.ok, JSON.stringify(args) + ' · ' + result.message)
    return result.view
  }
  return { send, doIt, view: () => session.view('gm'), save: () => encodeSave(build, session.save()) }
}

for (const [label, one, two, x] of [['Запад','ira','lev',4], ['Восток','nina','boris',6]]) {
  test('Два дозора · ' + label + ' может победить после перезапуска, чужой ход и повтор флага исключены', () => {
    let g = game()
    const end = () => g.doIt('endTeam', g.view().turns.current)
    if (one === 'nina') end()
    const march = (id, y) => g.doIt('route', id, { action: 'Шаг', args: { x, y } })
    assert.equal(g.view().turns.team.label, label)
    assert.equal(march(one, 1).entities[one].fields.силы, 0)
    assert.equal(g.send('action', one, { action: 'Флаг' }).ok, false)
    assert.equal(g.doIt('endTurn', one).turns.current, two)
    assert.equal(march(two, 5).entities[two].fields.силы, 0)
    end()
    assert.equal(end().turns.current, one)
    assert.equal(g.doIt('action', one, { action: 'Флаг' }).entities[one].fields.флаги, 1)
    const saved = g.save()
    g = game(decodeSave(saved, build))
    assert.equal(g.send('action', one, { action: 'Флаг' }).ok, false)
    assert.equal(g.doIt('endTurn', one).turns.current, two)
    const result = g.doIt('action', two, { action: 'Флаг' })
    assert.equal(result.entities.judge.fields.победа, label)
    for (const id of ['ira', 'lev', 'nina', 'boris']) {
      const fields = result.entities[id].fields
      assert.equal(fields.итог, fields.отряд === label ? 'Ваш отряд победил' : 'Победил другой отряд')
    }
    const finish = game(decodeSave(g.save(), build))
    assert.equal(finish.view().entities[one].fields.флаги, 2)
  })
}
