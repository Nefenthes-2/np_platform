import { ensure, key, record, reference } from './checks.js'
import { asBytes, checkJson, envelope, parseJson, payload } from './json.js'
import { commit, fileOperation, readBytes } from './files.js'
import { buildProject, inspectProject } from './build.js'
import { sceneMaps } from './maps.js'
import { checkTemplate, externalLinks } from './template.js'
import { entityAccessKeys } from './access.js'

const kind = 'np-entity'

function packageEntity(source, id) {
  key(id, 'id')
  const { build, schema } = inspectProject(source)
  const entities = build.script.entities
  const entity = reference(entities, id, 'id')
  ensure(!sceneMaps(build.scene).some(map => map.terrain.id === id), 'MAP', 'id',
    'объект с сеткой карты переносится вместе с проектом')
  const definitions = schema.types[entity.type].fields
  const annotations = values => Object.fromEntries(Object.keys(values).map(name => [name, definitions[name].type]))

  // Только исходные значения экземпляра из итогового слоя. Никаких
  // вычислений, статусов, команд, назначений или объектов по ту сторону связей.
  const fields = entity.fields ?? {}
  const relations = entity.relations ?? {}
  const links = Array.from(externalLinks({ id, relations }), ([target, names]) => ({
    id: target, type: entities[target].type, fields: [...names],
  }))
  const template = {
    id, type: entity.type, fields, relations,
    fieldTypes: annotations(fields), relationTypes: annotations(relations), links,
  }
  const meta = build.ui.entities[id]
  if (meta?.label !== undefined) template.label = meta.label
  if (meta?.icon !== undefined) template.icon = meta.icon
  if (meta?.portrait !== undefined) template.portrait = { id: meta.portrait, ...build.assets[meta.portrait] }
  for (const key of entityAccessKeys) if (meta?.[key] !== undefined) template[key] = meta[key]
  const value = { projectId: build.projectId, template: checkTemplate(template) }
  return { value, bytes: asBytes(envelope(kind, value), 'entity.npent') }
}

function unpack(bytes, label) {
  ensure(bytes instanceof Uint8Array, 'FORMAT', label, 'нужны байты файла .npent')
  const value = payload(parseJson(bytes, label), kind, label)
  record(value, label + '.value', ['projectId', 'template'])
  key(value.projectId, label + '.value.projectId')
  checkTemplate(value.template)
  return value
}

export function encodeEntity(source, id) {
  return packageEntity(source, id).bytes
}

export function decodeEntity(bytes) {
  return unpack(bytes, 'entity.npent').template
}

export async function readEntity(path) {
  return fileOperation(path, async file => unpack(await readBytes(file), file).template)
}

export async function exportEntity(path, source, id) {
  const { value, bytes } = packageEntity(source, id)
  return fileOperation(path, file => commit(file, bytes, (previous, at) => {
    const old = unpack(previous, at)
    ensure(old.projectId === value.projectId && old.template.id === id && old.template.type === value.template.type,
      'CONFLICT', at, 'здесь другая заготовка. Выберите новое имя файла')
  }))
}

function installPortrait(source, { id, ...image }) {
  const assets = source.assets ??= {}
  for (const [otherId, other] of Object.entries(assets)) {
    if (other.mime === image.mime && other.data === image.data) return otherId
  }
  const base = id.length > 250 ? 'portrait' : id
  let chosen = id
  for (let n = 2; Object.hasOwn(assets, chosen); n++) chosen = base + '-' + n
  assets[chosen] = image
  return chosen
}

function checkInputs(template, fields, definitions) {
  const names = new Set([...Object.keys(template.fieldTypes), ...Object.keys(fields)])
  for (const name of names) {
    const overridden = Object.hasOwn(fields, name)
    const at = (overridden ? 'options.fields.' : 'template.fields.') + name
    const def = reference(definitions, name, at)
    ensure(def.writable && !def.relation, 'TYPE', at, 'нужно обычное исходное поле')
    ensure(overridden || def.type.replace(/\?$/, '') === template.fieldTypes[name].replace(/\?$/, ''), 'TYPE', at,
      'в проекте нужен тип ' + def.type + '. Укажите новое значение поля')
  }
}

