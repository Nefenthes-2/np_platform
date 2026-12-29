import { basename, dirname, extname, join } from 'node:path'
import { checkAssets } from '../packages/project/src/assets.js'
import { encodeGenerator, readGenerator, writeGenerator } from './generator-file.js'
import { readFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import { readProject, writeProject, exportProject, exportEntity, readEntity, importEntity } from '../packages/project/index.js'
import { example, emptyProject, sampleFor } from './examples.js'

const projectTypes = [
  { name: 'Проект NP или правила', extensions: ['npprj', 'json', 'npscript'] },
  { name: 'Резервная копия NP', extensions: ['bak'] },
]
const progressTypes = [{ name: 'Сохранённая партия', extensions: ['npsave', 'bak'] }]
// Key order can affect rule evaluation, while pretty-printing does not.
const stamp = source => createHash('sha256').update(JSON.stringify(source)).digest('hex')

// Только основной процесс получает пути, выбранные через системный диалог.
// Renderer может запросить операцию над открытым документом или подбор нового.
export function documentActions(dialogs, game, portrait) {
  let document = null
  let activeDialog = false

  async function single(operation) {
    if (activeDialog) throw Error('Сначала завершите открытый диалог.')
    activeDialog = true
    try { return await operation() } finally { activeDialog = false }
  }

  async function choose() {
    const file = await dialogs.choose('Открыть project.json, проект или правила', projectTypes)
    if (!file) return null
    const source = await readProject(file)
    const folder = basename(file).toLowerCase() === 'project.json' ? dirname(file) : null
    return { source, folder }
  }

  async function canReplace() {
    const before = game.table.status()
    const online = !['local', 'offline'].includes(before.connection)
    if (!online && !game.dirty) return true
    const answer = before.practice
      ? await dialogs.confirm('Завершить тренировку?', 'Прогресс этой тренировки не сохраняется. Открыть другую партию?', 'Продолжить')
      : await dialogs.confirm('Сменить партию?', [
        before.connection === 'host' ? 'Комната закроется. Игроки отключатся.' :
          online ? 'Текущее соединение будет закрыто.' : '',
        game.dirty ? 'Несохранённые действия будут потеряны. Чтобы сохранить партию, нажмите «Отмена» и вернитесь к столу.' : '',
      ].filter(Boolean).join('\n'), 'Продолжить')
    if (!answer) return false
    const now = game.table.status()
    if (now.connection !== before.connection || now.view?.sessionId !== before.view?.sessionId ||
        now.view?.revision !== before.view?.revision)
      throw Error('Пока был открыт диалог, партия изменилась. Проверьте стол перед сменой игры.')
    return true
  }

  async function saveGenerator(name, bytes) {
    const path = await dialogs.destination('Сохранить шаблон с заметками ведущего', name, 'npgen')
    if (!path) return false
    await writeGenerator(path, bytes)
    return true
  }

  const operations = {
    exportGenerator(payload) {
      return saveGenerator(payload.template.name, encodeGenerator(payload))
    },
    async importGenerator(assets = {}) {
      const path = await dialogs.choose('Открыть шаблон вылазки', [
        { name: 'Шаблон NP', extensions: ['npgen'] },
        { name: 'Резервная копия NP', extensions: ['bak'] },
      ])
      return path ? readGenerator(path, assets) : null
    },
    async generators(op, payload = {}) {
      if (op === 'export') return saveGenerator(payload.template.name, game.generators('encode', payload))
      if (op === 'import') return operations.importGenerator(game.generators('catalog').assets)
      if (op === 'pickImage') {
        const asset = await operations.pickImage('background')
        return asset && game.generators('image', { asset })
      }
      if (!['catalog', 'write', 'reset'].includes(op)) throw Error('Нет такого действия с шаблонами.')
      return game.generators(op, payload)
    },
    async example(key, action) {
      if (key === 'guard' && action === 'edit') {
        const source = await readProject(fileURLToPath(new URL('../examples/guard.json', import.meta.url)))
        document = null
        return source
      }
      const source = await example(key, portrait)
      if (action === 'practice') {
        const { trainExample } = await import('./training.js')
        return await canReplace() ? trainExample(game, key, source) : null
      }
      if (action === 'play') return await canReplace() ? game.play(source, { sample: sampleFor(key) }) : null
      if (action !== 'edit') throw Error('Неизвестный режим открытия.')
      document = null
      return source
    },
    async blank() {
      document = null
      return emptyProject('campaign-' + randomUUID().slice(0, 8))
    },
    async open() {
      const selection = await choose()
      if (!selection) return null
      const { source, folder } = selection
      document = folder ? { id: source.id, folder, saved: stamp(source) } : null
      return source
    },
    async saveDraft(source, asCopy = false) {
      const same = !asCopy && document && document.id === source.id
      const folder = same ? document.folder : await dialogs.directory()
      if (!folder) return null
      const path = join(folder, 'project.json')
      if (same) {
        const latest = await readProject(folder)
        if (stamp(latest) !== document.saved)
          throw Error('Файл проекта изменился на диске. Сохраните копию в другую папку или откройте изменённый файл.')
      } else {
        const exists = await stat(path).then(() => true, error => {
          if (error.code !== 'ENOENT') throw error
          return false
        })
        if (exists && !await dialogs.confirm('Заменить project.json?',
          'В выбранной папке уже есть проект. При сохранении его содержимое изменится.\n\n' + path,
          'Заменить', { section: 'NP Maker' })) return null
      }
      await writeProject(folder, source)
      document = { id: source.id, folder, saved: stamp(source) }
      return { path }
    },
    async exportProject(source) {
      const path = await dialogs.destination('Экспорт проекта', source.name, 'npprj')
      if (!path) return null
      await exportProject(path, source)
      return { path }
    },
    async exportEntity(source, id) {
      const label = source.campaign?.ui?.entities?.[id]?.label || id
      const path = await dialogs.destination('Сохранить заготовку', label, 'npent')
      if (!path) return false
      await exportEntity(path, source, id)
      return true
    },
    async pickEntity() {
      const path = await dialogs.choose('Взять заготовку из файла', [
        { name: 'Заготовка NP', extensions: ['npent'] },
        { name: 'Резервная копия NP', extensions: ['bak'] },
      ])
      return path ? readEntity(path) : null
    },
    importEntity(source, template, options) {
      return importEntity(source, template, options)
    },
    async pickImage(purpose) {
      const background = purpose === 'background'
      const path = await dialogs.choose(background ? 'Подложка карты' : 'Портрет', [{ name: 'Изображение', extensions: ['png', 'jpeg', 'jpg', 'webp', 'gif'] }])
      if (!path) return null
      const file = await stat(path)
      if (!file.isFile() || file.size > 8388608) throw Error('Выберите изображение размером до 8 МиБ.')
      const bytes = await readFile(path)
      if (!background) return portrait(basename(path), bytes)
      const format = extname(path).slice(1).toLowerCase()
      const asset = { name: basename(path), mime: 'image/' + (format === 'jpg' ? 'jpeg' : format), data: bytes.toString('base64') }
      checkAssets({ background: asset })
      return asset
    },
    editionInfo: () => game.editionInfo(),
    compareSample: () => game.compareSample(),
    async compareFile() {
      const selection = await choose()
      return selection ? game.compareEdition(selection.source) : null
    },
    compareDraft: source => game.compareEdition(source),
    comparePrevious: () => game.comparePrevious(),
    applyEdition: token => game.applyEdition(token),
    async saveEdition() {
      const source = game.project()
      const name = game.editionId + ' ' + source.name
      const path = await dialogs.destination('Сохранить текущие правила и кампанию', name, 'npprj')
      if (!path) return null
      await exportProject(path, source)
      return { path }
    },
    async openGame() {
      const selection = await choose()
      return selection && await canReplace() ? game.play(selection.source) : null
    },
    async preview(source) {
      return await canReplace() ? game.play(source) : null
    },
    async saveGame() {
      const path = await dialogs.destination('Сохранить партию', game.editionId + ' ' + game.name, 'npsave')
      return path ? game.save(path) : null
    },
    async loadGame() {
      const path = await dialogs.choose('Продолжить партию из файла', progressTypes)
      return path && await canReplace() ? game.load(path) : null
    },
  }
  return Object.fromEntries(Object.entries(operations).map(([key, call]) =>
    [key, (...args) => single(() => call(...args))]))
}
