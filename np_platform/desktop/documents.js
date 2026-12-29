import { basename, dirname, extname, join } from 'node:path'
import { checkAssets } from '../packages/project/src/assets.js'
import { encodeGenerator, readGenerator, writeGenerator } from './generator-file.js'
import { readFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import { buildProject, readProject, readSave, writeProject, exportProject, exportEntity, readEntity, importEntity, importPack, exportPack } from '../packages/project/index.js'
import { inspect, readBytes } from '../packages/project/src/files.js'
import { library } from './catalog.js'
import { example, emptyProject, sampleFor } from './examples.js'

const projectTypes = [
  { name: 'Проект NP или правила', extensions: ['npprj', 'json', 'npscript'] },
  { name: 'Резервная копия NP', extensions: ['bak'] },
]
const progressTypes = [{ name: 'Сохранённая партия', extensions: ['npsave', 'bak'] }]
const training = 'Тренировка'
const personal = 'Новый стол'
// Key order can affect rule evaluation, while pretty-printing does not.
const stamp = source => createHash('sha256').update(JSON.stringify(source)).digest('hex')

// Только основной процесс получает пути, выбранные через системный диалог.
// Renderer может запросить операцию над открытым документом или подбор нового.
export function documentActions(dialogs, game, portrait, { recent, blankSource } = {}) {
  const trackGames = !!(recent || blankSource)
  let document = null
  let activeDialog = false
  let playing, previous, comparison

  async function single(operation) {
    if (activeDialog) throw Error('Сначала завершите открытый диалог.')
    activeDialog = true
    try { return await operation() } finally { activeDialog = false }
  }

  async function choose() {
    const file = await dialogs.choose('Открыть project.json, проект или правила', projectTypes)
    return file ? selection(file) : null
  }

  async function selection(file) {
    const info = {}
    const source = await readProject(file, info)
    const folder = (await inspect(file)).isDirectory() ? file :
      basename(file).toLowerCase() === 'project.json' ? dirname(file) : null
    return { source, folder, legacy: !!info.legacy, path: file }
  }

  // History is best effort. A failure in a private profile must never turn a
  // successful save or opening into an apparent failure of the document.
  async function remember(section, name, ref, save, replaces) {
    if (!recent || !ref) return
    try {
      const item = { section, name: typeof name === 'string' ? name : '', ...ref }
      if (save) item.save = save
      else if (ref.key) {
        const file = ref.key === 'guard' ? 'guard.json' : library.find(row => row.key === ref.key)?.file
        if (file) item.updatedAt = Math.trunc((await stat(new URL('../examples/' + file, import.meta.url))).mtimeMs)
      }
      await recent.remember(item, { replaces })
    } catch { /* The active document and game remain authoritative. */ }
  }

  async function edit({ source, folder, legacy, path }) {
    document = { id: source.id, folder, legacy, saved: stamp(source) }
    await remember('edit', source.name, { path })
    return source
  }

  async function play(source, ref, save, bytes) {
    // recover validates both halves, including excursions and effective pack
    // choices, before replacing the current table. Never play then load.
    const status = save ? game.recover(source, bytes) :
      ref?.key ? game.play(source, { sample: sampleFor(ref.key) }) : game.play(source)
    if (trackGames) {
      previous = comparison = null
      playing = { buildId: game.buildId, name: source.name, ref, save }
      if (save) watch(playing, save)
      await remember('play', source.name, ref, save)
    }
    return status
  }

  function currentGame() {
    if (!trackGames) return
    // The full ID of the distributed basis is also the ID in the save.
    // The short edition label may refer to a different set of pack choices.
    const buildId = game.buildId
    if (playing?.buildId !== buildId) playing = { buildId, name: game.name }
    return playing
  }

  async function matchesProject(ref, buildId) {
    if (ref?.key) return true
    if (!ref?.path || /^[/\\]{2}/.test(ref.path)) return false
    // Another Maker window may have changed the project since it was opened.
    try { return buildProject(await readProject(ref.path)).id === buildId }
    catch { return false }
  }

  function watch(current, path) {
    game.watchSave(path, () => matchesProject(current.ref, current.buildId))
  }

  async function trackSave(current, save) {
    current.save = save
    watch(current, save)
    const { buildId, name, ref } = current
    if (!await matchesProject(ref, buildId)) return false
    await remember('play', name, ref, save)
    return true
  }

  async function rememberEdition(current, replaces) {
    if (!current.ref) return
    // A save may precede the export of its new rules, or have been
    // overwritten since. Never attach another edition's progress.
    if (current.save) {
      if (game.needsProject) {
        const bytes = await readBytes(current.save).catch(() => null)
        if (!game.confirmProject(current.save, bytes)) current.save = undefined
      } else {
        try { await readSave(current.save, { id: current.buildId }) }
        catch { current.save = undefined }
      }
    }
    await remember('play', current.name, current.ref, current.save, replaces)
  }

  function unchanged(before, changes) {
    const now = game.table.status()
    if (now.connection !== before.connection || now.view?.sessionId !== before.view?.sessionId ||
        now.view?.revision !== before.view?.revision || changes !== game.changesStamp)
      throw Error('Пока был открыт диалог, партия изменилась. Проверьте стол перед сменой игры.')
  }

  async function canReplace() {
    if (game.hasSaveCheck) await game.verifySave()
    const before = game.table.status()
    const changes = game.changesStamp
    const online = !['local', 'offline'].includes(before.connection)
    if (!online && !game.dirty) return true
    const answer = before.practice
      ? await dialogs.confirm('Завершить тренировку?', 'Прогресс этой тренировки не сохраняется. Открыть другую партию?', 'Продолжить')
      : await dialogs.confirm('Сменить партию?', [
        before.connection === 'host' ? 'Комната закроется. Игроки отключатся.' :
          online ? 'Текущее соединение будет закрыто.' : '',
        game.needsProject ? 'Для продолжения нужен проект .npprj. Вернитесь к столу и сохраните его в «Правилах партии».' :
          game.dirty ? 'Несохранённые действия будут потеряны. Чтобы сохранить партию, нажмите «Отмена» и вернитесь к столу.' : '',
      ].filter(Boolean).join('\n'), 'Продолжить')
    if (!answer) return false
    unchanged(before, changes)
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

  // The generic recovery path has no built-in sample parameter. Keep the
  // tutorial available only for the matching library edition.
  function recoveredSample() {
    if (playing?.ref?.key && playing.save && playing.buildId === game.buildId)
      return sampleFor(playing.ref.key)
  }

  function compared(plan, ref) {
    if (trackGames) comparison = { token: plan.token, undo: plan.undo, ref }
    return plan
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
      const source = key === 'guard' && action === 'edit'
        ? await readProject(fileURLToPath(new URL('../examples/guard.json', import.meta.url)))
        : await example(key, portrait)
      if (action === 'practice') {
        const { trainExample } = await import('./training.js')
        if (!await canReplace()) return null
        const status = await trainExample(game, key, source)
        playing = previous = comparison = null
        await remember('play', source.name, { key, mode: training })
        return status
      }
      if (action === 'play') return await canReplace() ? play(source, { key }) : null
      if (action !== 'edit') throw Error('Неизвестный режим открытия.')
      document = null
      await remember('edit', source.name, { key })
      return source
    },
    async blank() {
      document = null
      return emptyProject('campaign-' + randomUUID().slice(0, 8))
    },
    async open() {
      const selected = await choose()
      return selected ? edit(selected) : null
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
      await remember('edit', source.name, { path })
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
    editionInfo() {
      const info = game.editionInfo()
      const sample = !info.sample && recoveredSample()
      return sample ? { ...info, sample: sample.label } : info
    },
    compareSample() {
      const sample = recoveredSample()
      return compared(sample ? game.compareEdition(sample.create(game.project())) : game.compareSample())
    },
    async compareFile() {
      const selected = await choose()
      return selected ? compared(game.compareEdition(selected.source), { path: selected.path }) : null
    },
    compareDraft: source => compared(game.compareEdition(source)),
    comparePrevious: () => compared(game.comparePrevious()),
    async applyEdition(token) {
      const status = game.applyEdition(token)
      if (!trackGames) return status
      const plan = comparison?.token === token ? comparison : null
      comparison = null
      const buildId = game.buildId
      const restored = plan?.undo && previous?.buildId === buildId
      const next = restored ? previous : { buildId, name: game.name, ref: plan?.ref }
      previous = playing
      playing = next
      if (recent && await matchesProject(next.ref, buildId)) await rememberEdition(next)
      return status
    },
    async saveEdition() {
      const source = game.project()
      const name = game.editionId + ' ' + source.name
      const current = currentGame()
      const result = await archive(source, 'Сохранить текущие правила и кампанию', name)
      if (result && current) {
        const pending = game.needsProject
        const replaces = pending ? current.ref?.path : undefined
        current.ref = { path: result.path }
        await rememberEdition(current, replaces)
        if (pending && !current.save) return { ...result, needsSave: true }
      }
      return result
    },
    async openGame() {
      const selected = await choose()
      return selected && await canReplace() ? play(selected.source, { path: selected.path }) : null
    },
    async preview(source) {
      return await canReplace() ? play(source) : null
    },
    async saveGame() {
      const path = await dialogs.destination('Сохранить партию', game.editionId + ' ' + game.name, 'npsave')
      if (!path) return null
      const current = currentGame()
      const result = await game.save(path, current && (() => matchesProject(current.ref, current.buildId)))
      if (!current) return result
      current.save = path
      if (result.needsProject) return result
      await remember('play', current.name, current.ref, path)
      return current.ref.mode === personal ? { ...result, profileProject: true } : result
    },
    async loadGame() {
      const path = await dialogs.choose('Продолжить партию из файла', progressTypes)
      if (!path || !await canReplace()) return null
      const status = await game.load(path)
      previous = comparison = null
      const current = currentGame()
      if (current) await trackSave(current, path)
      return status
    },
  }

  if (recent) {
    // Only the trusted store resolves the ID. Do not pass a filesystem
    // exception (including its path) from a private entry to the renderer.
    async function entry(section, id) {
      const item = await recent.resolve(section, id)
      if (!item || (item.section !== undefined && item.section !== section) ||
          !!item.key === !!item.path || (section === 'edit' && item.save))
        throw Error('Запись не найдена. Обновите список недавних.')
      return item
    }

    async function readRecent(read) {
      try { return await read() }
      catch { throw Error('Не удалось прочитать проект или сохранение. Проверьте файлы и обновите список недавних.') }
    }

    operations.recentDocument = async id => {
      const item = await entry('edit', id)
      if (item.key) return operations.example(item.key, 'edit')
      return edit(await readRecent(() => selection(item.path)))
    }

    if (game) operations.recentGame = async id => {
      const { key, path, save, mode } = await entry('play', id)
      if (key && !save) return operations.example(key, mode === training ? 'practice' : 'play')
      const source = key ? await example(key, portrait) : await readRecent(() => readProject(path))
      const bytes = save && await readRecent(() => readBytes(save))
      if (!await canReplace()) return null
      const ref = key ? { key } : { path, ...(mode === personal && { mode }) }
      return play(source, ref, save, bytes)
    }
  }

  if (blankSource) {
    operations.blankDocument = async (options, currentSource) => {
      const result = await blankSource(options, currentSource)
      if (!result) return null
      document = null
      return result.source
    }
    if (game) operations.blankGame = async options => {
      if (!await canReplace()) return null
      const before = game.table.status(), changes = game.changesStamp
      const result = await blankSource(options)
      if (!result) return null
      const ref = result.path ? { path: result.path, mode: personal } : undefined
      if (ref && !await matchesProject(ref, buildProject(result.source).id))
        throw Error('Не удалось проверить проект нового стола в профиле. Создайте стол ещё раз.')
      unchanged(before, changes)
      return play(result.source, ref)
    }
  }

  return Object.fromEntries(Object.entries(operations).map(([key, call]) =>
    [key, (...args) => single(() => call(...args))]))
}
