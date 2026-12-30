import { ensure, record, text } from './checks.js'

// These four strings are author metadata, separate from player assignments.
// Never insert defaults or rewrite legacy gm. Both would change build IDs.
export const entityAccessKeys = ['visibility', 'description', 'team', 'inventoryVisibility']

function checkVisibility(value, path) {
  if (value === undefined) return
  ensure(['public', 'protected', 'owner', 'private', 'gm'].includes(value), 'VISIBILITY', path,
    'выберите public, protected, owner или private. Прежнее значение gm также допустимо')
}

export function checkAccess(meta, path, entity = false) {
  checkVisibility(meta.visibility, path + '.visibility')
  if (!entity) {
    for (const key of ['description', 'team', 'inventoryVisibility']) {
      ensure(meta[key] === undefined, 'KEY', path + '.' + key, 'это свойство задаётся у сущности')
    }
    return
  }
  checkVisibility(meta.inventoryVisibility, path + '.inventoryVisibility')
  if (meta.description !== undefined) {
    ensure(typeof meta.description === 'string' && meta.description.length <= 2000, 'TEXT', path + '.description',
      'описание должно быть строкой до 2000 символов')
  }
  if (meta.team !== undefined) {
    text(meta.team, path + '.team', 80)
    ensure(meta.team.trim() === meta.team, 'TEXT', path + '.team',
      'уберите пробелы по краям названия команды')
  }
}

// A standalone overlay need not supply the object or field itself. Check the
// policy before merging so a higher priority cannot mask a misspelt value.
export function checkPackAccess(ui, root) {
  function entries(group, path, entity = false) {
    if (group === undefined) return
    for (const [id, info] of Object.entries(record(group, path))) {
      const at = path + '.' + id
      checkAccess(record(info, at), at, entity)
    }
  }
  entries(ui.entities, root + '.entities', true)
  entries(ui.actions, root + '.actions')
  if (ui.fields !== undefined) {
    for (const [type, group] of Object.entries(record(ui.fields, root + '.fields'))) {
      entries(group, root + '.fields.' + type)
    }
  }
}
