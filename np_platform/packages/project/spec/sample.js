import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export async function folder(t) {
  const path = await mkdtemp(join(tmpdir(), 'np-project-'))
  t.after(() => rm(path, { recursive: true, force: true }))
  return path
}

export function sample() {
  return {
    format: 1, id: 'почта', name: 'Почта у причала', version: '1.0.0',
    rules: {
      name: 'Маршрут', version: '1.0.0',
      types: {
        Работник: {
          abstract: true,
          fields: {
            опыт: 2, лимит: { calc: 'self.опыт + 2' }, силы: { min: 0, max: 'self.лимит' },
            заметка: '', x: 0, y: 0,
          },
        },
        Курьер: {
          extends: 'Работник',
          actions: {
            Идти: { params: { кX: 'Number', кY: 'Number' }, do: ['self.x = кX', 'self.y = кY'] },
          },
          statuses: { Усталость: { duration: 2, modifiers: [{ field: 'опыт', add: -1 }] } },
        },
        Письмо: {
          relations: { owner: 'Курьер' },
          grantTo: 'owner',
          grants: {
            Передать: { params: { кому: 'Курьер' }, cost: { силы: 1 }, do: ['source.owner = кому'] },
          },
        },
        Район: { fields: { пол: { type: 'List<List<Number>>' } } },
      },
      entities: {
        'порт:почта': { type: 'Район', fields: { пол: [[1, 2, 0], [1, 1, 1]] } },
      },
    },
    packs: [{
      id: 'персонажи', version: '1.0.0',
      entities: { ник: { type: 'Курьер', fields: { x: 1, y: 1, опыт: 8 } } },
    }],
    campaign: {
      entities: {
        ник: { type: 'Курьер', fields: { x: 1, заметка: 'Секрет' } },
        вика: { type: 'Курьер' },
        'письмо.1': { type: 'Письмо', relations: { owner: 'вика' } },
      },
      scene: {
        id: 'pier', mode: 'turns', participants: ['вика', 'ник'], hidden: ['порт:почта'],
        map: { x: 'x', y: 'y', terrain: { id: 'порт:почта', field: 'пол' }, pieces: ['вика', 'ник'] },
      },
      ui: {
        entities: { вика: { label: 'Вика', portrait: 'аватар' } },
        fields: {
          Работник: { заметка: { visibility: 'gm' }, силы: { visibility: 'owner', maxField: 'лимит' } },
          Курьер: { заметка: { label: 'Подсказка ведущему' } },
        },
        actions: {
          Идти: { label: 'Шаг', input: { kind: 'cell', x: 'кX', y: 'кY' } },
          Передать: { input: { kind: 'entity', param: 'кому' } },
        },
      },
    },
    assets: {
      аватар: {
        name: 'портреты/Вика.gif', mime: 'image/gif',
        data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
      },
    },
  }
}
