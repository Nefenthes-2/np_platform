import { playable } from './playable.js'
import { compileProject, describeProject, parseLambda } from '../script.js'
import { buildProject } from '../packages/project/index.js'

import { diagnostic } from './diagnostic.js'
export { diagnostic }

// Формы остаются доступны и при незавершённых ссылках. Текущие значения считаем
// только для полной сборки, поэтому ошибка проекта не выглядит как нулевой стат.
export function inspect(source) {
  const result = { schema: null, entities: {}, errors: [], origins: {}, overrides: [] }
  try {
    const build = buildProject(source)
    const world = compileProject(build.script)
    const schema = world.schema()
    result.schema = schema
    result.origins = build.origins
    result.overrides = build.overrides
    if (build.packManifest) result.packManifest = build.packManifest
    result.entities = Object.fromEntries(world.ids.map(id => {
      const type = build.script.entities[id].type
      const fields = Object.fromEntries(Object.keys(schema.types[type].fields).map(k => [k, world.get(id, k)]))
      return [id, { type, fields }]
    }))
    result.playable = playable(build.scene)
  } catch (error) {
    result.errors.push(diagnostic(error))
    try {
      // Grid policy belongs to the project. Broken campaign references must
      // not prevent the rules editor from describing an otherwise valid schema.
      const { grid, ...scriptRules } = source.rules
      result.schema = describeProject(scriptRules)
    } catch { /* первая ошибка уже содержит путь */ }
  }
  return result
}

export function parse(category, text) {
  const value = category === 'effect' && typeof text === 'string' ? [text] : text
  return parseLambda(category, value)
}
