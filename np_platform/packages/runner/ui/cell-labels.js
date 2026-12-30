import { t } from '../locale.js'

// Local view preference. Never sent to a campaign, a save or another player.
export const labelModes = [
  ['auto', t('Авто'), t('Подпись автора или цена, если она отличается от 1. При отдалении текст исчезает.')],
  ['price', t('Цена прохода'), t('Базовая цена каждой проходимой клетки, включая 1.')],
  ['terrain', t('Местность'), t('Короткие названия из легенды. Полное название видно при наведении.')],
  ['badge', t('Подписи автора'), t('Только пометки, заданные для местности в Maker.')],
  ['coords', t('Координаты'), t('Сначала столбец X, затем строка Y. Отсчёт начинается с нуля.')],
  ['off', t('Без подписей'), t('Остаются рельеф, фигуры, метки ведущего и рисунки.')],
]
export const isLabelMode = value => labelModes.some(([id]) => id === value)

const storageKey = profile => 'np.runner.cellLabels.v1.' + profile
export function readLabelMode(profile, storage) {
  try {
    const value = (storage ?? window.localStorage).getItem(storageKey(profile))
    if (isLabelMode(value)) return value
  } catch { /* local storage can be disabled */ }
  return 'auto'
}
export function writeLabelMode(profile, value, storage) {
  if (!isLabelMode(value)) return false
  try {
    ;(storage ?? window.localStorage).setItem(storageKey(profile), value)
    return true
  } catch { return false }
}

export const fontSize = size => Math.min(12, Math.max(9, Math.round(size * .21)))

function shortName(label, count) {
  if (!label) return ''
  const text = [...label]
  if (text.length <= count) return label
  const words = label.trim().split(/\s+/)
  if (words.length > 1 && words.length <= count)
    return words.map(word => [...word][0]).join('').toUpperCase()
  return text.slice(0, count - 1).join('') + '…'
}

// Both renderers use exactly the same data, already filtered for this viewer.
// Do not crop a number, a pair of coordinates, or an author's code to make it fit.
export function cellLabel(mode, { cost, surface, entity, light, x, y }, size, backdrop = false) {
  if (!light || entity || mode === 'off' || (mode === 'auto' && size < 40)) return ''
  const price = cost > 0 ? String(cost) : ''
  const font = fontSize(size)
  const width = size - 7
  let value
  switch (mode) {
    case 'auto': {
      // Some terrain catalogues store the default price as a badge too.
      // Keep that explicit badge in author/price modes, not on every tile.
      const badge = surface?.badge?.trim()
      value = badge && badge !== '1' ? badge : (!backdrop && cost !== 1 ? price : '')
      break
    }
    case 'price': value = price; break
    case 'badge': value = surface?.badge; break
    case 'coords': value = x + ',' + y; break
    case 'terrain': value = shortName(surface?.label, Math.max(2, Math.floor(width / (.8 * font)))); break
    default: return ''
  }
  if (!value) return ''
  const units = /^[\d.,+e-]+$/i.test(value) ? value.length * .58 : [...value].length * .8
  return units * font <= width + 1 ? value : ''
}
