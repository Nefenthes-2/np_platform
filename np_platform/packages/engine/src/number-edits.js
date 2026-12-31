import { numberEdit } from '../../shared/number-edit.js'
import { requireThat } from './protocol.js'

// Each operand is read from the same unmodified world. NP Script may then
// recalculate dynamic bounds or apply a status. Check the actual result on
// the draft before publishing any of it to the table.
export function editNumbers(world, ids, field, expression, type) {
  requireThat(type === 'Number' || type === 'Number?', 'FIELD', 'Выберите числовое поле.')
  const edits = ids.map(id => {
    const { min, max } = world.describe(id, field)
    const value = numberEdit(expression, world.get(id, field), { min, max })
    return { id, field, value }
  })
  const receipt = world.update(edits)
  requireThat(edits.every(({ id, value }) => world.get(id, field) === value),
    'NUMBER_EFFECT', 'Правило изменило результат. Проверьте ограничения поля и эффекты.')
  return receipt
}
