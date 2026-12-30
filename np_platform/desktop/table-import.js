import { readJSON } from '../packages/project/index.js'
import { decodeImport, isSourceDocument, sourceType, verifyPlainImport } from '../web/import-media.js'
import { importCatalog, prepareImport, readImport, removeBackground } from './import-files.js'
import { importLayer } from './party-imports.js'
import { proposedParty } from './party-state.js'
import { workshopBuild } from './workshop-layer.js'
import { record } from '../packages/project/src/checks.js'

function context({ build, stock, session, choices, workshop }) {
  return { build, stock, view: session.view('gm'), choices, workshop }
}

const active = home => home.imports?.source ?? home.source

export async function inspectUpload(home, upload) {
  let { name, mime, data } = upload
  if (isSourceDocument(name)) {
    data = mime === sourceType ? await decodeImport(data, readJSON) : verifyPlainImport(data)
  }
  const material = readImport(name, data)
  const catalog = importCatalog(active(home), material, context(home))
  return { material, catalog }
}

export function prepareMaterial(home, material, edit, people) {
  const remove = edit.kind === 'removeBackground'
  record(edit, 'Импорт', remove ? ['kind'] : ['kind', 'material', 'selection'])
  const result = remove ? removeBackground(active(home), context(home))
    : prepareImport(active(home), material, edit.selection, context(home))
  const { build: stock, choices, title, lines, id, kind } = result
  const workshop = result.workshop ?? home.workshop
  const imports = importLayer(home.source, result.source) ?? null
  const build = workshopBuild(stock, result.source, choices, workshop)
  if (build.id === home.build.id) throw Error('Выбранный материал уже используется без изменений.')
  const { session } = home.session.workshop(home.build, build, { replaceMap: kind === 'map' })
  for (const seat of people()) session.view(seat.gm ? 'gm' : seat.id)
  const { source, basis, sample, startSeed } = home
  const next = proposedParty(home, { source, basis, sample, startSeed, imports, build, stock, workshop, session, choices })
  return { next, preview: { title, lines, kind, ...(id && { id }) } }
}
