import { basename, dirname, extname, join } from 'node:path'
import { checkAssets } from '../packages/project/src/assets.js'
import { encodeGenerator, readGenerator, writeGenerator } from './generator-file.js'
import { readFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import { readProject, writeProject, exportProject, exportEntity, readEntity, importEntity, importPack, exportPack } from '../packages/project/index.js'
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
    const info = {}
    const source = await readProject(file, info)
    const folder = basename(file).toLowerCase() === 'project.json' ? dirname(file) : null
    return { source, folder, legacy: !!info.legacy }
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

  function copyResult(source, path) {
    const resources = [source, ...(source.packs ?? [])].reduce((n, layer) =>
      n + Object.keys(layer.assets ?? {}).length, 0)
    return { path, migrated: true, resources }
  }

  async function verifiedCopy(source, path) {
    // Includes raw bytes in the original order, and works for unfinished rules.
    // Do not change the active document before the read from its new home succeeds.
    if (stamp(await readProject(path)) !== stamp(source))
      throw Error('Копия отличается от исходника. Прежний проект остаётся открытым.')
    return copyResult(source, path)
  }

  async function anotherLocation(folder) {
    return dialogs.confirm('Сохранить копию проекта?',
      'Это прежний формат NP. Исходный файл останется на месте. ' +
      (folder ? 'Выберите другую папку. Изображения будут храниться рядом с project.json в папке assets.'
        : 'Выберите новое имя. Проект и его изображения будут в одном архиве .npprj.'),
      folder ? 'Выбрать папку' : 'Выбрать имя', folder ? { section: 'NP Maker' } : undefined)
  }

  async function archive(source, title, name, migrating = false) {
    let path = await dialogs.destination(title, name, 'npprj')
    if (!path) return null
    try {
      await exportProject(path, source)
    } catch (error) {
      if (error.code !== 'MIGRATION_REQUIRED') throw error
      if (!await anotherLocation(false)) return null
      path = await dialogs.destination('Новый архив проекта', name + ' — копия', 'npprj')
      if (!path) return null
      await exportProject(path, source)
      migrating = true
    }
    return migrating ? verifiedCopy(source, path) : { path }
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
      const { source, folder, legacy } = selection
      document = { id: source.id, folder, legacy, saved: stamp(source) }
      return source
    },
    async saveDraft(source, asCopy = false) {
      const same = !asCopy && document?.folder && document.id === source.id
      let folder = same ? document.folder : await dialogs.directory()
      if (!folder) return null
      if (same) {
        const latest = await readProject(folder)
        if (stamp(latest) !== document.saved)
          throw Error('Файл проекта изменился на диске. Сохраните копию в другую папку или откройте изменённый файл.')
      }
      async function write(copy) {
        const path = join(folder, 'project.json')
        if (copy) {
          const exists = await stat(path).then(() => true, error => {
            if (error.code !== 'ENOENT') throw error
            return false
          })
          if (exists && !await dialogs.confirm('Заменить project.json?',
            'В выбранной папке уже есть проект. При сохранении его содержимое изменится.\n\n' + path,
            'Заменить', { section: 'NP Maker' })) return null
        }
        await writeProject(folder, source)
        return path
      }
      let path, migrating = !!document?.legacy
      try {
        path = await write(!same)
      } catch (error) {
        if (error.code !== 'MIGRATION_REQUIRED') throw error
        if (!await anotherLocation(true)) return null
        folder = await dialogs.directory()
        if (!folder) return null
        path = await write(true)
        migrating = true
      }
      if (!path) return null
      const result = migrating ? await verifiedCopy(source, path) : { path }
      document = { id: source.id, folder, saved: stamp(source) }
      return result
    },
    exportProject(source) {
      return archive(source, 'Экспорт проекта', source.name, document?.legacy)
    },
    async importPack() {
      const path = await dialogs.choose('Подключить пакет расширений', [
        { name: 'Пакет NP', extensions: ['nppack'] },
        { name: 'Резервная копия NP', extensions: ['bak'] },
      ])
      return path ? importPack(path) : null
    },
    async exportPack(pack) {
      const path = await dialogs.destination('Сохранить пакет', pack.name || pack.id, 'nppack')
      if (!path) return null
      await exportPack(path, pack)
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
      return archive(source, 'Сохранить текущие правила и кампанию', name)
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
