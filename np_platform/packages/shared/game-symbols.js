// Shared, built-in NP pictograms. Only fixed SVG paths are rendered.
import { russian } from './wording.js'

export function gameIconChoices(t = russian) {
  return [
    ['route', t('Маршрут'), 'M7 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm0 0h9a3 3 0 0 1 0 6H8a3 3 0 0 0 0 6h13m-4-4 4 4-4 4'],
    ['aim', t('Цель'), 'M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM2 12h6m8 0h6M12 2v6m0 8v6m0-10h.1'],
    ['chest', t('Сундук'), 'M3 19V9q0-5 5-5h8q5 0 5 5v10zM3 10h18M7 4v15M17 4v15M11 10h2v4h-2Z'],
    ['star', t('Звезда'), 'm12 2 3 7 7 .5-5.5 5 2 7-6.5-4-6.5 4 2-7-5.5-5L9 9Z'],
    ['compass', t('Компас'), 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M17 6l-3 8-7 4 3-8Zm-7 4 4 4'],
    ['crown', t('Корона'), 'M3 7l5 4 4-7 4 7 5-4-2 12H5zM5 16h14'],
    ['book', t('Книга'), 'M12 6Q7 2 2 5v15q5-3 10 0 5-3 10 0V5q-5-3-10 1v14M5 8l4 1m-4 3 4 1m6-4 4-1m-4 5 4-1'],
    ['chat', t('Разговор'), 'M5 4h14q3 0 3 3v7q0 3-3 3h-7l-6 4v-4H5q-3 0-3-3V7q0-3 3-3ZM7 9h10M7 13h6'],
    ['group', t('Группа'), 'M9 8a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm12 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM1 19v-2q5-8 10 0v2Zm12 0v-2q5-8 10 0v2Z'],
    ['link', t('Связь'), 'M10 7l3-3a5 5 0 0 1 7 7l-3 3M7 10l-3 3a5 5 0 0 0 7 7l3-3M8 16l8-8'],
    ['eye', t('Глаз'), 'M1 12q11-16 22 0-11 16-22 0ZM8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0'],
    ['map', t('Карта'), 'M2 5l7-3 6 3 7-3v17l-7 3-6-3-7 3ZM9 2v17M15 5v17'],
    ['time', t('Часы'), 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 6v6l4 3'],
    ['dice', t('Кубик'), 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM7 7h1m8 0h1m-6 5h2m-6 5h1m8 0h1'],
    ['plus', t('Плюс'), 'M4 12h16M12 4v16'],
    ['waves', t('Волны'), 'M2 6q2 3 5 0t5 0 5 0 5 0M2 12q2 3 5 0t5 0 5 0 5 0M2 18q2 3 5 0t5 0 5 0 5 0'],
    ['sword', t('Меч'), 'M5 16 17 4l4-1-1 4L8 19zm-2-2 7 7M6 18l-3 3'],
    ['shield', t('Щит'), 'M12 2q4 4 9 4 0 11-9 16Q3 17 3 6q5 0 9-4ZM12 6v11'],
    ['bow', t('Лук'), 'M3 3q18 1 18 18Zm1 17L20 4m-6 0h6v6M4 16v4h4'],
    ['flask', t('Склянка'), 'M8 3h8m-6 0v7l-6 9q-1 2 2 2h12q3 0 2-2l-6-9V3M8 15h8'],
    ['fire', t('Огонь'), 'M12 22Q1 19 6 8l3 4q4-6 1-10 9 4 7 11l2-3q4 10-7 12Zm0 0q-4-3 1-9 4 6-1 9Z'],
    ['flag', t('Флаг'), 'M5 22V3m0 1c6-4 9 4 16 0l-3 5 3 4c-7 4-10-4-16 0M2 22h7'],
    ['coin', t('Монета'), 'M19 7q0-4-8-4T3 7q0 4 8 4t8-4ZM3 7v9q0 4 8 4t8-4V7M3 12q0 4 8 4t8-4'],
    ['bag', t('Мешок'), 'M8 4h8l-2 5q12 11 2 12H8Q-2 20 10 9zM8 9h8m-5 4 2 4'],
    ['hammer', t('Молот'), 'm5 7 5-5 10 10-5 5-4-4-8 8-2-2 8-8Zm10 8 3-3'],
    ['leaf', t('Лист{icon}', { icon: '' }), 'M5 19Q-1 7 21 3q-3 22-16 16ZM3 21 16 9m-6 6h5'],
    ['stairs', t('Ступени'), 'M2 19h5v-5h5V9h5V4h5M4 9l5-5H4m5 0v5'],
  ]
}

// Maker always uses the original captions, including after a Runner import.
export const gameIcons = gameIconChoices()
export const gamePaths = Object.fromEntries(gameIcons.map(([key, , d]) => [key, d]))

export function lineIcon(d, size) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', size)
  svg.setAttribute('height', size)
  svg.setAttribute('aria-hidden', 'true')
  path.setAttribute('d', d)
  svg.append(path)
  return svg
}
