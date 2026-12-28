import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { encodeGenerator } from '../desktop/generator-file.js'
import { encodeProject, readProject } from '../packages/project/index.js'

// Two authored data sets using the public template format. The generator and
// the applications never branch on their names, layouts or campaign ID.
const files = new URL('../examples/', import.meta.url)
const sector = (a, b, c, d, e) => Array(5).fill([a, b, c, d, e]).flat()
const courtyard = [
  0, 0, 0, 0, 0,
  0, 90, 50, 90, 0,
  30, 80, 100, 80, 30,
  0, 90, 50, 90, 0,
  0, 0, 0, 0, 0,
]

const archive = {
  name: 'Орбитальный архив', layout: 'rooms', grid: 'auto', size: 'medium',
  density: 58, fog: true, radius: 4, backgrounds: [],
  palette: [
    { label: 'Переборка', weight: 100, color: '#283951', cost: 0, kind: 'wall', opaque: true },
    { label: 'Технический пол', weight: 94, color: '#718898', cost: 1, kind: 'floor' },
    { label: 'Хладагент', weight: 16, color: '#3e7887', cost: 2, kind: 'water',
      badge: '−°', heat: sector(0, 0, 20, 70, 100) },
    { label: 'Аварийный свет', weight: 4, color: '#b06d4d', cost: 1, kind: 'road', zone: 'edge' },
  ],
  siteCount: 2,
  sites: [
    { label: 'Шлюз', weight: 100, zone: 'start', secret: 'Внешняя камера видела стыковку корабля без опознавательных знаков.' },
    { label: 'Антенна', weight: 65, zone: 'far', secret: 'Передатчик шлёт автоматический сигнал на частоте старой спасательной службы.' },
    { label: 'Теплица', weight: 35, zone: 'center', secret: 'В невесомости висит вода. Кто-то только что сорвал ягоду.' },
  ],
  entityCount: 6,
  entities: [
    { label: 'Хранитель', interaction: 'talk', icon: 'chat', weight: 70, min: 1, max: 1, zone: 'start',
      description: '«Здесь осталась одна живая запись. Вы ещё можете её услышать».',
      secret: 'Голос принадлежит бывшему оператору. Он хочет, чтобы спасли его архив.' },
    { label: 'Рубильник', interaction: 'toggle', icon: 'hammer', weight: 70, min: 1, max: 1,
      description: 'За стеной щёлкает реле.', secret: 'Ведущий решает, какой отсек получает питание.' },
    { label: 'Катушка', interaction: 'take', icon: 'bag', weight: 80, min: 1, max: 4,
      heat: sector(0, 20, 65, 90, 100), description: 'Магнитная лента уцелела. На ней записан позывной станции.' },
    { label: 'Считыватель', interaction: 'inspect', icon: 'eye', weight: 35, min: 1, max: 3,
      description: 'Над клавиатурой выбит номер спасательного корабля.', secret: 'Сверьте номер с позывным на ленте.' },
  ],
}

const exchange = {
  name: 'Торги во дворе', layout: 'open', grid: 'auto', size: 'medium',
  density: 0, fog: false, radius: 5, backgrounds: [{ asset: 'court', weight: 100 }],
  palette: [{ label: 'Площадь', weight: 100, kind: 'floor', cost: 1, color: '#9b866a' }],
  siteCount: 2,
  sites: [
    { label: 'Прилавок', weight: 90, heat: courtyard, secret: 'Среди покупателей заметен посыльный с фальшивой печатью.' },
    { label: 'Сбор пошлины', weight: 80, heat: courtyard, secret: 'Покажите купчую, и сборщик назовёт владельца груза.' },
  ],
  entityCount: 5,
  entities: [
    { label: 'Купец', interaction: 'talk', portrait: 'merchant', weight: 100, min: 1, max: 1, heat: courtyard,
      description: '«Узнаёте этот знак? Точно такой был на пропавшем тюке».',
      secret: 'Он не хочет, чтобы покупатели заметили, что залог уже взят.' },
    { label: 'Купчая', interaction: 'take', icon: 'book', weight: 100, min: 1, max: 1, heat: courtyard,
      description: 'На бумаге осталась половина восковой печати.' },
    { label: 'Тюк', interaction: 'inspect', icon: 'bag', weight: 75, min: 1, max: 3, heat: courtyard,
      description: 'Видна кромка ткани, вышитая серебром.' },
    { label: 'Весы', interaction: 'toggle', icon: 'coin', weight: 25, min: 0, max: 2, heat: courtyard,
      description: 'Чаша скрипит и медленно опускается.', secret: 'К дну одной из чаш приклеена монета.' },
  ],
}

export async function generatorSamples() {
  const image = async (url, name, mime) => ({ name, mime, data: (await readFile(url)).toString('base64') })
  const assets = {
    court: await image(new URL('art/tidegate-court.jpg', files), 'Двор.jpg', 'image/jpeg'),
    merchant: await image(new URL('../web/portraits/bartender.png', import.meta.url), 'Купец.png', 'image/png'),
  }
  const game = await readProject(fileURLToPath(new URL('travel-five.json', files)))
  game.id = 'two-detours'
  game.name = 'Две вылазки'
  game.description = 'Откройте меню ведущего и выберите «Вне плана» → «Шаблоны стола». В основной кампании действуют правила «Пяти путников».'
  game.rules.grid = 'both'
  game.assets = assets
  game.campaign.generators = structuredClone([archive, exchange])
  return game
}

export async function exportGeneratorSamples(dir) {
  const samples = await generatorSamples()
  const folder = join(dir, 'templates')
  await mkdir(folder, { recursive: true })
  const write = (name, data) => writeFile(join(folder, name), data, { flag: 'wx' })
  const [station, market] = samples.campaign.generators
  await write('archive.npgen', encodeGenerator({ template: station }))
  await write('market.npgen', encodeGenerator({ template: market, assets: samples.assets }))
  await write('two-detours.npprj', encodeProject(samples))
}
