import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { compileProject } from '../../../script.js'
import { buildProject, readSave, writeSave } from '../index.js'
import { folder, sample } from './sample.js'

function game() {
  const source = sample()
  source.rules.types.Курьер.actions.Проверка = { do: ["log(roll('1d20'))"] }
  const build = buildProject(source)
  const world = compileProject(build.script, { seed: 175 })
  world.run('ник', 'Проверка')
  world.run('вика', 'Передать', { кому: 'ник' })
  world.apply('вика', 'Усталость')
  world.tick('вика')
  return {
    build, world,
    state: {
      version: 1, buildId: build.id, time: 12, scene: build.scene.id, world: world.save(),
      turns: { mode: 'turns', participants: ['вика', 'ник'], order: ['вика', 'ник'], current: 'ник', round: 1 },
    },
  }
}

test('Снимок сохраняет очередь, нового владельца, срок статуса и следующий бросок', async t => {
  const file = join(await folder(t), 'партия.npsave')
  const { build, state, world } = game()
  await writeSave(file, build, state)
  const loaded = await readSave(file, build)
  assert.deepEqual(loaded, state)
  assert.equal(loaded.turns.current, 'ник')
  assert.equal(loaded.world.entities.вика.statuses.Усталость.remaining, 1)
  const resumed = compileProject(build.script, { state: loaded.world })
  assert.equal(resumed.get('письмо.1', 'owner'), 'ник')
  assert.deepEqual(resumed.run('ник', 'Проверка').rolls, world.run('ник', 'Проверка').rolls)
  assert.equal(compileProject(build.script).get('письмо.1', 'owner'), 'вика')
})

test('Числовой ID нового курьера не меняет порядок обхода после сохранения', async t => {
  const file = join(await folder(t), 'смена.npsave')
  const { build, state, world } = game()
  world.insert({ '42': { type: 'Курьер' } })
  state.world = world.save()
  assert.deepEqual(state.world.entityOrder, world.ids)
  await writeSave(file, build, state)
  const saved = await readSave(file, build)
  assert.deepEqual(compileProject(build.script, { state: saved.world }).ids, world.ids)
})

test('Одинаковые название и версия не дают открыть прогресс другой редакцией правил', async t => {
  const file = join(await folder(t), 'партия.npsave')
  const { build, state } = game()
  await writeSave(file, build, state)
  const alternative = buildProject(sample())
  assert.equal(alternative.name, build.name)
  assert.equal(alternative.version, build.version)
  await assert.rejects(readSave(file, alternative), { code: 'BUILD_MISMATCH' })
  await assert.rejects(writeSave(file, alternative, state), { code: 'BUILD_MISMATCH' })
  await assert.rejects(writeSave(file, alternative, { ...state, buildId: alternative.id }), { code: 'BUILD_MISMATCH' })
  await assert.rejects(writeSave(file, build, { ...state, version: 2 }), { code: 'VERSION' })
  await assert.rejects(writeSave(file, build, { ...state, time: Infinity }), { code: 'JSON' })
  assert.deepEqual(await readSave(file, build), state)
})

test('Повреждение новой версии оставляет проверенный снимок .bak', async t => {
  const file = join(await folder(t), 'партия.npsave')
  const { build, state } = game()
  const next = { ...state, time: 14 }
  await writeSave(file, build, state)
  await writeSave(file, build, next)
  await writeSave(file, build, next)
  assert.deepEqual(await readSave(file, build), next)
  const data = await fs.readFile(file, 'utf8')
  await fs.writeFile(file, data.replace('"time":14', '"time":15'))
  await assert.rejects(readSave(file, build), { code: 'DAMAGED' })
  await assert.rejects(writeSave(file, build, next), { code: 'DAMAGED' })
  assert.deepEqual(await readSave(file + '.bak', build), state)
})

test('Прерывание перед заменой файла сохраняет старую партию и не оставляет временные файлы', async t => {
  const dir = await folder(t)
  const file = join(dir, 'партия.npsave')
  const { build, state } = game()
  await writeSave(file, build, state)
  const rename = fs.rename
  // Ошибка системы в момент публикации, когда байты уже записаны и проверены.
  const interrupted = t.mock.method(fs, 'rename', async (from, to) => {
    if (to === file) throw Object.assign(new Error('занят другим приложением'), { code: 'EPERM' })
    return rename(from, to)
  })
  syncBuiltinESMExports()
  try {
    await assert.rejects(writeSave(file, build, { ...state, time: 23 }), { code: 'EPERM' })
  } finally {
    interrupted.mock.restore()
    syncBuiltinESMExports()
  }
  assert.deepEqual(await readSave(file, build), state)
  assert.deepEqual((await fs.readdir(dir)).sort(), ['партия.npsave', 'партия.npsave.bak'])
  await writeSave(file, build, { ...state, time: 24 })
  assert.equal((await readSave(file, build)).time, 24)
})

test('Два одновременных сохранения не перемешивают снимки, посторонний .bak остаётся целым', async t => {
  const file = join(await folder(t), 'партия.npsave')
  const { build, state } = game()
  const first = writeSave(file, build, state)
  const second = writeSave(file, build, { ...state, time: 20 })
  await assert.rejects(second, { code: 'BUSY' })
  await first
  assert.deepEqual(await readSave(file, build), state)
  await fs.writeFile(file + '.bak', 'заметка')
  await assert.rejects(writeSave(file, build, { ...state, time: 21 }), { code: 'JSON' })
  assert.equal(await fs.readFile(file + '.bak', 'utf8'), 'заметка')
  assert.deepEqual(await readSave(file, build), state)
})
