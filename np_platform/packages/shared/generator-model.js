// Shared by Maker and the GM's table. No project, game state or DOM is
// retained here. The parent owns assets and decides when to commit a copy.
export const groups = {
  palette: { label: 'Рельеф', add: 'Добавить покрытие', limit: 16 },
  backgrounds: { label: 'Фоны', add: 'Добавить фон', limit: 8 },
  sites: { label: 'Точки', add: 'Добавить точку', limit: 16, count: 'siteCount', max: 9 },
  entities: { label: 'Объекты', add: 'Добавить объект', limit: 16, count: 'entityCount', max: 24 },
}
export const layouts = [
  ['river', 'Река и переправы'], ['rooms', 'Комнаты и проходы'],
  ['tunnels', 'Тоннели и пещеры'], ['open', 'Открытая площадка'],
]
export const surfaces = [
  ['grass', 'Трава', '#617a48'], ['forest', 'Лес', '#285842'],
  ['rock', 'Скалы', '#707677'], ['water', 'Вода', '#28678b'],
  ['road', 'Дорога', '#b08a55'], ['sand', 'Песок', '#d2b479'],
  ['marsh', 'Болото', '#536c55'], ['snow', 'Снег', '#c4d6dc'],
  ['floor', 'Пол', '#877053'], ['wall', 'Стена', '#393e44'],
  ['bridge', 'Мост', '#9d6243'], ['ruins', 'Руины', '#837b68'],
]
export const interactions = [
  ['inspect', 'Изучить'], ['take', 'Подобрать'], ['talk', 'Поговорить'], ['toggle', 'Переключить'],
]
export const zones = [
  ['any', 'Вся карта'], ['start', 'Ближе к старту'], ['far', 'Дальше от старта'],
  ['center', 'Ближе к центру'], ['edge', 'По краям'],
]

export function effectiveGrid(template, context) {
  if (template.grid !== 'auto') return template.grid
  if (context.policy === 'hex' || context.policy === 'square') return context.policy
  return context.grid === 'hex' ? 'hex' : 'square'
}

// Leave room for the suffix even at the UTF-16 limit. Never split a surrogate.
export function freeName(base, taken) {
  const name = base.trim() || 'Вылазка'
  const used = new Set(taken.map(value => String(value).trim().toLowerCase()))
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? '' : ' ' + i
    const stem = name.slice(0, 80 - suffix.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd()
    if (!used.has((stem + suffix).toLowerCase())) return stem + suffix
  }
}

export function quota(template, key) {
  const active = template[key].filter(row => row.weight > 0)
  if (key === 'sites') return { min: 0, max: Math.min(groups.sites.max, active.length) }
  const total = field => active.reduce((sum, row) => sum + (row[field] || 0), 0)
  return { min: total('min'), max: Math.min(groups.entities.max, total('max')) }
}

export function createRow(template, key, assets) {
  const labels = template[key].map(row => row.label)
  if (key === 'backgrounds') {
    const ids = Object.keys(assets)
    return { asset: ids.find(id => !template.backgrounds.some(b => b.asset === id)) || ids[0] || '', weight: 50 }
  }
  if (key === 'palette') {
    const [kind, label, color] = surfaces.find(([k]) => !template.palette.some(row => row.kind === k)) || surfaces[0]
    return { label: freeName(label, labels), kind, color, cost: kind === 'wall' ? 0 : 1, weight: 50 }
  }
  if (key === 'sites') return { label: freeName('Новая точка', labels), weight: 50 }
  return { label: freeName('Новый объект', labels), min: 0, max: 1, interaction: 'inspect', weight: 50 }
}

// A first entry should appear in the preview. From then on preserve the
// chosen total, unless a deliberate list change makes it impossible.
export function changeRows(template, key, index, action, assets) {
  const rows = template[key]
  const { count, limit } = groups[key]
  if (action === 'up' || action === 'down') {
    const target = index + (action === 'up' ? -1 : 1)
    if (!rows[target] || !rows[index]) return index
    rows.splice(target, 0, ...rows.splice(index, 1))
    return target
  }
  if (action === 'remove') {
    rows.splice(index, 1)
    index = Math.max(0, Math.min(index, rows.length - 1))
  } else {
    if (rows.length >= limit) return index
    const row = action === 'copy' ? structuredClone(rows[index]) : createRow(template, key, assets)
    if (action === 'copy' && row.label) row.label = freeName(row.label, rows.map(item => item.label))
    index = action === 'copy' ? index + 1 : rows.length
    rows.splice(index, 0, row)
  }
  if (count) {
    const { min, max } = quota(template, key)
    if (min <= max) {
      const first = action === 'add' && rows.length === 1
      template[count] = Math.max(min, Math.min(max, first ? 1 : template[count]))
    }
  }
  return index
}

export function generatorAssets(template) {
  const ids = new Set()
  for (const [group, key] of [['backgrounds', 'asset'], ['entities', 'portrait']]) {
    if (Array.isArray(template?.[group]))
      for (const row of template[group]) if (row?.[key]) ids.add(row[key])
  }
  return ids
}

export function sectorLine(start, end) {
  const x = start % 5, y = Math.floor(start / 5)
  const dx = end % 5 - x, dy = Math.floor(end / 5) - y
  const n = Math.max(Math.abs(dx), Math.abs(dy), 1)
  return Array.from({ length: n }, (_, i) =>
    Math.round(y + dy * (i + 1) / n) * 5 + Math.round(x + dx * (i + 1) / n))
}

// A drag, a continuous slider adjustment or typing into one input is one
// edit. Snapshots contain just a small JSON template, never base64 images.
export class GeneratorDraft {
  constructor(template) {
    this.original = structuredClone(template)
    this.value = structuredClone(template)
    this.past = []
    this.future = []
  }

  edit(at, apply, token) {
    const before = structuredClone(this.value)
    apply(this.value)
    if (JSON.stringify(before) === JSON.stringify(this.value)) return false
    if (!token || token !== this.token) {
      this.past.push({ value: before, at })
      if (this.past.length > 100) this.past.shift()
    }
    this.token = token
    this.future.length = 0
    return true
  }

  travel(at, redo = false) {
    const from = redo ? this.future : this.past
    if (!from.length) return
    const entry = from.pop()
    const to = redo ? this.past : this.future
    to.push({ value: this.value, at })
    this.value = entry.value
    this.token = null
    return entry.at
  }

  reset(at) {
    return this.edit(at, () => { this.value = structuredClone(this.original) })
  }
}
