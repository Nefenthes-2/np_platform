// Trusted main process only. Neither the renderer nor a project supplies paths,
// process arguments, a save file or a live session to this bridge.
import { createHash, randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, unlink } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodePack, decodeProject, encodeProject, upgradePacks } from '../packages/project/index.js'
import { checkDraft } from '../packages/project/src/build.js'
import { ensure, text } from '../packages/project/src/checks.js'
import { directory, inspect, readBytes } from '../packages/project/src/files.js'
import { parseJson } from '../packages/project/src/json.js'
import { sha256 } from '../packages/project/src/resources.js'
import { isZip } from '../packages/project/src/zip.js'

const suffix = ' · правки ГМа'
const fallback = 'В Runner выберите «Экспортировать .nppack». В NP Maker откройте копию проекта, ' +
  'затем «Кампания» → «Правила и пакеты» → «Управление пакетами» → «Импорт .nppack».'
const checkout = fileURLToPath(new URL('../', import.meta.url))
const stat = path => lstat(path, { bigint: true })
const same = (a, b) => a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs
const unchanged = (a, b) => same(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs

function local(path) {
  ensure(typeof path === 'string' && isAbsolute(path) && !/^[/\\]{2}/.test(path) && !path.includes('\0') &&
    !path.split(/[/\\]/).some(part => /[. ]$/.test(part)) &&
    (process.platform !== 'win32' || /^[a-z]:[/\\][^:]*$/i.test(path)),
  'PATH', 'path', 'нужен абсолютный путь на этом компьютере без ссылок и переходов')
  return resolve(path)
}

async function folder(path, expected) {
  ensure(await directory(path), 'PATH', path, 'папка не найдена')
  const info = await stat(path)
  ensure(info.isDirectory() && (!expected || same(info, expected)), 'CHANGED', path, 'папка изменилась')
  return info
}

async function regular(path, expected) {
  await folder(dirname(path))
  const info = await stat(path)
  ensure(info.isFile() && info.nlink === 1n, 'LINK', path, 'нужен обычный файл без ссылок')
  ensure(!expected || unchanged(info, expected), 'CHANGED', path, 'файл изменился после проверки')
  return info
}

// The distributed executables are two copies of the same Electron binary.
// Hash from a checked handle in bounded chunks without buffering the whole file.
async function executableHash(path, info) {
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const current = () => handle.stat({ bigint: true })
    ensure(unchanged(info, await current()), 'CHANGED', path, 'приложение заменено')
    const hash = createHash('sha256')
    let size = 0n
    const stream = handle.createReadStream({ highWaterMark: 1024 * 1024, autoClose: false })
    for await (const bytes of stream) {
      size += BigInt(bytes.length)
      ensure(size <= info.size, 'CHANGED', path, 'размер приложения изменился')
      hash.update(bytes)
    }
    ensure(size === info.size && unchanged(info, await current()), 'CHANGED', path, 'приложение изменилось')
    return hash.digest('hex')
  } finally { await handle.close() }
}

async function adjacent(exe, version) {
  const prefix = 'NP-Runner-' + version + '-win-x64'
  const dir = dirname(exe)
  const name = basename(dir)
  if (!name.startsWith(prefix)) return
  const serial = name.slice(prefix.length)
  if (serial && !/^-(?:[2-9]|[1-9]\d{1,2})$/.test(serial)) return
  const sibling = join(dirname(dir), 'NP-Maker-' + version + '-win-x64' + serial)
  const candidate = join(sibling, 'NP Maker.exe')
  if (await directory(sibling) && await inspect(candidate, true)) return candidate
}

async function packaged(exe, version, choose) {
  ensure(basename(exe) === 'NP Runner.exe' && typeof version === 'string' && /^[\w.-]+$/.test(version),
    'MAKER', 'Runner', 'проверьте версию и путь NP Runner.exe')
  const runner = await regular(exe)
  const selected = await adjacent(exe, version) ?? await choose?.()
  if (!selected) throw Error('NP Maker не найден или не выбран.')
  const executable = local(selected)
  ensure(basename(executable) === 'NP Maker.exe', 'MAKER', 'Maker', 'выберите именно NP Maker.exe')
  const binary = await regular(executable)
  ensure(binary.size > 0n && binary.size === runner.size, 'MAKER', 'Maker', 'размеры приложений не совпадают')
  const resources = join(dirname(executable), 'resources')
  const config = join(resources, 'app', 'package.json')
  const entry = join(resources, 'app', 'desktop', 'main.js')
  const metadata = await regular(config)
  const pkg = parseJson(await readBytes(config, false, 64 * 1024), 'package.json')
  ensure(pkg?.npComponent === 'maker' && pkg.version === version && pkg.main === 'desktop/main.js',
    'MAKER', 'Maker', 'нужна поставка NP Maker версии ' + version)
  const main = await regular(entry)
  const verify = async () => {
    await regular(config, metadata)
    await regular(entry, main)
    ensure(!await inspect(join(resources, 'app.asar'), true), 'MAKER', 'Maker', 'обнаружен другой архив приложения')
    await regular(exe, runner)
    await regular(executable, binary)
  }
  ensure(await executableHash(exe, runner) === await executableHash(executable, binary),
    'MAKER', 'Maker', 'контрольная сумма SHA-256 приложения не совпадает с NP Runner')
  await verify()
  return { executable, args: [], verify }
}

