import { randomUUID } from 'node:crypto'
import { validateGenerator, validateGenerators } from '../packages/project/generators.js'
import { record } from '../packages/project/src/checks.js'
import { checkJson } from '../packages/project/src/json.js'
import { checkAssets } from '../packages/project/src/assets.js'
import { excursionSources } from './excursion-entities.js'
import { decodeGenerator, encodeGenerator, freshImage, imageIds, sameImage } from './generator-file.js'

export function sourceGrid(home, view) {
  return view.map?.grid ?? (home.build.grid === 'hex' ? 'hex' : 'square')
}

export function controllerOf(view, previous, id) {
  const active = previous?.roster.includes(id) ? previous : view
  return !active.pending.includes(id) && active.assignments[id]
}

function context(build, assets) {
  return { policy: build.grid ?? 'square', assets, entities: build.script.entities }
}

// The campaign, the table library and the open trip have separate lifetimes.
// Keeping referenced extras on each owner lets a trip survive deletion or
// editing of its template. A save contains at most one copy of each image.
function selected(build, templates, assets) {
  const result = []
  for (const id of imageIds(templates)) {
    if (!Object.hasOwn(build.assets, id)) result.push([id, assets[id]])
  }
  return Object.fromEntries(result)
}

export function generatorAssets(home, trip, added = {}) {
  const assets = { ...home.build.assets, ...home.library?.assets, ...trip?.art }
  checkAssets(record(added, 'assets'))
  for (const [id, image] of Object.entries(added)) {
    if (Object.hasOwn(assets, id)) {
      if (!sameImage(assets[id], image)) throw Error('У изображения уже есть другая версия. Добавьте его заново.')
    } else assets[id] = structuredClone(image)
  }
  return assets
}

export function tripArt(home, template, assets) {
  if (!template) return {}
  validateGenerator(template, context(home.build, assets))
  const art = selected(home.build, [template], assets)
  checkAssets({ ...home.build.assets, ...home.library?.assets, ...art })
  return art
}

function library(build, templates, assets) {
  validateGenerators(templates, context(build, assets))
  const art = selected(build, templates, assets)
  checkAssets({ ...build.assets, ...art })
  return { templates: structuredClone(templates), assets: art }
}

function stamp(home, trip) {
  return (trip ?? home).session.view('gm').sessionId + '/' + (home.libraryStamp ?? 'original')
}

export function saveLibrary(state, home, trip) {
  const assets = { ...home.library?.assets, ...trip?.art }
  if (home.library || Object.keys(assets).length) {
    state.generatorLibrary = { version: 1, ...(home.library && { templates: home.library.templates }), assets }
  }
  return state
}

export function restoreLibrary(home, saved, template) {
  if (saved === undefined) return home.build.assets
  const data = record(saved, 'generatorLibrary', ['version', 'templates', 'assets'])
  if (data.version !== 1) throw Error('Неизвестная версия библиотеки вылазок.')
  const assets = generatorAssets(home, null, record(data.assets, 'generatorLibrary.assets'))
  if (data.templates !== undefined) home.library = library(home.build, data.templates, assets)
  const art = tripArt(home, template, assets)
  const used = { ...home.library?.assets, ...art }
  if (Object.keys(data.assets).some(id => !Object.hasOwn(used, id)))
    throw Error('В сохранении есть изображения без шаблона.')
  return assets
}

export function transferLibrary(home, build) {
  if (!home.library) return undefined
  const old = generatorAssets(home)
  for (const id of imageIds(home.library.templates)) {
    if (Object.hasOwn(build.assets, id) && !sameImage(old[id], build.assets[id]))
      throw Error('Новая редакция заменяет изображение из шаблона стола. Сохраните шаблон и сбросьте изменения библиотеки.')
  }
  return library(build, home.library.templates, old)
}

function catalog(home, trip, reuseAssets = false) {
  const view = home.session.view('gm'), previous = trip?.session.view('gm')
  const { projectId, name, grid: policy = 'square' } = home.build
  const actors = view.roster.filter(id => {
    const figure = view.entities[id]
    return figure && !figure.hidden && (!view.map || figure.position)
  }).map(id => ({
    id, label: view.entities[id].label, assigned: !!controllerOf(view, previous, id),
  }))
  const assets = generatorAssets(home, trip)
  return {
    projectId, name, policy, grid: sourceGrid(home, view), actors,
    templates: structuredClone(home.library?.templates ?? home.build.generators ?? []),
    // A write with the current stamp already has the source images and all
    // additions. A list of retained keys avoids sending 4K images again.
    ...(reuseAssets ? { assetIds: Object.keys(assets) } : { assets: structuredClone(assets) }),
    entities: excursionSources(home, view),
    stamp: stamp(home, trip), customized: !!home.library,
  }
}

export function manageGenerators(home, trip, op, payload, commit) {
  if (op === 'catalog') return catalog(home, trip)
  if (op === 'decode') return decodeGenerator(payload, generatorAssets(home, trip))
  if (op === 'image') return freshImage(payload.asset)
  if (op === 'encode') return encodeGenerator({
    template: payload.template, assets: generatorAssets(home, trip, payload.assets),
    entities: excursionSources(home),
  })
  if (op !== 'write' && op !== 'reset') throw Error('Нет такого действия с шаблонами.')
  if (payload.stamp !== stamp(home, trip))
    throw Error('Библиотека или партия изменилась. Откройте шаблоны заново.')
  let next
  if (op === 'write') {
    const assets = generatorAssets(home, trip, payload.assets)
    next = library(home.build, checkJson(payload.templates, 'templates'), assets)
    checkAssets({ ...home.build.assets, ...next.assets, ...trip?.art })
  }
  const updated = { ...home, library: next, libraryStamp: randomUUID() }
  commit(updated)
  return catalog(updated, trip, payload.reuseAssets === true)
}
