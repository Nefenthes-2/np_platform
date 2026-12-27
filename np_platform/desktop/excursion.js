import { randomUUID } from 'node:crypto'
import { generateLocation } from '../packages/engine/wilderness.js'
import { createSession } from '../packages/engine/index.js'
import { buildProject } from '../packages/project/index.js'

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const optionKeys = ['actors', 'grid', 'biome', 'size', 'seed', 'density', 'fog']

function validate(home, view, options) {
  if (!record(options) || Object.keys(options).some(key => !optionKeys.includes(key)) ||
      typeof options.fog !== 'boolean') throw Error('Проверьте параметры вылазки.')
  const { grid, actors } = options
  const policy = home.build.grid ?? 'square'
  if (policy !== 'both' && policy !== grid) throw Error('Сетка не разрешена правилами кампании.')
  if (!Array.isArray(actors) || !actors.length || actors.length > 8 || new Set(actors).size !== actors.length)
    throw Error('Выберите от одного до восьми разных участников.')
  for (const id of actors) {
    const figure = view.entities[id]
    if (!view.roster.includes(id) || !figure || figure.hidden || (view.map && !figure.position))
      throw Error('Выберите открытых участников текущей сцены.')
  }
}

// A side table never imports the campaign's fields, grants, secret links or
// turn order. Only explicitly chosen public identities and their art cross.
function buildSide(home, view, options, area) {
  const { actors, fog, grid } = options
  const art = new Map(), labels = new Map()
  const entities = actors.map((id, i) => {
    const { label, portrait } = view.entities[id]
    const appearance = { label }
    if (portrait && Object.hasOwn(home.build.assets, portrait)) {
      art.set(portrait, home.build.assets[portrait])
      appearance.portrait = portrait
    }
    labels.set(id, appearance)
    return [id, { type: 'Путник', fields: area.starts[i] }]
  })
  const adjacent = grid === 'square'
    ? 'max(abs(x - self.x), abs(y - self.y)) == 1'
    : 'max(abs(y - self.y), max(abs(x - floor(y / 2) - self.x + floor(self.y / 2)), abs(x - floor(y / 2) - self.x + floor(self.y / 2) + y - self.y))) == 1'
  const here = area.sites.map(({ x, y }) => '(self.x == ' + x + ' && self.y == ' + y + ')').join(' || ')
  const map = { grid, x: 'x', y: 'y', terrain: area.terrain, landscape: area.landscape, pieces: actors }
  if (fog) map.fog = { radius: 5, memory: true }
  return buildProject({
    format: 1, id: 'excursion', version: '1.0.0', name: area.title,
    description: 'Вылазка. Исследуйте путь и три цветные отметки №1, №2 и №3. Встаньте на отметку и выберите «Осмотреть». Ведущий расскажет, что вы нашли. В кампании время остановлено.',
    packs: [], assets: Object.fromEntries(art),
    rules: { grid, version: '1.0.0', name: 'Разведка', types: {
      Путник: {
        fields: { x: 0, y: 0, шаги: 0, осмотры: 0 },
        actions: {
          Идти: { params: { x: 'Number', y: 'Number' }, when: adjacent,
            do: ['self.x = x', 'self.y = y', 'self.шаги += 1'] },
          Осмотреть: { when: here, do: ['self.осмотры += 1'] },
        },
      },
    } },
    campaign: {
      entities: Object.fromEntries(entities),
      scene: {
        id: 'trail', mode: 'Travel', participants: actors, hidden: [], turnStart: null, map,
        modes: { Travel: { flow: 'free', movement: ['Идти'] } },
      },
      ui: {
        entities: Object.fromEntries(labels),
        fields: { Путник: { шаги: { label: 'Шаги' }, осмотры: { label: 'Осмотры' } } },
        actions: {
          Идти: { input: { kind: 'cell', x: 'x', y: 'y' }, hint: 'Укажите доступную клетку. Силы в вылазке не расходуются.' },
          Осмотреть: { hint: 'На клетке с номером попросите ведущего описать находку.' },
        },
      },
    },
  })
}

export function excursion(home, raw, saved) {
  const view = home.session.view('gm')
  validate(home, view, raw)
  const options = structuredClone(raw)
  const { actors } = options
  const area = generateLocation({ ...options, count: actors.length })
  const build = buildSide(home, view, options, area)
  const session = createSession(build, saved === undefined ? { seed: 1 } : { state: saved })
  if (saved === undefined) {
    for (const actor of actors) {
      const player = view.assignments[actor]
      if (!player || view.pending.includes(actor)) continue
      const { sessionId, revision } = session.view('gm')
      const result = session.dispatch('gm', { sessionId, revision, requestId: randomUUID(), kind: 'assign', actor, player })
      if (!result.ok) throw Error(result.message)
    }
  }
  return { session, build, details: { options, origin: home.build.name, sites: area.sites, title: area.title } }
}

export function restoreExcursion(home, saved) {
  if (!record(saved) || saved.version !== 1 || !record(saved.state) ||
      Object.hasOwn(saved.state, 'excursion') || Object.keys(saved).some(k => !['version', 'options', 'state'].includes(k)))
    throw Error('В сохранении повреждены данные вылазки.')
  return excursion(home, saved.options, saved.state)
}
