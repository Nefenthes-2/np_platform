// Make a local, browsable folder from the shipped offline HTML booklets.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readGuide, addFrame } from './legacy.mjs'
import { adjustment, catalogue } from './legacy-topics.mjs'
import { gridSample, gridSteps } from '../../desktop/calibration-sample.js'
import { makerResults, makerResult } from './maker-results.mjs'
import { modifierFile, modifierStep } from './modifier-file.mjs'
import { portalFile, roadFile } from './portal-file.mjs'
import { tableSamples } from '../../desktop/table-samples.js'
import { updateText } from './legacy-updates.mjs'

const source = name => readFile(new URL(name, import.meta.url), 'utf8')
const writeNew = (name, data) => writeFile(name, data, { flag: 'wx' })

// In a revised booklet, new steps can be inserted between familiar IDs.
// Keep its sequence. Historical steps omitted by a partial update stay next
// to their following anchor, and the final topic order comes from catalogue().
function mergeSteps(steps, rows) {
  const incoming = new Set(rows.map(r => r.id))
  const before = new Map()
  let pending = []
  for (const old of steps.values()) {
    if (incoming.has(old.id)) {
      before.set(old.id, pending)
      pending = []
    } else pending.push(old)
  }
  if (before.size) steps.clear()
  for (const row of rows) {
    for (const old of before.get(row.id) || []) steps.set(old.id, old)
    steps.set(row.id, row)
  }
  if (before.size) for (const old of pending) steps.set(old.id, old)
  return before.size
}

export async function collectGuides(inputs, { version, frames } = {}) {
  if (!Array.isArray(inputs) || !inputs.length) throw Error('Укажите HTML руководств NP.')
  version ??= JSON.parse(await source('../../package.json')).version
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(version)) throw Error('Проверьте версию сборника.')
  const steps = new Map(), files = new Map(), checks = new Map()
  let replaced = 0
  for (const input of inputs) {
    const guide = await readGuide(input)
    for (const [key, file] of guide.files) files.set(key, file)
    for (const check of guide.checks) checks.set(check.id, check)
    replaced += mergeSteps(steps, guide.rows)
  }
  // Bind the new exercises only when their lesson is actually included.
  // Never take arbitrary attachment names or bytes from the input HTML.
  if (steps.has('t95-import')) {
    const samples = tableSamples()
    for (const [id, keys] of Object.entries({
      import: ['traveller', 'torches', 'coast', 'shore'], actor: ['traveller'],
      template: ['torches'], map: ['coast'], pack: ['shore'],
    })) {
      const row = steps.get('t95-' + id)
      if (!row) continue
      row.files = keys
      for (const key of keys) files.set(key, samples[key])
    }
  }
  if (steps.has('ir60-start')) {
    for (const id of ['ir60-start', 'ir60-file', 'ir60-second']) {
      if (steps.has(id)) steps.get(id).files = ['traveller']
    }
    if (!files.has('traveller')) files.set('traveller', tableSamples().traveller)
  }
  if (steps.has('pv60-start')) {
    steps.get('pv60-start').files = ['road']
    files.set('road', await roadFile())
  }
  if (steps.has(modifierStep)) {
    steps.get(modifierStep).files = ['modifier']
    files.set('modifier', modifierFile())
  }
  if (steps.has('v51-file')) {
    steps.get('v51-file').files = ['doors']
    files.set('doors', await portalFile())
  }
  for (const step of gridSteps) {
    if (!steps.has(step)) continue
    steps.get(step).files = ['printedGrid']
    if (!files.has('printedGrid')) files.set('printedGrid', gridSample())
  }
  for (const { id, step } of makerResults) {
    if (!steps.has(step)) continue
    steps.get(step).files = [id]
    files.set(id, await makerResult(id, steps.get(step).version))
  }
  const additions = frames ? JSON.parse(await readFile(frames, 'utf8')) : {}
  if (!additions || Array.isArray(additions) || typeof additions !== 'object') throw Error('Проверьте файл кадров.')
  const images = new Map(), aliases = Object.create(null)
  const addAlias = (from, to) => { if (!steps.has(from) && !Object.hasOwn(aliases, from)) aliases[from] = to }
  for (const row of steps.values()) {
    if (row.image) {
      if (!images.has(row.image)) images.set(row.image, row.bytes)
      delete row.bytes
    }
    if (row.id.startsWith('travel/') || row.id.startsWith('button/')) addAlias(row.id.split('/')[1], row.id)
    if (row.lesson) {
      addAlias(row.id.slice(7), row.id)
      addAlias('lesson/' + row.lesson, row.id)
    }
    if (row.jump && !steps.has(row.jump[0])) throw Error('Нет связанного урока для ' + row.id)
  }
  for (const check of checks.values()) {
    if (!check.links.every(id => steps.has(id))) throw Error('Нет шага для проверки ' + check.id)
  }
  const { menu, chapters } = catalogue(steps.values())
  const changes = []
  for (const chapter of chapters) {
    for (const step of chapter.steps) {
      updateText(chapter, step)
      if (Object.hasOwn(additions, step.id) && /^0\.[4-7]\./.test(step.version)) {
        addFrame(step, additions[step.id])
        images.set(step.image, step.bytes)
        delete step.bytes
      }
      const hint = adjustment(chapter, step, version)
      if (!hint) continue
      if (!changes.includes(hint)) changes.push(hint)
      step.change = changes.indexOf(hint)
    }
  }
  const filenames = Object.fromEntries([...files].map(([key, file]) => [key, file.name]))
  return {
    data: { version, menu, chapters, aliases, checks: [...checks.values()], files: filenames, changes },
    images, files, replaced,
  }
}

