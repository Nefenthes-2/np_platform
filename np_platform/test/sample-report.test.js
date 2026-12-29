import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { conflictReports } from '../desktop/conflict-reports.js'
import { buildForParty, buildProject } from '../packages/project/index.js'
import { folder } from '../packages/project/spec/sample.js'
import { examplePacks, exportPackSamples } from '../tools/pack-examples.js'

const sample = new URL('../docs/samples/lighthouse-conflicts.txt', import.meta.url)

async function readReport(file, privateNote) {
  const bytes = await readFile(file)
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  assert.ok(privateNote && !text.includes(privateNote), 'В отчёт попала записка ведущего')
  assert.ok(!/[\\/@]|записка|пароль|токен|password|token|secret|base64|data:/iu.test(text),
    'Проверьте отчёт на наличие путей, контактов и закрытых данных')
  return text.replaceAll('\r\n', '\n')
}

// Меняется только время генерации во второй строке. ID и все суммы сверяем полностью.
function withoutTime(text) {
  const lines = text.split('\n')
  const header = /^(Сборка [a-f0-9]{64}) · (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)$/.exec(lines[1])
  assert.ok(header, 'Ожидались ID сборки и время создания отчёта')
  assert.equal(new Date(header[2]).toISOString(), header[2])
  lines[1] = header[1]
  return lines.join('\n')
}

test('Маяк · полный отчёт совпадает с образцом, приоритет 20 меняет цену с 2 на 1', async t => {
  const { source } = await examplePacks()
  const note = source.campaign.entities.panel.fields.записка
  const reports = conflictReports(await folder(t))
  async function generate(build) {
    const file = reports.create(build.packReport)
    assert.equal(file?.written, true, file?.error)
    return readReport(reports.file(file.id), note)
  }

  const original = await generate(buildProject(source))
  assert.equal(withoutTime(await readReport(sample, note)), withoutTime(original))
  assert.match(original, /Пересечений 1 · Предупреждений 1 · Ошибок 0/)
  assert.match(original, /light-lens \(пропущен\) → 1\n   power-meter → 2\n   Победитель power-meter/)

  const promoted = await generate(buildForParty(source, { settings: { 'light-lens': { priority: 20 } } }))
  assert.match(promoted, /Пересечений 1 · Предупреждений 0 · Ошибок 0/)
  assert.match(promoted, /Приоритет 10 · Действующий 20/)
  assert.match(promoted, /light-lens → 1\n   Победитель light-lens · Причина Более высокий приоритет/)
})

test('Комплект Маяка содержит три пакета, исходную сборку, обычный текст и образец отчёта', async t => {
  const root = await folder(t)
  await exportPackSamples(root)
  const dir = join(root, 'packs')
  assert.deepEqual((await readdir(dir)).sort(), [
    'light-lens.nppack', 'lighthouse-conflicts.txt', 'lighthouse-packs.npprj',
    'power-meter.nppack', 'signal-scale.nppack', 'Маяк.txt',
  ])
  const guide = await readFile(join(dir, 'Маяк.txt'), 'utf8')
  assert.doesNotMatch(guide, /^#|\*\*|`|\||Для сборки|\.test\.js/m)
  for (const name of (await readdir(dir)).filter(name => name !== 'Маяк.txt')) assert.ok(guide.includes(name), name)
  assert.equal(guide.match(/• .+ · приоритет \d+/g).length, 3)
  assert.deepEqual(await readFile(join(dir, 'lighthouse-conflicts.txt')), await readFile(sample))
})
