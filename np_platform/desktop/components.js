import { randomUUID } from 'node:crypto'
import { buildProject } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'

// The two windows do not share a game, an editor, or an IPC authority.
// A project crosses the boundary only as an explicitly chosen file.
const editor = [
  'startupReview', 'importPack', 'exportPack', 'inspectPacks', 'packReport', 'makePack',
  'fullscreen', 'blankDocument', 'blank', 'open', 'saveDraft', 'exportProject', 'pickImage', 'exportEntity', 'pickEntity',
  'importEntity', 'importGenerator', 'exportGenerator', 'inspect', 'parse', 'readJSON',
  'format', 'tryAction', 'discard',
]
const table = [
  'fullscreen', 'blankGame', 'exchange', 'generators', 'editionInfo', 'compareFile', 'compareSample', 'comparePrevious',
  'applyEdition', 'saveEdition', 'openGame', 'saveGame', 'loadGame',
]

export function componentCommands(component, operations, game) {
  const author = component === 'maker'
  if (!author && component !== 'runner') throw Error('Неизвестный компонент NP.')
  const commands = new Map((author ? editor : table).map(name => [name, operations[name]]))
  commands.set('example', (key, action) => {
    if (author ? action !== 'edit' : !['play', 'practice'].includes(action))
      throw Error('Запрос отклонён.')
    return operations.example(key, action)
  })

  if (author) {
    // F5 always starts a disposable, offline session. The renderer never
    // receives a general bridge to a real table or to the network.
    let trial
    commands.set('preview', source => {
      const session = createSession(buildProject(source))
      const view = session.view('gm')
      trial = session
      return view
    })
    commands.set('probe', command => {
      if (command === null) {
        trial = undefined
        return null
      }
      if (!trial || !command || typeof command !== 'object') throw Error('Проба завершена.')
      return trial.dispatch('gm', { ...command, requestId: randomUUID() })
    })
  } else {
    for (const name of ['status', 'dispatch', 'check', 'host', 'join', 'reconnect', 'sendChat', 'leave'])
      commands.set(name, (...args) => game.table[name](...args))
  }
  return commands
}
