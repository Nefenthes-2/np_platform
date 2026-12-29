import { newProject } from '../model.js'
import { boost, crew } from './pack-fixture.mjs'
import { illustratedProject, testImage } from './resource-fixture.mjs'

// A real "Маяк" build with a partial override, two suppressed sources and
// one new concrete type using a package-defined enum and structure.
export async function watch() {
  const p = await illustratedProject()
  p.pack_format = 2
  const technician = { type: 'Техник', fields: { x: 1, y: 2, подготовка: 3 }, relations: { станция: 'station' } }
  p.rules.entities = { old: structuredClone(technician), original: structuredClone(technician) }
  const lower = boost('better', 5, {
    priority: 6, name: 'Вахта',
    entities: { sailor: technician, old: { fields: { подготовка: 4 } } },
    ui: { entities: { sailor: { icon: 'crown', label: 'Дозорный', portrait: 'face' } } },
  })
  const upper = {
    format: 2, id: 'upper', version: '1', priority: 10, name: 'Старшая вахта',
    rules: {
      enums: { Время: ['Утро', 'Ночь'] }, structs: { Место: { ряд: 'Number', борт: 'String' } },
      types: { Смена: { fields: { начало: { type: 'Время' }, пост: { type: 'Место' } },
        relations: { дежурный: 'Техник' } } },
    },
    entities: { sailor: { fields: { y: 4 } } }, ui: { entities: { sailor: { icon: 'shield' } } },
  }
  const off = { format: 2, id: 'off', version: '1', rules: { types: { Disabled: { fields: {} } } },
    entities: { hidden: { type: 'Disabled' } } }
  p.packs = [crew(p), upper, lower, off]
  p.pack_settings = { off: { enabled: false } }
  p.campaign.entities.old = { fields: { x: 3 } }
  return p
}

export function family() {
  const p = newProject('Союзники')
  p.rules.types = {
    Житель: { abstract: true, fields: { имя: { type: 'String' }, опыт: { type: 'Number', min: 0, max: 10 } } },
    Гид: {
      extends: 'Житель',
      fields: { знак: { type: 'Number', constant: true, calc: 'self.опыт + 3' }, максимум: { calc: 'self.опыт + 1' } },
      relations: { главный: 'Житель', отряд: 'List<Житель>', друзья: 'Set<Житель>', напарник: 'Житель?' },
      statuses: { Укрытие: { maxStacks: 3, duration: 5 } },
    },
    Спутник: { extends: 'Житель' },
    Лодка: { fields: {} },
  }
  p.rules.entities = { лодка: { type: 'Лодка' }, спутник: { type: 'Спутник', fields: { имя: 'Лис', опыт: 2 } } }
  p.campaign.entities.alpha = {
    type: 'Гид', fields: { имя: 'alpha', опыт: 4 }, constants: { знак: 8 },
    relations: { главный: 'alpha', отряд: ['спутник', 'alpha', 'спутник'], друзья: ['alpha', 'спутник'], напарник: null },
    statuses: { Укрытие: { stacks: 2, remaining: 2 } },
  }
  p.campaign.scene.participants = ['alpha']
  p.campaign.scene.hidden = ['alpha']
  p.assets.face = testImage('Портрет.png', 70)
  p.campaign.ui.entities = { alpha: { label: 'Ольха', icon: 'leaf', portrait: 'face', greeting: { field: 'имя', range: 3 } } }
  return p
}
