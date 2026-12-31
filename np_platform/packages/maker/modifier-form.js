import { check, entries, get, own } from './model.js'
import { button, hint, labeled, pair, row, select, stack, toggle } from './ui.js'

const fieldError = 'Выберите числовое поле исполнителя.'
const parameterError = 'Выберите параметр типа Number или добавьте его.'
const targetError = 'Для проверки и цели нужны разные параметры.'
const bindingError = 'Для поправки выберите действие без клетки.'

// The rule owns the calculation. Runner supplies exactly one declared argument
// and keeps all other arguments under the ordinary action and target controls.
export function checkBinding(point, fields, params, binding, target) {
  const enabled = toggle('Разрешить ведущему разовую поправку', point)
  enabled.control.dataset.maker = 'check-enable'
  const bases = entries(fields).filter(([, def]) => def.type === 'Number').map(([key]) => key)
  const field = select([['', 'Выберите поле'], ...bases], point?.field ?? '', false)
  const param = select([])
  field.dataset.maker = 'check-field'
  param.dataset.maker = 'check-param'
  for (const option of field.options) if (option.value) option.translate = false
  let chosen = point?.param
  const error = hint('')
  error.setAttribute('role', 'status')
  const add = button('Добавить параметр проверки', 'plus', () => {
    try {
      const current = params.read()
      let key = 'проверка'
      for (let i = 2; own(current, key) || key === target.value.trim(); i++) key = 'проверка' + i
      params.add(key, 'Number')
      chosen = key
      update()
      param.focus()
    } catch (e) {
      error.hidden = false
      error.textContent = e.message
    }
  }, 'mk-subtle')
  add.dataset.maker = 'check-new'
  const content = stack(pair(labeled('Основа проверки', field), labeled('Параметр правила', param)),
    row(add), error, hint('В правиле используйте выбранный параметр. Runner передаст в него значение поля с поправкой. Само поле не изменится.'),
    hint('Настройка общая для всех действий с этим именем. У каждого исполнителя нужны такие же поле и параметр.'))
  const node = stack(enabled.node, content)
  node.dataset.checkBinding = ''
  const issue = values => {
    if (binding.value === 'cell') return bindingError
    if (!field.value || get(fields, field.value)?.type !== 'Number') return fieldError
    if (!param.value || get(values, param.value) !== 'Number') return parameterError
    if (['entity', 'group'].includes(binding.value) && param.value === target.value.trim()) return targetError
    return ''
  }

  function update() {
    content.hidden = !enabled.value
    if (content.hidden) return
    let values
    try { values = params.read() } catch { values = {} }
    const names = entries(values).filter(([, kind]) => kind === 'Number').map(([key]) => key)
    if (chosen == null && names.length === 1) chosen = names[0]
    param.replaceChildren(new Option('Выберите параметр', ''))
    for (const name of names) {
      const option = new Option(name, name)
      option.translate = false
      param.add(option)
    }
    param.value = names.includes(chosen) ? chosen : ''
    error.textContent = issue(values)
    error.hidden = !error.textContent
    add.hidden = names.length > 0
  }
  enabled.control.addEventListener('change', update)
  field.addEventListener('change', update)
  param.addEventListener('change', () => { chosen = param.value; update() })
  params.node.addEventListener('input', update)
  params.node.addEventListener('click', event => { if (event.target.closest('button')) update() })
  binding.addEventListener('change', update)
  target.addEventListener('input', update)
  update()
  return { node, read(values) {
    if (!enabled.value) return
    const failure = issue(values)
    check(!failure, failure)
    return { field: field.value, param: param.value }
  } }
}
