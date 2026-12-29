import { randomUUID } from 'node:crypto'
import { extname, isAbsolute, join } from 'node:path'
import { blankProject, buildProject, exportProject, importProject, readProject } from '../packages/project/index.js'
import { ensure, record } from '../packages/project/src/checks.js'
import { inspect } from '../packages/project/src/files.js'
import { checkJson, digest } from '../packages/project/src/json.js'
import { library } from './catalog.js'
import { example } from './examples.js'
import { openRules } from './open-rules.js'

const extensions = ['npprj', 'json', 'npscript']
const controls = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u

// Keep the dialog's data separate from trusted file, profile and image services.
// Snapshot primitive options before waiting for a file picker or the library.
function settings(options = {}) {
  const keys = ['source', 'key', 'name', 'map', 'grid', 'width', 'height', 'language']
  record(checkJson(options, 'options'), 'options', keys)
  const { source = 'open', key, name = '', map = source === 'open', grid = 'auto',
    width = 24, height = 16, language = 'ru' } = options
  ensure(['open', 'empty', 'example', 'current', 'file'].includes(source),
    'INPUT', 'options.source', 'выберите источник правил')
  ensure(source === 'example' ? library.some(row => row.key === key) : key === undefined,
    'INPUT', 'options.key', 'укажите ключ из библиотеки только для примера')
  ensure(typeof name === 'string' && name.length <= 256 && !controls.test(name),
    'TEXT', 'options.name', 'укажите название в одну строку длиной до 256 знаков')
  ensure(typeof map === 'boolean', 'INPUT', 'options.map', 'укажите, нужна ли карта')
  ensure(['auto', 'square', 'hex'].includes(grid), 'MAP', 'options.grid', 'выберите auto, square или hex')
  ensure(Number.isSafeInteger(width) && width >= 2 && width <= 128,
    'MAP', 'options.width', 'укажите целую ширину от 2 до 128')
  ensure(Number.isSafeInteger(height) && height >= 2 && height <= 96,
    'MAP', 'options.height', 'укажите целую высоту от 2 до 96')
  ensure(language === 'ru' || language === 'en', 'INPUT', 'options.language', 'выберите ru или en')
  return { source, key, name: name.trim(), map, grid, width, height, language }
}

function project(input) {
  ensure(input != null, 'INPUT', 'input', 'откройте проект с правилами и кампанией')
  record(checkJson(input, 'input'), 'input')
  ensure(Object.hasOwn(input, 'rules') && Object.hasOwn(input, 'campaign') && !Object.hasOwn(input, 'types'),
    'INPUT', 'input', 'откройте полный проект с правилами и кампанией')
  // An editor may know the old location. Do not copy it or dereference it.
  const source = { ...input }
  for (const field of ['path', 'folder', 'filePath', 'projectPath', 'sourcePath']) delete source[field]
  return source
}

function title(input, language) {
  if (!input) return language === 'en' ? 'Empty campaign' : 'Пустая кампания'
  const prefix = language === 'en' ? 'New campaign' : 'Новая кампания'
  const name = input.name
  if (typeof name !== 'string' || !name.trim() || controls.test(name) || /[/\\]/.test(name)) return prefix
  const label = prefix + ' · ' + name.trim()
  return label.length <= 256 ? label : prefix
}

async function create(options, input, portrait, portraitRoot) {
  const { source, key, name, map, grid, width, height, language } = options
  let base
  if (source === 'open') base = openRules({ map, grid: grid === 'auto' ? 'square' : grid, width, height, language })
  else if (source === 'example') base = await example(key, portrait, portraitRoot)
  else if (source === 'current' || source === 'file') base = project(input)

  // Resolve layers first. Passing an explicit grid directly to blankProject
  // would replace a single-grid policy before we could check it.
  const next = blankProject(base, {
    id: 'blank-' + randomUUID(), name: name || title(base, language), map, width, height,
  })
  const policy = next.rules.grid
  if (grid !== 'auto') {
    ensure(!policy || policy === 'both' || policy === grid, 'MAP', 'options.grid', language === 'en'
      ? 'These rules require ' + policy + '. Choose Auto (auto).'
      : 'Правила допускают только ' + policy + '. Выберите «Как в правилах» (auto).')
    if (!policy) next.rules.grid = grid
    if (map) next.campaign.scene.map.grid = grid
  }
  if (source === 'empty' && language === 'en') next.rules.name = 'New rules'
  buildProject(next)
  return next
}

export async function makeBlank(options, { input, portrait } = {}) {
  // The Web distribution ships compact portraits separately from example art.
  return create(settings(options), input, portrait, new URL('../web/portraits/', import.meta.url))
}

function local(path, field) {
  ensure(typeof path === 'string' && isAbsolute(path) && !/^[/\\]{2}/.test(path) &&
    !path.includes('\0') && !path.split(/[/\\]/).includes('..') &&
    (process.platform !== 'win32' || /^[a-z]:[/\\][^:]*$/i.test(path)),
  'PATH', field, 'выберите абсолютный путь на этом компьютере')
}

export async function desktopBlank(options, currentSource, { dialogs, portrait, root } = {}) {
  const choice = settings(options)
  if (root != null) local(root, 'root')
  let input = currentSource
  if (choice.source === 'file') {
    ensure(typeof dialogs?.choose === 'function', 'INPUT', 'dialogs', 'нужен диалог выбора файла')
    const file = await dialogs.choose('Открыть проект или правила', [
      { name: 'Проект NP или правила', extensions: [...extensions] },
    ])
    if (!file) return null
    local(file, 'file')
    ensure(extensions.includes(extname(file).slice(1).toLowerCase()),
      'PATH', 'file', 'выберите .npprj, .json или .npscript')
    ensure((await inspect(file)).isFile(), 'PATH', 'file', 'выберите обычный файл проекта или правил')
    input = await readProject(file)
  }
  const source = await create(choice, input, portrait)
  if (root == null) return { source }
  const path = join(root, 'blank-projects', source.id + '.npprj')
  await exportProject(path, source)
  ensure(digest(await importProject(path)) === digest(source),
    'FORMAT', 'project', 'сохранённый проект не совпадает с созданной кампанией')
  return { source, path }
}
