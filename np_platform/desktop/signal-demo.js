// Дополнение только для библиотечной кампании. Внешние проекты с тем
// же ID получают обычное сравнение с файлом без автоматических правок.
// В готовом .npprj всё поведение задают обычные правила NP Script.
export function signalEdition(project) {
  const next = structuredClone(project)
  const { rules, campaign } = next
  const scout = rules.types.Следопыт
  const revision = /^1\.0\.([0-9]+)$/.exec(project.version)
  next.version = '1.1.' + (revision?.[1] ?? '0')
  next.description = 'У Иры две ракеты. Откройте «Рюкзак», чтобы подать сигнал. Длительность подсветки задаёт ведущий. ' + next.description
  scout.relations.ракетница = 'Ракетница'
  for (const id of ['ira', 'lev']) campaign.entities[id].relations.ракетница = 'flare'
  scout.fields.сигнал = { default: 0, min: 0, max: 12 }
  scout.fields.естьРакетница = { type: 'Boolean', calc: 'self.ракетница.владелец == self' }
  scout.fields.ракеты = { calc: 'self.естьРакетница ? self.ракетница.заряды : 0' }
  scout.fields.следующаяРакета = { calc: 'round(self.ракетница.длительность)' }
  scout.fields.можноПустить = { type: 'Boolean', calc: 'self.ракетница.запуск' }
  scout.statuses = {
    ...scout.statuses,
    Подсветка: {
      priority: 10,
      modifiers: [{ field: 'зоркость', add: 3 }],
      on_apply: ['self.сигнал = self.следующаяРакета'],
      on_expire: ['self.сигнал = 0'],
    },
  }
  scout.triggers.Подсветка = {
    event: 'пешком', when: 'self.сигнал > 0',
    do: ['self.сигнал -= 1', { if: 'self.сигнал == 0', then: ["remove(self, 'Подсветка')"] }],
  }
  rules.types.Ракетница = {
    fields: {
      заряды: { default: 2, min: 0, max: 2 },
      длительность: { default: 6, min: 1, max: 12 },
      запуск: { type: 'Boolean', default: true },
    },
    relations: { владелец: 'Следопыт?' },
    grantTo: 'владелец',
    grants: {
      Сигнал: {
        when: 'source.запуск && self.сигнал == 0 && source.заряды > 0',
        do: ['source.заряды -= 1', "apply(self, 'Подсветка')", "log('Осталось ракет', source.заряды)"],
      },
    },
  }
  campaign.entities.flare = { type: 'Ракетница', relations: { владелец: 'ira' } }
  campaign.scene.modes.Travel.actions.push('Сигнал')
  const { ui } = campaign
  ui.entities.flare = { label: 'Ракетница', ownerField: 'владелец', icon: 'fire' }
  ui.parameters = [
    { id: 'flare', field: 'длительность', label: 'Шагов на ракету',
      hint: 'Округляется до целого. Изменится только следующий запуск.' },
    { id: 'flare', field: 'запуск', label: 'Разрешить запуск',
      hint: 'Запрет сохраняет заряды и действующую подсветку.' },
  ]
  ui.fields.Ракетница = {
    владелец: { label: 'Владелец' }, заряды: { label: 'Остаток ракет' },
    длительность: { label: 'Шагов на ракету' }, запуск: { label: 'Запуск разрешён' },
  }
  ui.fields.Следопыт.сигнал = { label: 'Подсветка, шагов', compact: false, visibility: 'owner' }
  ui.fields.Следопыт.ракетница = { label: 'Ракетница', compact: false, visibility: 'owner' }
  ui.fields.Следопыт.естьРакетница = { label: 'Есть ракетница', compact: false, visibility: 'owner' }
  ui.fields.Следопыт.следующаяРакета = { label: 'Следующая ракета, шагов', compact: false, visibility: 'owner' }
  ui.fields.Следопыт.можноПустить = { label: 'Запуск разрешён', compact: false, visibility: 'owner' }
  ui.fields.Следопыт.ракеты = { label: 'Ракеты', compact: false, visibility: 'owner' }
  ui.panels.Следопыт.find(tab => tab.id === 'gear').rows.splice(1, 0, {
    title: 'Сигнальная ракетница', when: 'естьРакетница',
    fields: ['ракеты', 'можноПустить', 'следующаяРакета', 'сигнал', 'зрение'],
    text: 'Ракета даёт три клетки обзора. Дождитесь, пока погаснет предыдущая.',
    actions: ['Сигнал'],
  })
  ui.actions.Сигнал = {
    label: 'Пустить ракету', visibility: 'owner', icon: 'fire',
    hint: 'Запуск расходует одну ракету. Нужны разрешение ведущего и погасшая подсветка.',
  }
  return next
}
