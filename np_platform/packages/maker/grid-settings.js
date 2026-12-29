// Grid policy belongs to the project. Effective geometry is a view, never a
// reason to annotate every legacy map when opening a project.
import { gridKind } from '../engine/grid.js'
import { assetOf, check, list, own, record, sceneBoards, set } from './model.js'

export const shapes = [['square', 'Квадраты'], ['hex', 'Шестиугольники']]
export const policies = [
  ['square', 'Только квадраты'], ['hex', 'Только шестиугольники'], ['both', 'Оба варианта'],
]

export function resolvedMap(source, map = source.campaign.scene?.map) {
  if (!map || map.grid != null || source.rules.grid !== 'hex') return map
  return { ...map, grid: gridKind(source.rules.grid, map) }
}

export function checkPolicy(rules) {
  check(!own(rules, 'grid') || policies.some(([key]) => key === rules.grid),
    'В общих правилах выберите квадраты, шестиугольники или оба варианта.')
}

export function shapeProblem(policy, map) {
  if (!own(map, 'grid')) return ''
  if (!shapes.some(([key]) => key === map.grid)) return 'Выберите форму клеток карты.'
  if (policy !== 'both' && (policy ?? 'square') !== map.grid)
    return 'Форма клеток не разрешена правилами. Измените сетку карты или разрешите оба варианта в общих правилах.'
  return ''
}

export function gridChanges(source, policy) {
  checkPolicy({ grid: policy })
  const scene = source.campaign.scene
  const changes = []
  for (const [key, board] of sceneBoards(scene)) {
    const map = board?.map
    if (!record(map)) continue
    const before = gridKind(source.rules.grid, map)
    const conflict = !!shapeProblem(policy, map)
    const after = policy === 'both' ? before === 'hex' ? 'hex' : 'square' : policy
    const keepHex = policy === 'both' && before === 'hex' && !own(map, 'grid')
    if (conflict || keepHex || before !== after) {
      changes.push({ map, label: board.label || key || scene.id, conflict, before, after, keepHex })
    }
  }
  return changes
}

export function generatorConflicts(source, policy) {
  if (policy === 'both') return []
  return list(source.campaign.generators).filter(t =>
    (t?.grid === 'hex' || t?.grid === 'square') && t.grid !== policy)
}

export function writePolicy(source, policy, convert = false) {
  const changes = gridChanges(source, policy)
  const templates = generatorConflicts(source, policy)
  check(convert || !changes.some(c => c.conflict) && !templates.length,
    'Подтвердите смену формы клеток или выберите «Оба варианта».')
  for (const template of templates) template.grid = 'auto'
  for (const { map, conflict, keepHex } of changes) {
    if (conflict) delete map.grid
    if (keepHex) map.grid = 'hex'
  }
  if (own(source.rules, 'grid') || policy !== 'square') source.rules.grid = policy
}

// Keep explicit square on a no-op edit. Changing back to the default removes
// just the board override. No price, position, zone or script changes here.
export function writeShape(source, map, shape) {
  checkPolicy(source.rules)
  const issue = shapeProblem(source.rules.grid, { grid: shape })
  check(!issue, issue)
  if (!shapeProblem(source.rules.grid, map) && gridKind(source.rules.grid, map) === shape) return
  set(map, 'grid', shape === gridKind(source.rules.grid) ? undefined : shape)
}

export function mapSettingsErrors(source, map) {
  const errors = []
  const shape = shapeProblem(source.rules.grid, map)
  if (shape) errors.push({ code: 'MAP', path: 'campaign.scene.map.grid', message: shape })
  if (own(map, 'background') && (typeof map.background !== 'string' || !assetOf(source, map.background))) {
    errors.push({ code: 'MAP', path: 'campaign.scene.map.background',
      message: 'Изображение подложки не найдено. Выберите другое или уберите подложку в параметрах карты.' })
  }
  return errors
}
