import { makeBlank } from '../desktop/blank-source.js'
// A browser tab owns its Runner, exactly like a desktop window.
// An invited tab enters through the regular player service, never through the GM's session.
import { gameController } from '../desktop/game.js'
import { pictureBytes, pictureIndex, sameArt } from '../packages/runner/src/pictures.js'
import { viewerScope } from './media.js'
import { trainExample } from '../desktop/training.js'
import { example, sampleFor } from '../desktop/examples.js'
import { decodeProject, encodeProject } from '../packages/project/index.js'

export const loopback = '127.0.0.1'
const artwork = new Set(['ira.png', 'lev.png', 'panel.png', 'human.png', 'goblin.png', 'bartender.png'])

function portrait(name, png) {
  if (!artwork.has(name)) throw Error('В примере нет такого портрета.')
  return { name, mime: 'image/png', data: png.toString('base64') }
}

export function marker({ connection, view }) {
  return [connection, view?.sessionId || '', view?.revision ?? ''].join(':')
}

function localOptions(opts) {
  if (opts?.host !== loopback || !Number.isInteger(opts.port) || opts.port < 1024 || opts.port > 65535)
    throw Error('Для этой версии нужен адрес 127.0.0.1 и порт от 1024 до 65535.')
  return { host: loopback, port: opts.port, name: opts.name, password: opts.password }
}

