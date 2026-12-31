import { isDeepStrictEqual as same } from 'node:util'
import { buildProject, upgradePacks } from '../packages/project/index.js'
import { record } from '../packages/project/src/checks.js'

// Imported materials are private to the party. A grant for a save must not
// include the original project's assets, rules or unused template library.
// Only the following authoring slots can be extended by a live import.
const board = {
  map: { x: 'set', y: 'set', grid: 'set', terrain: 'set', landscape: 'set', fog: 'set',
    presence: 'set', background: 'set', backgroundFit: 'set', pieces: 'append' },
  zones: 'set',
}
const fields = {
  packs: 'append', assets: { '*': 'new' },
  campaign: {
    entities: { '*': 'new' }, templates: 'append', map_bindings: { '*': 'detach' },
    ui: { entities: { '*': 'card' } },
    scene: { ...board, participants: 'append', hidden: 'append', atlas: { boards: { '*': board } } },
  },
}

const requireValid = condition => {
  if (!condition) throw Error('Импортированные материалы не соответствуют этой партии.')
}

function field(shape, key, before) {
  requireValid(key !== '__proto__')
  const type = Object.hasOwn(shape, key) ? shape[key] : shape['*']
  requireValid(type)
  if (type !== 'card') return type
  return before === undefined ? 'new' : { portrait: 'set' }
}

// Missing keys leave the base untouched. A null clears an optional map
// property. Array additions store just the suffix, never the existing list.
function changes(before, after, shape) {
  const delta = {}
  for (const key of new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])) {
    const old = before && Object.hasOwn(before, key) ? before[key] : undefined
    const next = after && Object.hasOwn(after, key) ? after[key] : undefined
    if (same(old, next)) continue
    const type = field(shape, key, old)
    if (type === 'append') {
      requireValid(Array.isArray(next) && same(next.slice(0, old?.length ?? 0), old ?? []))
      delta[key] = next.slice(old?.length ?? 0)
    } else if (typeof type === 'object') {
      delta[key] = changes(old, next, type)
    } else {
      requireValid(type !== 'new' || old === undefined)
      requireValid(type !== 'detach' || next === undefined)
      delta[key] = next ?? null
    }
  }
  return delta
}

function extend(before, delta, shape) {
  const out = { ...before }
  for (const [key, value] of Object.entries(record(delta, 'imports'))) {
    const old = Object.hasOwn(out, key) ? out[key] : undefined
    const type = field(shape, key, old)
    if (type === 'append') {
      requireValid(Array.isArray(value) && (old === undefined || Array.isArray(old)))
      out[key] = [...(old ?? []), ...value]
    } else if (typeof type === 'object') out[key] = extend(old, value, type)
    else if (value === null) {
      requireValid(type === 'detach' || ['background', 'backgroundFit', 'landscape'].includes(key))
      delete out[key]
    } else {
      requireValid(type === 'set' || (type === 'new' && old === undefined))
      out[key] = value
    }
  }
  return out
}

export function restoreImports(original, saved) {
  if (saved === undefined) return
  const { version, buildId, upgrade, ...delta } = structuredClone(record(saved, 'imports'))
  requireValid(version === 1 && typeof upgrade === 'boolean' && Object.keys(delta).length)
  requireValid(!upgrade || (original.pack_format !== 2 && delta.packs?.length))
  const base = upgrade ? upgradePacks(original).upgraded : original
  const source = extend(base, delta, fields)
  const basis = buildProject(source)
  requireValid(basis.id === buildId)
  return { source, basis, saved }
}

export function importLayer(original, current) {
  const upgrade = original.pack_format !== 2 && current.pack_format === 2
  const base = upgrade ? upgradePacks(original).upgraded : original
  const delta = changes(base, current, fields)
  if (!Object.keys(delta).length) return
  const basis = buildProject(current)
  const saved = { version: 1, buildId: basis.id, upgrade, ...delta }
  // Reject a change before installing it if it cannot be replayed exactly.
  const source = extend(base, delta, fields)
  requireValid(same(source, current) && buildProject(source).id === basis.id)
  return { source, basis, saved }
}

export function rebaseImports(original, imports) {
  if (!imports) return
  const { version, buildId, upgrade, ...delta } = imports.saved
  const base = upgrade && original.pack_format !== 2 ? upgradePacks(original).upgraded : original
  return importLayer(original, extend(base, delta, fields))
}