export async function buildCollection({ inputs, output, version, frames } = {}) {
  if (!output) throw Error('Укажите отдельную папку сборника.')
  const root = resolve(output)
  await mkdir(root, { recursive: true })
  if ((await readdir(root)).length) throw Error('Папка сборника должна быть пустой. Существующие файлы сохранены.')
  const { data, images, files, replaced } = await collectGuides(inputs, { version, frames })
  const [template, theme, style, notes, view] = await Promise.all([
    'collection.html', 'theme.html', 'collection.css', 'collection-notes.js', 'collection-view.js',
  ].map(source))
  const json = JSON.stringify(data).replaceAll('<', '\\u003c')
  // file: links to sibling documents navigate away in Chromium even with
  // download="...". Keep these few approved workshop files once in the page.
  const downloads = Object.fromEntries([...files].map(([key, file]) => [key, file.bytes.toString('base64')]))
  const html = template.replace('@@THEME@@', () => theme)
    .replace('@@STYLE@@', () => style).replace('@@VIEW@@', () => notes + '\n' + view)
    .replace('@@DOWNLOADS@@', () => JSON.stringify(downloads)).replace('@@DATA@@', () => json)

  // Publish the entry point last. Never reuse an earlier release directory.
  await mkdir(join(root, 'images'))
  for (const [key, bytes] of images) await writeNew(join(root, 'images', key), bytes)
  const path = join(root, 'index.html')
  await writeNew(path, html)
  const rows = data.chapters.flatMap(c => c.steps)
  const buttons = data.chapters.filter(c => c.buttons)
  return {
    path, chapters: data.chapters.length, steps: rows.length, images: images.size,
    markers: rows.reduce((n, r) => n + (r.marks?.length ?? 0), 0),
    lessons: data.chapters.length - buttons.length,
    buttonChecks: buttons.reduce((n, c) => n + c.steps.length, 0), linkedChecks: data.checks.length,
    updated: rows.filter(r => r.photoVersion).length, textOnly: rows.filter(r => !r.image).map(r => r.id), replaced, attachments: files.size,
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const options = {}, args = []
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--version=')) options.version = arg.slice(10)
    else if (arg.startsWith('--frames=')) options.frames = arg.slice(9)
    else args.push(arg)
  }
  const [output, ...inputs] = args
  if (!output || !inputs.length)
    throw Error('node tools/guide/collection.mjs <папка> <старое.html> [новое.html ...] [--version=0.9.7] [--frames=кадры.json]')
  console.log(JSON.stringify(await buildCollection({ ...options, inputs, output }), null, 2))
}
