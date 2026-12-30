import { restoreImports } from './party-imports.js'
import { applySavedWorkshop } from './workshop-layer.js'
import { playable } from './playable.js'
import { randomBytes, randomUUID } from 'node:crypto'
import { isDeepStrictEqual as same } from 'node:util'
import { buildForParty, encodePack, encodeSave } from '../packages/project/index.js'
import { record } from '../packages/project/src/checks.js'
import { createSession } from '../packages/engine/index.js'
import { createSessionChanges } from './session-changes.js'
import { generatorAssets, restoreLibrary, saveLibrary, transferLibrary } from './generator-library.js'
import { restoreExcursion } from './excursion.js'

// The outer save belongs to the project as distributed. Its private manifest
// selects the exact effective rules, including disabled and skipped layers.
function settings(source, basis, stored) {
  if (stored === undefined) return { build: basis }
  if (!basis.packManifest) throw Error('Конфигурация пакетов не соответствует проекту.')
  record(stored, 'packChoices', ['version', 'buildId', 'manifest', 'choices'])
  const { choices } = stored
  const build = choices === undefined ? basis : buildForParty(source, choices)
  if (stored.version !== 1 || build.id !== stored.buildId || !same(build.packManifest, stored.manifest))
    throw Error('Состав или приоритеты пакетов не совпадают. Откройте исходную сборку.')
  return { build, choices }
}

export function prepareParty({ source, basis, state, sample, seed }) {
  const { excursion: side, imports: storedImports, generatorLibrary, sessionChanges, sessionHistory, packChoices, workshop: savedWorkshop, ...base } = state ?? {}
  if (state && base.buildId !== basis.id) throw Error('Нужна исходная сборка кампании.')
  const imports = restoreImports(source, storedImports)
  const effective = imports?.source ?? source
  const root = imports?.basis ?? basis
  if (state && root.packManifest && packChoices === undefined)
    throw Error('В сохранении отсутствует состав пакетов. Откройте исходную сборку.')
  const { build: stock, choices } = settings(effective, root, packChoices)
  const { build, workshop } = applySavedWorkshop(stock, effective, choices, savedWorkshop)
  if (!playable(build.scene)) throw Error('В кампании нет участников. Добавьте их в NP Maker.')
  const startSeed = seed ?? randomBytes(4).readUInt32LE()
  const session = createSession(build, state === undefined
    ? { seed: startSeed } : { state: { ...base, buildId: build.id } })
  const changes = createSessionChanges(build, sessionChanges, sessionHistory)
  const home = { build, stock, workshop, imports, basis, choices, session, source, sample, changes,
    ...(state === undefined && { startSeed }) }
  const assets = restoreLibrary(home, generatorLibrary, side?.options?.template)
  const entry = sessionChanges?.changes.find(row => row.kind === 'library')
  if (entry && !same(entry.templates, home.library?.templates))
    throw Error('Библиотека сохранения отличается от правки ведущего.')
  // Old saves only carried generatorLibrary. They remain playable without
  // attributing their contents to whoever happened to open the file today.
  const trip = side === undefined ? null : restoreExcursion(home, side, assets)
  return { home, trip }
}

export function partySnapshot(home, trip) {
  const state = home.session.save()
  const { build, stock = build, basis, choices, workshop } = home
  if (home.imports) {
    state.buildId = basis.id
    state.imports = structuredClone(home.imports.saved)
  }
  if (workshop) {
    state.buildId = basis.id
    state.workshop = { stockId: stock.id, buildId: build.id, layer: structuredClone(workshop) }
  }
  if (stock.packManifest) {
    state.buildId = basis.id
    state.packChoices = {
      version: 1, buildId: stock.id, manifest: structuredClone(stock.packManifest),
      ...(choices !== undefined && { choices: structuredClone(choices) }),
    }
  }
  const changes = home.changes.save()
  if (changes) state.sessionChanges = changes
  const history = home.changes.history()
  if (history) state.sessionHistory = history
  if (trip) state.excursion = { version: 1, options: trip.details.options, state: trip.session.save() }
  return saveLibrary(state, home, trip)
}

export function partyBytes(home, trip) {
  return encodeSave(home.basis, partySnapshot(home, trip))
}

export function proposedParty(home, { build, session, source, sample, basis = build, choices, startSeed, stock = build, workshop,
  imports = source === home.source ? home.imports : undefined }, { accessEdit = false } = {}) {
  const library = transferLibrary(home, build)
  const next = {
    basis, build, stock, workshop, imports, choices, source, session, sample, startSeed, library,
    changes: home.changes.rebase(build, { accessEdit }),
    ...(library && { libraryStamp: randomUUID() }),
  }
  // Transfer compatibility, hidden references and combined size are checked
  // on a detached world before the caller can replace the active room.
  partyBytes(next)
  return next
}

export function previewSelection(home, keys) {
  if (!Array.isArray(keys) || !keys.length || new Set(keys).size !== keys.length)
    throw Error('Выберите изменения для экспорта.')
  const rows = new Map(home.changes.list().map(row => [row.key, row]))
  const items = keys.map(key => {
    const row = rows.get(key)
    if (!row || row.excluded) throw Error('Нужная правка удалена или исключена. Проверьте выбор.')
    return row.label
  })
  return { ...home.changes.preview(keys), items }
}

export function selectedMaterial(home, { keys, name = 'Изменения ведущего', priority = 0, conflict_policy = 'fluid' }) {
  const { entities, ui, generators, assetIds, items } = previewSelection(home, keys)
  if (!Object.keys(entities).length && !generators.length)
    throw Error('Изменён только порядок или состав библиотеки. В пакете нет новых определений.')
  const available = generatorAssets(home)
  const assets = Object.fromEntries(assetIds.map(id => {
    if (!Object.hasOwn(available, id)) throw Error('Проверьте изображения выбранных правок.')
    return [id, available[id]]
  }))
  const id = 'session-' + randomUUID()
  const bytes = encodePack({
    format: 2, id, version: '1.0.0', name, priority, conflict_policy,
    ...(Object.keys(entities).length && { entities }),
    ...(Object.keys(ui.entities).length && { ui }),
    ...(generators.length && { generators }),
    ...(assetIds.length && { assets }),
  })
  return { bytes, items, name: id + '.nppack' }
}
