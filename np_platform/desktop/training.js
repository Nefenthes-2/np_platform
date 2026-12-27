// Only a built-in exercise can install a driver. The file opened in Maker,
// exported campaigns and ordinary games all keep their original turn order.
export function trainExample(game, key, source, options = {}) {
  if (key !== 'outpost') return game.train(source, options)
  const { project, opponent } = outpostDrill(source)
  return game.train(project, { ...options, opponent })
}

// The same NP Script status still runs the counterattack exactly once. It
// belongs to a third seat here, after the defender's wounds have ticked.
export function outpostDrill(source) {
  const project = structuredClone(source)
  const { scene, entities, ui } = project.campaign
  const { types } = project.rules
  const actor = 'opposition'
  types.Сторона = {
    turnPriority: 30,
    relations: { пост: 'Пост' },
    statuses: { Вахта: types.Боец.statuses.Вахта },
  }
  entities[actor] = {
    type: 'Сторона', relations: { пост: 'post' },
    statuses: { Вахта: entities.lev.statuses.Вахта },
  }
  delete entities.lev.statuses.Вахта
  scene.participants.push(actor)
  // Only the training copy has a third seat. The authored game still
  // resolves the same response immediately after its second hero.
  scene.modes.Fight.teams = [
    { label: 'Защитники', members: ['ira', 'lev'] },
    { label: 'Противники', members: [actor] },
  ]
  ui.entities[actor] = { label: 'Отряд противника', icon: 'sword' }
  ui.fields.Сторона = { пост: { visibility: 'gm' } }

  // The target or damage may be identical two rounds in a row. Record only
  // an actual hit, inside the existing target and shield checks. A reserve
  // or a dismissed fighter never contributes an old hit to the next round.
  const enemy = types.Противник
  enemy.relations = { ...enemy.relations, цельУдара: 'Боец?' }
  enemy.fields.ударов = 0
  enemy.fields.заблокирован = false
  ui.fields.Противник.ударов = { label: 'Ударов за бой', compact: false }
  ui.fields.Противник.заблокирован = { label: 'Удар пришёлся в щит', compact: false }
  ui.fields.Противник.цельУдара = { label: 'Цель ответа', compact: false }
  const impact = enemy.triggers.Атака.do.find(e => e.let?.кто)?.do
    .find(e => e.if === 'кто != null')?.then.find(e => e.let?.защита)
  if (!impact) throw Error('Проверьте правило удара в тренировке «Заслон».')
  impact.do.push('self.ударов += 1', 'self.заблокирован = защита', 'self.цельУдара = кто')

  const opponents = entities.post.relations.враги
  const heroes = entities.post.relations.отряд
  const opponent = {
    actor, duration: 4000,
    finished: gm => gm.entities.post.fields.конец,
    result: player => player.entities.ira?.fields.итог,
    // These arguments are the two player projections, never the GM log.
    report(before, after) {
      return opponents.flatMap(id => {
        const first = before.entities[id], last = after.entities[id]
        if (!first?.position || !last?.position || last.fields.ударов !== first.fields.ударов + 1) return []
        const goal = last.fields.цельУдара
        if (!heroes.includes(goal) || !before.entities[goal]?.position || !after.entities[goal]?.position ||
            !Number.isFinite(last.fields.урон)) return []
        const effect = (last.fields.заблокирован ? 'Щит · ' : '') + 'урон ' + last.fields.урон
        return [{ id, target: goal, effect }]
      })
    },
  }
  return { project, opponent }
}
