import { illustratedProject } from './resource-fixture.mjs'
import { presetGenerator } from '../../engine/wilderness.js'

export const limitPath = ['rules', 'types', 'Техник', 'fields', 'лимит', 'calc']

export async function legacyGame() {
  const project = await illustratedProject()
  project.campaign.generators = [presetGenerator('forest')]
  return project
}

// In 0.8 the replacement omits подготовка, restoring the type default.
// In format 2 this property survives from the underlying entity instead.
export async function oldOverride() {
  const project = await illustratedProject()
  const { ira } = project.campaign.entities
  delete project.campaign.entities.ira
  project.rules.entities = { ira: { ...ira, fields: { ...ira.fields, подготовка: 7 } } }
  project.packs = [{ id: 'crew-old', version: '1.0.0', entities: { ira } }]
  return project
}

export function boost(id, n, extra = {}) {
  return {
    format: 2, id, version: '1.0.0',
    rules: { types: { Техник: { fields: { лимит: { calc: n + ' + self.подготовка' } } } } },
    ...extra,
  }
}

export function crew(project) {
  return boost('crew.extra', 3, {
    name: 'Запасная смена', version: '2.0.0', conflict_policy: 'atomic',
    entities: { 'new.ira': { type: 'Техник', fields: { x: 1, y: 2 }, relations: { станция: 'station' } } },
    assets: { 'face.spare': { ...project.assets.face, name: 'Запасной портрет' } },
    ui: { entities: { 'new.ira': { label: 'Дублёр', portrait: 'face.spare' } } },
    maps: { 'island.2': {
      label: 'Остров · вторая смена',
      map: { ...structuredClone(project.campaign.scene.map), background: 'face.spare' },
    } },
  })
}
