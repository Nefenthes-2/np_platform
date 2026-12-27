import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { createSession } from '../../engine/index.js'
import {
  buildProject, decodeProject, decodeSave, encodeProject, encodeSave, exportProject, importProject, readProject, writeProject,
} from '../index.js'
import { folder, sample } from './sample.js'

function shifts() {
  const source = sample()
  const { scene, entities } = source.campaign
  for (const id of ['соня', 'глеб', 'резерв']) entities[id] = { type: 'Курьер' }
  scene.participants.push('соня', 'глеб', 'резерв')
  scene.modes = {
    Fight: {
      flow: 'turns', participants: ['вика', 'ник'], initiative: { field: 'опыт' },
      teams: [
        { label: 'День', members: ['ник', 'вика'] },
        { label: 'Ночь', members: ['глеб', 'соня'] },
      ],
    },
  }
  scene.zones = [{ mode: 'turns', participants: ['ник', 'соня'], cells: [{ x: 0, y: 1 }] }]
  entities.ник.fields.заметка = scene.id
  scene.atlas = {
    id: 'ник', field: 'заметка', home: scene.id, boards: {
      'зал.2': {
        label: 'Зал', map: structuredClone(scene.map),
        zones: [{ mode: 'Fight', participants: ['глеб'], cells: [{ x: 1, y: 1 }] }],
      },
    },
  }
  return source
}

test('Команды сохраняют порядок, запас и составы карт в папке и обоих вариантах .npprj', async t => {
  const source = shifts(), original = structuredClone(source)
  const root = await folder(t), file = join(root, 'Смены.npprj')
  const build = buildProject(source)
  assert.deepEqual(build.scene.modes.Fight, source.campaign.scene.modes.Fight)
  await writeProject(root, source)
  await exportProject(file, await readProject(root))
  const bytes = encodeProject(source)
  assert.deepEqual(await readFile(file), bytes)
  assert.deepEqual(decodeProject(bytes), original)
  assert.deepEqual(buildProject(await importProject(file)), build)
  assert.deepEqual(source, original)
  const { teams } = source.campaign.scene.modes.Fight
  teams.reverse()
  assert.notEqual(buildProject(source).id, build.id)
  teams.reverse()
  teams[0].members.reverse()
  assert.notEqual(buildProject(source).id, build.id)
  teams[0].members = []
  await assert.rejects(exportProject(file, source), { path: 'campaign.scene.modes.Fight.teams[0].members' })
  assert.deepEqual(await readFile(file), bytes)
})

test('После загрузки .npprj и .npsave можно передать ход одному герою или завершить ход команды', () => {
  const source = shifts(), { scene } = source.campaign
  scene.modes.Fight.participants.push('соня', 'глеб')
  const bytes = encodeProject(source)
  const build = buildProject(source)
  const initial = createSession(build).save()
  const restored = buildProject(decodeProject(bytes))
  const resume = state => createSession(restored, { state: decodeSave(encodeSave(build, state), restored) })
  for (const [kind, current, label] of [['endTurn', 'вика', 'День'], ['endTeam', 'глеб', 'Ночь']]) {
    const table = resume(initial)
    const { sessionId, revision, turns } = table.view('gm')
    assert.deepEqual(turns.order, ['ник', 'вика', 'глеб', 'соня'])
    const result = table.dispatch('gm', { kind, actor: 'ник', sessionId, revision, requestId: 1 })
    assert.ok(result.ok, result.message)
    const view = resume(table.save()).view('gm')
    assert.equal(view.revision, revision + 1)
    assert.equal(view.turns.current, current)
    assert.equal(view.turns.team.label, label)
    assert.deepEqual(view.turns, result.view.turns)
  }
})

