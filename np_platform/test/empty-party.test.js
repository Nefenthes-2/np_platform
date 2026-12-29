import assert from 'node:assert/strict'
import test from 'node:test'
import { gameController } from '../desktop/game.js'
import { inspect } from '../desktop/inspect.js'
import { decodeSave, buildProject } from '../packages/project/index.js'

function clean(mode = 'free', modes) {
  return { format: 1, name: 'Чистый стол', version: '1', id: 'plain',
    rules: { types: {} }, campaign: { scene: { id: 'start', mode, participants: [], ...(modes && { modes }) } } }
}

test('Пустой свободный стол открывается и восстанавливается без служебного участника', t => {
  const game = gameController()
  t.after(() => game.close())
  for (const source of [clean(), clean('Travel'), clean('Quiet', { Quiet: { flow: 'free' } })]) {
    const checked = inspect(source)
    assert.deepEqual(checked.errors, [])
    assert.equal(checked.playable, true)
    const { view } = game.play(source)
    assert.equal(view.mode.flow, 'free')
    assert.deepEqual(view.entities, {})
    const save = game.download()
    assert.deepEqual(decodeSave(save, buildProject(source)).world.entities, {})
    const next = game.restore(save)
    assert.notEqual(next.view.sessionId, view.sessionId)
    assert.deepEqual(next.view.entities, {})
    assert.deepEqual(game.download(), save)
  }
})

test('Пустая очередь не подменяет запущенную партию', t => {
  const game = gameController()
  t.after(() => game.close())
  game.play(clean())
  const bytes = game.download()
  for (const input of [clean('turns'), clean('Fight'), clean('Duel', { Duel: { flow: 'turns' } })]) {
    assert.equal(inspect(input).playable, false)
    assert.throws(() => game.play(input), /нет участников/)
    assert.deepEqual(game.download(), bytes)
  }
})
