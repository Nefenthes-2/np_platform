// Display settings only. They never change the board, the rules or any player's rights.
export const shapes = [['square', 'Квадрат'], ['circle', 'Круг'], ['hex', 'Гекс']]
export const themes = [['emerald', 'Изумруд'], ['night', 'Полночь'], ['garnet', 'Гранат'], ['daylight', 'Дневной свет']]

export function appearance(data) {
  return {
    shape: shapes.some(([id]) => id === data?.shape) ? data.shape : 'square',
    theme: themes.some(([id]) => id === data?.theme) ? data.theme : 'emerald',
    brightness: Number.isFinite(data?.brightness) ? Math.min(140, Math.max(60, Math.round(data.brightness))) : 100,
  }
}

export function displayAppearance(root, { shape, theme, brightness }) {
  if (root.dataset.npShape !== shape) root.dataset.npShape = shape
  if (root.dataset.npTheme !== theme) root.dataset.npTheme = theme
  if (root.dataset.npBrightness !== String(brightness)) root.dataset.npBrightness = String(brightness)
  const percent = brightness + '%'
  if (root.style.getPropertyValue('--np-brightness') !== percent) root.style.setProperty('--np-brightness', percent)
}