test('Состав режима, алиас turns и особые составы всех карт требуют назначения в команду', () => {
  const source = shifts(), { scene } = source.campaign
  const fight = scene.modes.Fight
  const missing = path => assert.throws(() => buildProject(source), {
    path: 'campaign.scene.' + path, code: 'MISSING_REF', message: /резерв/,
  })
  scene.atlas.boards['зал.2'].zones[0].participants.push('резерв')
  missing('atlas.boards.зал.2.zones[0].participants[1]')
  scene.atlas.boards['зал.2'].zones[0].participants = []
  scene.zones[0].participants.push('резерв')
  missing('zones[0].participants[2]')
  scene.zones[0].participants = []
  fight.participants = []
  assert.deepEqual(buildProject(source).scene.modes.Fight.participants, [])
  delete fight.participants
  missing('modes.Fight.teams')
  fight.teams[1].members.push('резерв')
  assert.deepEqual(buildProject(source).scene.modes.Fight.teams, fight.teams)
  scene.modes['toString'] = { flow: 'turns', participants: ['вика'], teams: [
    { label: 'A', members: ['вика'] }, { label: 'B', members: ['ник'] },
  ] }
  scene.zones[0] = { ...scene.zones[0], mode: 'toString', participants: ['резерв'] }
  missing('zones[0].participants[0]')
})

test('Имена после trim, форма записи и уникальность участника проверяются с точным путём', () => {
  for (const [mutate, code, suffix] of [
    [m => { m.flow = 'free' }, 'MODE', ''],
    [m => { m.teams = null }, 'SHAPE', ''],
    [m => { m.teams = {} }, 'SHAPE', ''],
    [m => { m.teams.length = 1 }, 'LIMIT', ''],
    [m => { m.teams = [] }, 'LIMIT', ''],
    [m => { m.teams[1] = null }, 'SHAPE', '[1]'],
    [m => { m.teams[0].extra = 1 }, 'KEY', '[0].extra'],
    [m => { m.teams[0].label = 1 }, 'TEXT', '[0].label'],
    [m => { m.teams[0].label = ' \t ' }, 'TEXT', '[0].label'],
    [m => { m.teams[0].label = 'а'.repeat(81) }, 'TEXT', '[0].label'],
    [m => { m.teams[1].label = ' День\t' }, 'DUPLICATE', '[1].label'],
    [m => { m.teams[0].members = [] }, 'INPUT', '[0].members'],
    [m => { delete m.teams[0].members }, 'SHAPE', '[0].members'],
    [m => { m.teams[0].members = 'ник' }, 'SHAPE', '[0].members'],
    [m => { m.teams[0].members[0] = 15 }, 'TEXT', '[0].members[0]'],
    [m => { m.teams[1].members.push('письмо.1') }, 'MISSING_REF', '[1].members[2]'],
    [m => { m.teams[0].members.push('ник') }, 'DUPLICATE', '[0].members[2]'],
    [m => { m.teams[1].members[1] = 'вика' }, 'DUPLICATE', '[1].members[1]'],
  ]) {
    const source = shifts(), scene = source.campaign.scene
    const mode = scene.modes.Смена = { ...scene.modes.Fight }
    delete scene.modes.Fight
    delete mode.initiative
    mutate(mode)
    const before = structuredClone(source)
    assert.throws(() => encodeProject(source), { code, path: 'campaign.scene.modes.Смена.teams' + suffix })
    assert.deepEqual(source, before)
  }
})

test('Разрешены 64 команды и 80 символов после trim, запас вне всех составов не требует инициативы', () => {
  const source = shifts(), { scene, entities } = source.campaign
  const { teams } = scene.modes.Fight
  teams[0].label = ' ' + 'Я'.repeat(80) + ' '
  for (let i = 2; i < 64; i++) {
    const id = 'запас.' + i
    entities[id] = { type: 'Письмо', relations: { owner: 'вика' } }
    scene.participants.push(id)
    teams.push({ label: id, members: [id] })
  }
  assert.equal(buildProject(source).scene.modes.Fight.teams.length, 64)
  teams.push({ label: 'Лишняя', members: ['резерв'] })
  assert.throws(() => buildProject(source), { code: 'LIMIT', path: 'campaign.scene.modes.Fight.teams' })
})

test('Старые проекты без teams сохраняют обе прежние метки сборки', () => {
  const source = sample()
  assert.equal(buildProject(source).id, '787e75d67c4b6eeda4ec2c138c8a4bce8cfebd8b249a987f4e3bd510bd2313a0')
  source.campaign.scene.modes = { Fight: { flow: 'turns', participants: ['ник', 'вика'], initiative: { field: 'опыт' } } }
  const built = buildProject(decodeProject(encodeProject(source)))
  assert.equal(built.id, 'cb3c0ddc06959fc82b285ec33b8b67d5af460b8fdab4519764702a66f683bdaa')
  assert.equal(Object.hasOwn(built.scene.modes.Fight, 'teams'), false)
})
