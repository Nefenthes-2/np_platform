import { readFileSync } from 'node:fs'
import { compileProject } from '../src/index.js'

const project = JSON.parse(readFileSync(new URL('./courier.npscript', import.meta.url), 'utf8'))
const game = compileProject(project, { seed: Number(process.argv[2] ?? 2) })

function play(name, args) {
  const check = game.check('гонец', name, args)
  if (!check.ok) throw new Error(check.reason)
  console.log('\n' + name)
  for (const { id, field, amount } of check.costs)
    console.log('  Цена действия', id + '.' + field, '−' + amount)

  const report = game.run('гонец', name, args)
  for (const { sides, dice } of report.rolls) console.log('  d' + sides, dice.join(', '))
  for (const line of report.log) console.log(' ', line)
  for (const { id, field, before, after } of report.changes)
    console.log(' ', id + '.' + field, before, '→', after)
}

play('ВзятьЗаказ')
play('Купить', { товар: 'шестерня' })
play('Осмотреть')
for (let i = 0; i < 3; i++) play('Идти')
play('СдатьЗаказ')
console.log('\nПовторная награда', game.check('гонец', 'СдатьЗаказ').ok ? 'доступна' : 'недоступна')