async function target({ exe, version, development, choose }) {
  exe = local(exe)
  if (development === undefined) return packaged(exe, version, choose)
  const dir = local(development)
  ensure(dir === resolve(checkout) && exe === resolve(process.execPath),
    'MAKER', 'development', 'для разработки нужны текущий процесс и каталог NP')
  const binary = await regular(exe)
  const root = await folder(dir)
  return { executable: exe, args: [dir, '--maker'], async verify() {
    await folder(dir, root)
    await regular(exe, binary)
  } }
}

// The combined app can pass the same verified copy directly between its
// two main-process owners. The renderer never receives the Runner bridge.
export function reviewSource({ source, pack, valid }) {
  authorized(valid)
  const next = decodeProject(reviewBytes(source, pack), 'review.npprj')
  authorized(valid)
  return next
}

function reviewBytes(source, pack) {
  // Validate descriptors before touching a property. Encode synchronously so
  // a selection cannot change under an asynchronous native dialog.
  checkDraft(source)
  text(source.name, 'name')
  ensure(Buffer.isBuffer(pack), 'FORMAT', 'pack', 'нужен двоичный пакет .nppack')
  const addition = decodePack(pack)
  const base = source.pack_format === 2 ? source : upgradePacks(source).upgraded
  const title = base.name.trim().slice(0, 256 - suffix.length).replace(/[\uD800-\uDBFF]$/u, '').trimEnd()
  return encodeProject({
    ...base, id: 'review-' + randomBytes(16).toString('hex'), name: title + suffix,
    packs: [...(base.packs ?? []), addition],
  })
}

// The random project ID also makes the digest unique on repeat opens. Binding
// the argument to all archive bytes detects even substitution by a valid ZIP.
async function readCopy(file, id) {
  const data = await readBytes(file)
  ensure(isZip(data) && sha256(data) === id, 'DAMAGED', 'review', 'проверочная копия повреждена или заменена')
  const source = decodeProject(data, 'review.npprj')
  ensure(/^review-[0-9a-f]{32}$/.test(source.id) && source.name.endsWith(suffix) &&
    source.pack_format === 2 && source.packs?.length, 'FORMAT', 'review', 'нужна проверочная копия из NP Runner')
  return source
}

export async function readMakerReview({ root, argv }) {
  ensure(Array.isArray(argv), 'FORMAT', 'review', 'нужен список аргументов запуска')
  const flags = argv.filter(value => typeof value === 'string' && /^--np-review/i.test(value))
  if (!flags.length) return null
  const id = flags.length === 1 && /^--np-review=([0-9a-f]{64})$/.exec(flags[0])?.[1]
  ensure(id, 'FORMAT', 'review', 'ожидается один идентификатор проверочной копии NP Runner')
  const dir = join(local(root), 'reviews')
  const original = await folder(dir)
  const file = join(dir, id + '.npprj')
  const info = await regular(file)
  const source = await readCopy(file, id)
  await folder(dir, original)
  await regular(file, info)
  return source
}

function authorized(valid) {
  ensure(typeof valid === 'function' && valid() === true, 'STALE', 'review',
    'стол или права изменились. Откройте изменения заново как владелец и ведущий')
}

function unavailable(error) {
  const reason = error?.detail ?? ({
    ENOENT: 'Файл приложения не найден',
    EPERM: 'Доступ к приложению запрещён',
    EACCES: 'Не удалось прочитать приложение',
  })[error?.code] ?? error?.message ?? 'Проверьте установку'
  const message = 'Не удалось открыть NP Maker. ' + reason.replace(/[.]+$/u, '') + '. ' + fallback
  return Object.assign(Error(message, { cause: error }), { code: error?.code ?? 'MAKER' })
}

export async function openMakerReview({ root, source, pack, version, exe, development, choose, launch, valid }) {
  authorized(valid)
  ensure(typeof launch === 'function', 'MAKER', 'launch', fallback)
  root = local(root)
  const bytes = reviewBytes(source, pack)
  const base = await folder(root)
  let maker
  try { maker = await target({ exe, version, development, choose }) }
  catch (error) { throw unavailable(error) }

  const dir = join(root, 'reviews')
  await folder(root, base)
  authorized(valid)
  try { await mkdir(dir, { mode: 0o700 }) } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  const parent = await folder(dir)
  const id = sha256(bytes)
  const file = join(dir, id + '.npprj')
  let created, written, ok = false
  try {
    await folder(root, base)
    await folder(dir, parent)
    authorized(valid)
    const handle = await open(file, 'wx', 0o600)
    try {
      created = await handle.stat({ bigint: true })
      await folder(dir, parent)
      ensure(same(created, await regular(file)), 'CHANGED', file, 'проверочная копия заменена')
      authorized(valid)
      await handle.writeFile(bytes)
      await handle.sync()
    } finally { await handle.close() }
    written = await regular(file)
    ensure(same(created, written), 'CHANGED', file, 'проверочная копия заменена')
    await readCopy(file, id)
    try { await maker.verify() } catch (error) { throw unavailable(error) }
    await folder(dir, parent)
    await regular(file, written)
    authorized(valid)
    try { ok = await launch(maker.executable, [...maker.args, '--np-review=' + id]) === true }
    catch (error) { authorized(valid); throw unavailable(error) }
    return { ok }
  } finally {
    // Cancelled launches leave no project behind. Never follow a replacement
    // link or delete a different file which happens to have the same name.
    if (!ok && created) {
      try {
        await folder(dir, parent)
        const info = await regular(file)
        if (same(created, info) && (!written || unchanged(written, info))) await unlink(file)
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    }
  }
}
