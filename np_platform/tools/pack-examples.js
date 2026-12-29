import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { example } from '../desktop/examples.js'
import { exportPack, exportProject, upgradePacks } from '../packages/project/index.js'

const portraits = new URL('../web/portraits/', import.meta.url)
const portrait = (name, data) => ({ name, mime: 'image/png', data: data.toString('base64') })

export async function examplePacks() {
  const { upgraded: source } = upgradePacks(await example('lighthouse', portrait, portraits))
  source.id = 'lighthouse-packs'
  source.name = 'Маяк · цена настройки'
  source.version = '1.0.0'
  source.description = 'Ира идёт дважды вправо и передаёт ключ Льву. Завершите ход Иры. Лев дважды настраивает щит. Цена зависит от приоритета пакетов.'

  const { Техник, Ключ } = source.rules.types
  const { ui } = source.campaign
  ui.parameters = ['ira', 'lev'].map(id => ({
    id, field: 'подготовка', hint: 'Запас сил в начале хода равен подготовке плюс 2.',
  }))
  // При переносе живой партии расход и готовность сохраняются в мире.
  // Меняются вычисляемая цена и подпись линзы для следующего действия.
  Техник.fields.ценаНастройки = { type: 'Number', calc: 2 }
  Техник.fields.линза = { type: 'String', calc: "'Обычная'" }
  Ключ.grants.Настроить.cost.силы = 'self.ценаНастройки'
  ui.fields.Техник.ценаНастройки = { label: 'Цена настройки', compact: true, visibility: 'public' }
  ui.fields.Техник.линза = { label: 'Линза' }
  ui.actions.Настроить.hint = 'Посмотрите цену настройки на листе техника. Настройте щит маяка дважды.'

  const lens = {
    format: 2, id: 'light-lens', name: 'Лёгкая линза', version: '1.0.0', priority: 10, conflict_policy: 'atomic',
    rules: { types: { Техник: { fields: {
      ценаНастройки: { calc: 1 }, линза: { calc: "'Лёгкая'" },
    } } } },
  }
  const meter = {
    format: 2, id: 'power-meter', name: 'Счётчик сил', version: '1.0.0', priority: 10, conflict_policy: 'fluid',
    rules: { types: { Техник: { fields: {
      ценаНастройки: { calc: 2 },
      настроек: { type: 'Number', calc: 'floor(self.силы / self.ценаНастройки)' },
    } } } },
    ui: { fields: { Техник: { настроек: { label: 'Настроек по запасу сил' } } } },
  }
  // Портрет из библиотеки переносим в самостоятельный пакет вместе со шкалой.
  // При отключении этого пакета базовая кампания не ссылается на его файлы.
  const gauge = {
    format: 2, id: 'signal-scale', name: 'Шкала сигнала', version: '1.0.0', priority: 0, conflict_policy: 'fluid',
    rules: { types: { Щит: { fields: {
      процент: { type: 'Number', calc: 'self.готовность * 50' },
    } } } },
    assets: { panel: source.assets.panel },
    ui: {
      entities: { panel: { portrait: 'panel' } },
      fields: { Щит: { процент: { label: 'Сигнал, %', compact: true } } },
    },
  }
  delete source.assets.panel
  delete ui.entities.panel.portrait
  const packs = [lens, meter, gauge]
  source.packs = structuredClone(packs)
  return { source, packs }
}

export async function packExamples(folder) {
  const { source, packs } = await examplePacks()
  await exportProject(join(folder, source.id + '.npprj'), source)
  for (const pack of packs) await exportPack(join(folder, pack.id + '.nppack'), pack)
}

// All three distributions use the same self-contained exercise and fragments.
export async function exportPackSamples(root) {
  const folder = join(root, 'packs')
  await mkdir(folder)
  await packExamples(folder)
  const guide = await readFile(new URL('../docs/PACK-EXAMPLES.md', import.meta.url), 'utf8')
  const text = guide.split('## Для сборки')[0].trimEnd().split(/\r?\n/).flatMap(line => {
    if (line.startsWith('| ---')) return []
    if (!line.startsWith('| ')) return [line]
    const [file, rank, effect] = line.slice(1, -1).split('|').map(cell => cell.trim())
    return file === 'Файл' ? ['Пакеты упражнения'] : [`• ${file} · приоритет ${rank}`, '  ' + effect]
  }).join('\n').replace(/^#{1,2} /gm, '').replace(/\*\*|`/g, '')
  await writeFile(join(folder, 'Маяк.txt'), text + '\n', { flag: 'wx' })
  const sample = await readFile(new URL('../docs/samples/lighthouse-conflicts.txt', import.meta.url))
  await writeFile(join(folder, 'lighthouse-conflicts.txt'), sample, { flag: 'wx' })
}