export function browserTable({ joinPort, canJoin, backups, storageRoot }) {
  let seq = 0, activity = 0, art = 0, imageIndex, current, closed = false, busy = false
  let autosave, warning = ''
  const awaiting = new Set()
  function publish() {
    seq++
    for (const ready of awaiting) ready()
  }
  const storage = {
    root: storageRoot, canHost: !!storageRoot && !joinPort,
    checkpoint: backups ? () => autosave.save('manual') : undefined,
    flush: () => backups?.drain(),
  }
  const game = gameController({ storage, onChange(status) {
    if (closed) return
    if (status.view?.map?.board?.id !== current.view?.map?.board?.id ||
        viewerScope(status) !== viewerScope(current) || !sameArt(status.portraits, current.portraits)) {
      art++
      imageIndex = undefined
    }
    current = status
    activity++
    autosave?.observe(status)
    publish()
  } })
  current = game.table.status()
  autosave = backups?.follow(game, message => {
    if (message !== warning) { warning = message; publish() }
  })
  const canSave = () => !joinPort && !current.practice && !!current.view && ['local', 'host'].includes(current.connection)

  // Only a library entry or an opened file is a known way to reopen a base.
  // Keep the previous one for edition undo. A download is not proof of a write.
  const knownBases = new Set()
  let fileProposal, basis
  function rememberBase(previous) {
    for (const id of knownBases) if (id !== previous) knownBases.delete(id)
    knownBases.add(game.buildId)
  }

  function currentMarker() {
    const changes = canSave() && game.changesStamp
    return marker(current) + (changes ? ':' + changes : '')
  }

  function snapshot(knownArt) {
    const { portraits, addresses, ...visible } = current
    const marker = currentMarker()
    if (addresses) visible.addresses = [loopback]
    if (canSave()) {
      if (warning) visible.autosaveError = warning
      // Both getters build a full view. The base is fixed for this session,
      // and only revision zero can bypass the normal replacement prompt.
      const { sessionId, revision } = visible.view
      if (basis?.sessionId !== sessionId) basis = { sessionId, id: game.buildId }
      if (!knownBases.has(basis.id)) visible.needsProject = true
      if (!revision) {
        if (basis.marker !== marker) {
          basis.dirty = game.dirty
          basis.marker = marker
        }
        if (basis.dirty) visible.editedSetup = true
      }
    }
    if (knownArt !== art) visible.portraits = structuredClone(imageIndex ??= pictureIndex(current))
    if (game.libraryStamp && visible.view?.role === 'gm') visible.editedGenerators = true
    return { seq, art, marker, status: visible }
  }

  // The token selects a table, never an asset store. Re-check the current
  // Runner projection even if the caller knows the original SHA-256.
  function readImage(request) {
    if (closed || !current.view || request?.sessionId !== current.view.sessionId || request.art !== art ||
        typeof request.id !== 'string' || typeof request.sha256 !== 'string') return
    const index = imageIndex ??= pictureIndex(current)
    if (!Object.hasOwn(index, request.id) || index[request.id].sha256 !== request.sha256) return
    return pictureBytes(current, request.id, request.sha256)
  }

  function canReadGenerators(before) {
    return !closed && !joinPort && !current.practice && current.view?.role === 'gm' &&
      ['local', 'host'].includes(current.connection) && typeof before === 'string' &&
      before.startsWith(current.connection + ':' + current.view.sessionId + ':')
  }

  // A stale load must not discard a turn accepted while the open dialog was visible.
  function expect(before) {
    if (closed || before !== currentMarker())
      throw Error('Стол изменился. Проверьте его состояние и повторите выбор.')
  }

  function wait(since, signal, ms) {
    if (signal.aborted || closed || since !== seq) return
    if (awaiting.size >= 3) throw Error('Вкладка уже ждёт обновления.')
    return new Promise(resolve => {
      const timer = setTimeout(finish, ms)
      function finish() {
        clearTimeout(timer)
        signal.removeEventListener('abort', finish)
        awaiting.delete(finish)
        resolve()
      }
      awaiting.add(finish)
      signal.addEventListener('abort', finish, { once: true })
    })
  }

  async function change(method, arg, before) {
    if (method === 'exchange') {
      const { op, payload, sessionId } = arg ?? {}
      if (op === 'changes.open') throw Error('Для открытия в Maker сохраните файл пакета.')
      if (op === 'move.receive') {
        if (!storage.canHost) throw Error('Для приёма партии откройте NP Runner Web из своей папки.')
        // A Web client can never bind a listener on an external interface.
        const host = localOptions(payload?.host)
        const result = await game.exchange(op, { id: payload.id, host }, sessionId)
        autosave?.moved()
        return result
      }
      const result = await game.exchange(op, payload, sessionId)
      if ((op === 'packs.answer' || op === 'packs.confirm') && sessionId !== current.view?.sessionId && canSave())
        autosave?.moved()
      return result
    }
    if (game.transferring) throw Error('Выполняется передача хоста. Дождитесь её завершения.')
    if (method === 'backupRestore') {
      if (!backups || joinPort || (!current.practice && !['offline', 'host', 'local'].includes(current.connection)))
        throw Error('Только владелец может открыть автосохранение.')
      expect(before)
      // Read the selection first. A rotation with keep=1 may replace it.
      const { project, save } = await backups.read(arg.id)
      const source = decodeProject(project, 'backup.npprj')
      expect(before)
      if (canSave()) await autosave.save('replace')
      expect(before)
      return game.recover(source, save)
    }
    if (autosave && canSave() && ['endGame', 'example', 'practice', 'blank', 'blankFile', 'npprj', 'json', 'npscript',
      'restore', 'applyEdition', 'join', 'leave'].includes(method)) {
      expect(before)
      await autosave.save(['endGame', 'leave'].includes(method) ? 'exit' : 'replace')
      expect(before)
    }
    if (method === 'endGame') {
      expect(before)
      if (joinPort || (!current.practice && !['local', 'host'].includes(current.connection)))
        throw Error('Закончить можно свою партию или тренировку.')
      return game.close()
    }
    if (method === 'leave') return game.table.leave()
    if (method === 'reconnect') return game.table.reconnect()
    if (method === 'join') {
      if (current.practice) throw Error('Сначала завершите тренировку.')
      const opts = localOptions(arg)
      if ((joinPort && opts.port !== joinPort) || !canJoin(opts.port))
        throw Error('Комната не найдена. Проверьте порт и убедитесь, что ведущий открыл её на этом компьютере.')
      return game.table.join(opts)
    }
    if (joinPort || (!current.practice && !['offline', 'host', 'local'].includes(current.connection)))
      throw Error('Сначала выйдите из комнаты игрока.')
    if (current.practice && !['example', 'practice', 'blank', 'blankFile', 'npprj', 'json', 'npscript'].includes(method))
      throw Error('Сначала завершите тренировку.')
    if (['generators', 'generatorImport', 'generatorExport'].includes(method)) {
      // A player's step should not discard a GM's draft. Session changes
      // invalidate file dialogs, and library writes also have their own stamp.
      if (current.view?.role !== 'gm' || !before?.startsWith(current.connection + ':' + current.view.sessionId + ':'))
        throw Error('Стол изменился. Откройте шаблоны заново.')
      if (method === 'generatorImport') return game.generators('decode', arg)
      if (method === 'generatorExport') return game.generators('encode', arg)
      if (!['catalog', 'write', 'reset', 'image'].includes(arg?.op)) throw Error('Нет такого действия с шаблонами.')
      return game.generators(arg.op, arg.payload)
    }
    expect(before)
    if (method === 'editionInfo') return game.editionInfo()
    if (method === 'compareSample') return game.compareSample()
    if (method === 'comparePrevious') return game.comparePrevious()
    if (method === 'applyEdition') {
      const previous = game.buildId
      game.applyEdition(arg)
      if (arg === fileProposal) rememberBase(previous)
      autosave?.moved()
      return
    }
    if (['editionProject', 'editionScript', 'editionJSON'].includes(method)) {
      const ext = { editionProject: 'npprj', editionScript: 'npscript', editionJSON: 'json' }[method]
      const plan = game.compareEdition(decodeProject(arg, 'project.' + ext))
      fileProposal = plan.token
      return plan
    }
    if (method === 'host') return game.table.host(localOptions(arg))
    if (method === 'restore') return game.restore(arg)
    if (method === 'blank' || method === 'blankFile') {
      const file = method === 'blankFile'
      const options = file ? arg.options : arg
      if (file ? options?.source !== 'file' : !['open', 'empty', 'example'].includes(options?.source))
        throw Error('Выберите источник правил.')
      const input = file ? decodeProject(arg.bytes, 'rules.' + arg.ext) : undefined
      const fresh = await makeBlank(options, { input, portrait })
      expect(before)
      game.play(fresh)
      autosave?.moved()
      return
    }
    if (method === 'example' || method === 'practice') {
      if (typeof arg !== 'string') throw Error('Неизвестная кампания.')
      const doc = await example(arg, portrait, new URL('./portraits/', import.meta.url))
      expect(before)
      if (method === 'practice') return trainExample(game, arg, doc)
      game.play(doc, { sample: sampleFor(arg) })
      rememberBase()
      return
    }
    if (['npprj', 'json', 'npscript'].includes(method)) {
      game.play(decodeProject(arg, 'project.' + method))
      rememberBase()
      return
    }
    throw Error('Нет такой операции.')
  }

  async function call(method, arg, before) {
    if (closed) throw Error('Сеанс завершён.')
    if (method === 'detour') {
      if (joinPort || current.view?.role !== 'gm' || !['excursion', 'replaceTrip'].includes(arg?.kind))
        throw Error('Создать вылазку может только ведущий.')
      method = 'dispatch'
    }
    if (method === 'sendChat') {
      // Other players may take turns while a chat message is in flight.
      // A new GM changes the destination of /gm, even at the same revision.
      const id = current.view?.sessionId
      if (!id || typeof before !== 'string' || !before.startsWith(current.connection + ':' + id + ':'))
        throw Error('Стол изменился. Проверьте адресата.')
      return game.table.sendChat(arg, id)
    }
    if (method === 'check' || method === 'dispatch') {
      if (!arg?.sessionId || arg.revision == null || !arg.requestId)
        throw Error('Команде нужны сессия, номер состояния и номер запроса.')
      const result = await game.table[method](arg)
      if (method === 'dispatch' && result.ok && !result.duplicate &&
          ['excursion', 'replaceTrip', 'returnTrip'].includes(arg.kind)) autosave?.moved()
      // The authoritative view is already included in the sequenced snapshot.
      const { view, ...receipt } = result
      return receipt
    }
    // Playback and a file upload may overlap. The exchange service checks
    // the session and grants independently of document-changing operations.
    if (method === 'exchange' && (arg?.op === 'music.chunk' || arg?.op === 'upload.chunk'))
      return game.exchange(arg.op, arg.payload, arg.sessionId)
    if (busy) throw Error('Дождитесь окончания предыдущей операции.')
    busy = true
    try {
      const output = await change(method, arg, before)
      if (['exchange', 'generators', 'generatorImport', 'generatorExport', 'editionInfo', 'compareSample', 'comparePrevious', 'editionProject', 'editionScript', 'editionJSON'].includes(method))
        return output
    } finally { busy = false }
  }

  return {
    get seq() { return seq },
    // Clearing an old disk error wakes the UI but does not change the game.
    get activity() { return activity },
    get port() { return current.connection === 'host' ? current.endpoint.port : null },
    get active() { return current.connection !== 'offline' },
    get playing() { return !!current.practice || ['local', 'host'].includes(current.connection) },
    get guest() { return !!joinPort || !current.practice && ['client', 'disconnected'].includes(current.connection) },
    get canSave() { return canSave() },
    archive: reason => canSave() ? autosave?.save(reason) : undefined,
    hostOffline() {
      if (current.connection === 'host') game.table.leave('hostOffline')
    },
    get busy() { return busy || game.transferring },
    get viewer() { return closed ? null : viewerScope(current) },
    get editionId() { return game.editionId },
    snapshot, wait, call, readImage, canReadGenerators,
    get art() { return art },
    project(before) {
      expect(before)
      if (joinPort) throw Error('Кампания доступна только ведущему.')
      return encodeProject(game.project())
    },
    download(before) {
      expect(before)
      if (joinPort) throw Error('Сохранить партию может ведущий.')
      return game.download()
    },
    close() {
      closed = true
      autosave?.close()
      for (const done of awaiting) done()
      game.close()
    },
  }
}
