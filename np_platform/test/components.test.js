import assert from 'node:assert/strict'
import test from 'node:test'
import { example } from '../desktop/examples.js'
import { documentActions } from '../desktop/documents.js'
import { componentCommands } from '../desktop/components.js'
import { gameController } from '../desktop/game.js'
import { exitState } from '../desktop/question-bridge.js'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { EventEmitter } from 'node:events'

test('Отдельное окно предоставляет ровно те действия, которые допускает основной процесс', async () => {
  const script = await readFile(new URL('../desktop/preload.cjs', import.meta.url), 'utf8')
  for (const component of ['maker', 'runner']) {
    const commands = componentCommands(component, {})
    let bridge
    runInNewContext(script, {
      process: { argv: ['--np-component=' + component] },
      require: () => ({ contextBridge: { exposeInMainWorld: (_, api) => { bridge = api } } }),
    })
    const hooks = ['onQuestion', 'onFullscreen', component === 'maker' ? 'modified' : 'onStatus']
    assert.deepEqual(Object.keys(bridge).sort(), [...commands.keys(), ...hooks].sort())
  }
  assert.throws(() => componentCommands('other', {}))
})

test('Меню и обе вкладки Platform раздельно получают только свои команды и состояние полного экрана', async () => {
  for (const component of ['platform', 'maker', 'runner']) {
    const menu = component === 'platform'
    const path = menu ? '../desktop/platform-preload.cjs' : '../desktop/preload.cjs'
    const ipcRenderer = new EventEmitter()
    ipcRenderer.invoke = async (channel, action, args) => {
      assert.equal(channel, menu ? 'np:menu' : 'np:call')
      assert.equal(action, 'fullscreen')
      assert.equal(args.length, 0)
      return { success: true, value: true }
    }
    const commands = menu ? ['state', 'open', 'forget', 'clear', 'quit', 'guide', 'fullscreen']
      : [...componentCommands(component, {}).keys(), 'platform', ...(component === 'maker'
        ? ['modified', 'draftName', 'recentDocument'] : ['onStatus', 'recentGame'])]
    const exposes = new Map()
    const contextBridge = { exposeInMainWorld: (name, api) => exposes.set(name, api) }
    runInNewContext(await readFile(new URL(path, import.meta.url), 'utf8'), {
      process: { argv: ['--np-platform', '--np-component=' + component] },
      require: () => ({ contextBridge, ipcRenderer }),
    })
    assert.deepEqual([...exposes.keys()], [menu ? 'npMenu' : 'np'])
    const bridge = exposes.get(menu ? 'npMenu' : 'np')
    assert.deepEqual(Object.keys(bridge).sort(), [...commands, 'onQuestion', 'onFullscreen', 'onShow'].sort())
    const values = []
    const off = bridge.onFullscreen((...args) => values.push(args))
    assert.equal(await bridge.fullscreen(), true)
    ipcRenderer.emit('np:full', { sender: 1 }, true)
    ipcRenderer.emit('np:full', { sender: 1 }, false)
    off()
    ipcRenderer.emit('np:full', { sender: 1 }, true)
    assert.deepEqual(values, [[true], [false]])
  }
})

test('Оба приложения обмениваются явным проектом. Проба F5 не меняет ни черновик, ни открытую игру', async t => {
  const game = gameController()
  t.after(() => game.close())
  const runner = componentCommands('runner', documentActions({}, game), game)
  const maker = componentCommands('maker', documentActions({}))
  for (const name of ['status', 'host', 'join', 'openGame', 'dispatch', 'saveGame', 'generators'])
    assert.equal(maker.has(name), false)
  for (const name of ['probe', 'preview', 'blank', 'saveDraft', 'compareDraft', 'inspect', 'pickImage'])
    assert.equal(runner.has(name), false)
  assert.throws(() => runner.get('example')('lighthouse', 'edit'))
  assert.throws(() => maker.get('example')('lighthouse', 'play'))
  const source = await example('lighthouse')
  const baseline = game.play(source, { seed: 1 })
  const before = game.download()
  const draft = structuredClone(source)
  draft.rules.types.Техник.fields.лимит.calc = '3 + self.подготовка'
  const saved = structuredClone(draft)
  const trial = maker.get('preview')(draft)
  assert.notEqual(trial.sessionId, baseline.view.sessionId)
  assert.equal(trial.entities.ira.fields.силы, 5)
  const step = { kind: 'action', actor: 'ira', action: 'Шаг', args: { x: 1, y: 1 },
    sessionId: trial.sessionId, revision: trial.revision }
  const answer = maker.get('probe')(step)
  assert.ok(answer.ok, answer.message)
  assert.equal(answer.view.entities.ira.fields.силы, 3)
  assert.equal(maker.get('preview')(draft).entities.ira.fields.силы, 5)
  assert.equal(maker.get('probe')(step).code, 'SESSION')
  maker.get('probe')(null)
  assert.throws(() => maker.get('probe')(step))
  assert.deepEqual(draft, saved)
  assert.deepEqual(game.download(), before)
  assert.deepEqual(runner.get('status')().view, baseline.view)
  assert.ok(exitState(null, true).detail)
  assert.equal(exitState(null, false).detail, '')
})
