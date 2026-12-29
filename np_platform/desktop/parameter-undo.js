import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual as same } from 'node:util'
import { createSession } from '../packages/engine/index.js'
import { compileProject } from '../script.js'

function refuse(reason) {
  throw Error(reason + ' Исходное значение можно вернуть при новом запуске партии.')
}

function readPlan(plan) {
  const cmd = plan?.command
  if (plan?.kind !== 'parameter' || cmd?.kind !== 'set' ||
      !same(Object.keys(cmd).sort(), ['actor', 'field', 'kind', 'value']))
    refuse('Обновите список изменений ведущего.')
  const { actor, field, value } = cmd
  if (typeof actor !== 'string' || typeof field !== 'string' ||
      !(typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) ||
      typeof plan.expected !== typeof value || plan.expected === value)
    refuse('Проверьте тип и значения параметра.')
  return { kind: 'set', actor, field, value }
}

// Источником истины служат записанные входы. На листе значение уже может
// включать модификатор, даже полностью маскирующий действительную правку.
function verifyInput(build, view, state, { actor, field, value }, expected) {
  if (!build || build.id !== state.buildId || view.revision !== state.revision)
    refuse('Сменилась редакция или партия.')
  const parameter = view.parameters?.find(p => p.id === actor && p.field === field)
  if (!parameter || view.role !== 'gm') refuse('Автор больше не открывает этот параметр ведущему.')
  if (state.world.entities[actor]?.fields?.[field] !== expected)
    refuse('Значение уже изменилось в партии. Отмена затронула бы игровой прогресс.')
  if (typeof value === 'number' && (value < (parameter.min ?? -Infinity) || value > (parameter.max ?? Infinity)))
    refuse('Исходное значение выходит за текущие границы параметра.')
  // После смены приоритета старый план может указывать на то же поле с
  // тем же ожидаемым значением, но на другой исходный баланс.
  const source = compileProject(build.script).save().entities[actor]
  if (source?.fields?.[field] !== value) refuse('Изменилось исходное значение. Получите новый план отмены.')
}

function verifyResult(body, before, after, view, trial) {
  const { actor, field, value } = body
  const actual = after.world.entities[actor]?.fields
  if (!actual || actual[field] !== value)
    refuse('Ограничение или реакция правил меняет возвращаемое значение.')
  const receipt = after.journal.at(-1).receipts[0]
  if (after.world.seed !== before.world.seed || receipt.rolls.length)
    refuse('Отмена потребовала бы нового броска.')
  // Сценарий может явно вызвать событие с именем change. У штатного
  // события всегда указано поле, у emit его нет.
  if (receipt.suppressed.length || receipt.events.some(event => event.name !== 'change' || !event.field))
    refuse('Правила запускают дополнительные события при отмене.')
  if (after.board !== before.board || Object.values(view.entities).some(entity =>
    !same(entity.position, trial.entities[entity.id]?.position)))
    refuse('Отмена изменила бы карту или расположение фигур.')

  // Нормализуем только собственный снимок пробы. Производные величины
  // могут пересчитаться. Запасы, связи и статусы должны остаться прежними.
  actual[field] = before.world.entities[actor].fields[field]
  if (!same(after.world, before.world))
    refuse('Отмена изменила бы другие значения, связи или статусы в партии.')
  // Даже при прежнем остатке в снимке списание и возврат уже попали бы
  // в журнал двумя событиями. Пересчёты производных полей допустимы.
  const changed = new Set()
  for (const { id, field } of receipt.changes) {
    const row = before.world.entities[id]
    if (!Object.hasOwn(row.fields ?? {}, field) && !Object.hasOwn(row.relations ?? {}, field)) continue
    const key = JSON.stringify([id, field])
    if (changed.has(key)) refuse('Реакция правил повторно меняет одно и то же поле.')
    changed.add(key)
  }
}

// Синхронно на хосте после проверки роли, текущего стола и версии модели.
// Только вызывающий код отправляет реальную команду с исходным конвертом.
export function prepareParameterUndo(session, plan, build) {
  const body = readPlan(plan)
  const view = session.view('gm')
  const state = session.save()
  verifyInput(build, view, state, body, plan.expected)
  // check в Engine не моделирует set. Восстановление не повторяет начало
  // хода, а временный список pending никак не меняет права реального стола.
  let probe
  try {
    probe = createSession(build, { state })
  } catch {
    refuse('Не удалось проверить снимок на текущей сборке.')
  }
  const { sessionId, revision } = view
  const result = probe.dispatch('gm', {
    ...body, requestId: randomUUID(), sessionId: probe.view('gm').sessionId, revision,
  })
  if (!result.ok) refuse('Правила отклонили возврат значения. ' + result.message.replace(/\.?$/, '.'))
  verifyResult(body, state, probe.save(), view, result.view)
  return { body, sessionId, revision }
}
