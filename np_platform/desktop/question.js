// Shared by the Windows application and Web Runner. Titles, campaign names
// and paths stay text. The initial focus and every implicit dismissal cancel.
export function mountQuestion(translate = text => text) {
  const panel = document.createElement('dialog')
  panel.className = 'np-question'
  panel.id = 'replace'
  panel.setAttribute('role', 'alertdialog')
  panel.setAttribute('aria-labelledby', 'replace-title')
  panel.setAttribute('aria-describedby', 'replace-detail')
  const where = document.createElement('div')
  where.className = 'np-question-section'
  const title = document.createElement('h2')
  title.id = 'replace-title'
  const detail = document.createElement('p')
  detail.id = 'replace-detail'
  const actions = document.createElement('div')
  actions.className = 'dialog-actions'
  function button(value) {
    const b = document.createElement('button')
    b.type = 'button'
    b.value = value
    b.onclick = () => panel.close(value)
    return b
  }
  const cancel = button('cancel')
  cancel.autofocus = true
  const agree = button('agree')
  const close = button('close')
  close.setAttribute('aria-label', translate('Закрыть без изменений'))
  close.textContent = '×'
  actions.append(cancel, agree)
  panel.append(where, title, detail, actions, close)
  document.body.append(panel)
  // Stop application shortcuts without breaking native tab, space or Escape.
  panel.addEventListener('keydown', e => {
    e.stopPropagation()
    if (e.isComposing || (e.repeat && ['Enter',' ','Escape'].includes(e.key)) ||
        (e.ctrlKey || e.metaKey) && e.code === 'KeyS') e.preventDefault()
  })
  let pending
  panel.addEventListener('close', () => {
    const resolve = pending
    pending = null
    resolve?.(panel.returnValue === 'agree')
  })
  return function ask({ message, detail: text, action = 'Продолжить', cancel: back = 'Отмена',
    section = 'Игровой стол' }) {
    if (pending) return Promise.resolve(false)
    where.textContent = translate(section)
    title.textContent = translate(message)
    detail.textContent = String(text ?? '').split('\n').map(line => translate(line)).join('\n')
    agree.textContent = translate(action)
    cancel.textContent = translate(back)
    panel.returnValue = 'cancel'
    panel.showModal()
    return new Promise(resolve => { pending = resolve })
  }
}