function accepts(types, actual, required) {
  for (let name = actual; name; name = types[name].extends) {
    if (name === required) return true
  }
  return false
}

function bindRelations(template, id, links, definitions, entities, types) {
  const form = type => /^(List|Set)</.exec(type)?.[1]
  const external = new Set(template.links.map(link => link.id))
  for (const [old, target] of Object.entries(links)) {
    const at = 'options.links.' + old
    ensure(external.has(old), 'MISSING_REF', at, 'этой внешней ссылки нет в заготовке')
    key(target, at)
  }
  return Object.fromEntries(Object.entries(template.relations).map(([name, value]) => {
    const at = 'template.relations.' + name
    const def = reference(definitions, name, at)
    const group = form(def.type)
    ensure(def.relation && group === form(template.relationTypes[name]), 'TYPE', at,
      'нужна совместимая связь. В проекте указан тип ' + def.type)
    const required = group ? def.type.slice(group.length + 1, -1) : def.type.replace(/\?$/, '')
    function bind(old) {
      if (old === null) {
        ensure(def.type.endsWith('?'), 'MISSING_REF', at, 'в проекте требуется ссылка на ' + required)
        return null
      }
      const self = old === template.id
      const path = self ? at : 'options.links.' + old
      const target = self ? id : (Object.hasOwn(links, old) ? links[old] : old)
      ensure(self || Object.hasOwn(entities, target), 'MISSING_REF', path,
        'нет «' + target + '». Для связи «' + name + '» выберите объект типа ' + required)
      const actual = self ? template.type : entities[target].type
      ensure(accepts(types, actual, required), 'REF_TYPE', path,
        'для связи «' + name + '» нужен ' + required + ', у «' + target + '» тип ' + actual)
      return target
    }
    return [name, Array.isArray(value) ? value.map(bind) : bind(value)]
  }))
}

export function importEntity(source, template, options) {
  checkTemplate(checkJson(template, 'template'))
  record(checkJson(options, 'options'), 'options', ['id', 'links', 'fields'])
  const { id, links = {}, fields = {} } = options
  key(id, 'options.id')
  record(links, 'options.links')
  record(fields, 'options.fields')
  const { source: next, build, schema } = inspectProject(source)
  const entities = build.script.entities
  ensure(!Object.hasOwn(entities, id), 'CONFLICT', 'options.id', 'ID «' + id + '» уже занят в проекте')
  const type = reference(schema.types, template.type, 'template.type')
  ensure(!type.abstract, 'TYPE', 'template.type', 'для экземпляра нужен конкретный тип')
  checkInputs(template, fields, type.fields)
  const values = { ...template.fields, ...fields }
  const relations = bindRelations(template, id, links, type.fields, entities, schema.types)
  const instance = { type: template.type }
  if (Object.keys(values).length) instance.fields = structuredClone(values)
  if (Object.keys(relations).length) instance.relations = relations
  // Конструктор мог использовать один и тот же словарь в двух слоях.
  // При добавлении отделяем изменяемый слой, даже если на него есть ссылка.
  next.campaign.entities = { ...next.campaign.entities, [id]: instance }

  if (template.label !== undefined || template.portrait !== undefined || template.icon !== undefined ||
      entityAccessKeys.some(key => template[key] !== undefined)) {
    next.campaign.ui ??= {}
    const meta = {}
    if (template.label !== undefined) meta.label = template.label
    if (template.icon !== undefined) meta.icon = template.icon
    if (template.portrait !== undefined) meta.portrait = installPortrait(next, template.portrait)
    for (const key of entityAccessKeys) if (template[key] !== undefined) meta[key] = template[key]
    next.campaign.ui.entities = { ...next.campaign.ui.entities, [id]: meta }
  }
  // Имена структур, перечисления, ограничения полей и граф зависимостей
  // проверяются вместе с действительными правилами целевого проекта.
  buildProject(next)
  return next
}
