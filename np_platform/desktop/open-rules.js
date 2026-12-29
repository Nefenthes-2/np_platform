// Match blankProject's source shape without importing the Node project compiler
// in the Web preview. Each call owns its templates, rules and terrain rows.
export function openRules({ grid = 'square', language = 'ru', map = true, width = 24, height = 16 } = {}) {
  const text = (ru, en) => language === 'en' ? en : ru
  if (grid !== 'square' && grid !== 'hex')
    throw new RangeError(text('Выберите квадратную или шестиугольную сетку.', 'Choose a square or hex grid.'))
  if (typeof map !== 'boolean') throw new TypeError(text('Укажите map: true или false.', 'Use map: true or false.'))
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1)
    throw new RangeError(text('Укажите целые размеры от 1.', 'Use positive integers for the dimensions.'))
  // Project counts rows as well as cells. Leave space for the rules and catalog.
  if (map && (width * height > 490000 || (width + 1) * height > 499000))
    throw new RangeError(text('Уменьшите ширину или высоту карты.', 'Reduce the map width or height.'))

  const name = text('Открытые правила', 'Open rules')
  const version = '1.0.0'
  const coordinates = map ? { x: 0, y: 0 } : {}
  const types = {
    NPBlank: { fields: {} },
    Target: {
      fields: { ...coordinates, hp: { default: 8, min: 0 }, armor: { default: 0, min: 0 } },
    },
    Character: {
      extends: 'Target',
      fields: {
        power: 2, bonus: 0,
        damage: { type: 'Number', calc: 'max(0, self.power + self.bonus)' },
      },
      actions: {
        attack: {
          params: { target: 'Target' },
          when: 'self != target && self.hp > 0 && target.hp > 0' + (map ? ' && adjacent(self, target.x, target.y)' : ''),
          do: ['target.hp -= max(0, self.damage - target.armor)'],
        },
      },
    },
    Supplies: { fields: { ...coordinates, contents: '', quantity: { default: 3, min: 0 } } },
  }
  const rules = { name, version, types, grid }
  const scene = { id: 'start', mode: 'free', participants: [], hidden: [], turnStart: null, map: null }
  const actions = {
    attack: {
      label: text('Атаковать', 'Attack'), icon: 'sword', input: { kind: 'entity', param: 'target' },
      hint: map
        ? text('Выберите цель на соседней клетке. Броня уменьшает урон.', 'Choose an adjacent target. Armor reduces damage.')
        : text('Дистанцию определяет ведущий. Броня уменьшает урон.', 'The GM decides range. Armor reduces damage.'),
    },
  }
  if (map) {
    scene.map = { x: 'x', y: 'y', grid, pieces: [], terrain: Array.from({ length: height }, () => Array(width).fill(1)) }
    // Both actions use the same edges. Odd hex rows are shifted to the right.
    rules.functions = {
      adjacent: {
        params: { actor: 'Target', x: 'Number', y: 'Number' },
        when: grid === 'square'
          ? 'abs(actor.x - x) + abs(actor.y - y) == 1'
          : 'actor.y == y && abs(actor.x - x) == 1 || ' +
            'abs(actor.y - y) == 1 && (x == actor.x || x == actor.x + (actor.y % 2 == 0 ? -1 : 1))',
      },
    }
    types.Character.actions.move = {
      params: { x: 'Number', y: 'Number' }, when: 'self.hp > 0 && adjacent(self, x, y)',
      do: ['self.x = x', 'self.y = y'],
    }
    actions.move = {
      label: text('Идти', 'Move'), icon: 'route', input: { kind: 'cell', x: 'x', y: 'y' },
      hint: text('Выберите соседнюю клетку или конец пути. Шаги бесплатны.', 'Choose a neighboring cell or a destination. Steps are free.'),
    }
  }
  function template(id, label, icon, type, fields) {
    return { id, label, entity: { type, fields }, ui: { label, icon } }
  }
  const templates = [
    template('fighter', text('Боец', 'Fighter'), 'sword', 'Character', { hp: 12, armor: 1, power: 4 }),
    template('npc', text('Неигровой персонаж', 'NPC'), 'chat', 'Character', { hp: 8, armor: 0, power: 2 }),
    template('object', text('Разрушаемый объект', 'Destructible object'), 'hammer', 'Target', { hp: 6, armor: 1 }),
    template('supplies', text('Припасы', 'Supplies'), 'bag', 'Supplies', { quantity: 3 }),
  ]
  const fields = {
    Target: { hp: { label: text('Прочность', 'Durability') }, armor: { label: text('Броня', 'Armor') } },
    Character: {
      hp: { label: text('Здоровье', 'Health') }, power: { label: text('Сила', 'Power') },
      bonus: { label: text('Поправка к урону', 'Damage modifier'), signed: true },
      damage: { label: text('Урон до брони', 'Damage before armor') },
    },
    Supplies: { contents: { label: text('Содержимое', 'Contents') }, quantity: { label: text('Количество', 'Quantity') } },
  }
  return {
    format: 1, id: 'open-rules', name, version, rules, packs: [],
    campaign: { entities: {}, scene, ui: { entities: {}, fields, actions }, templates }, assets: {},
  }
}
