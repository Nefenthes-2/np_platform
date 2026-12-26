import { mountRunner } from '../view.js'

// Node импортирует этот же модуль при проверке зависимостей без окна.
if (typeof document !== 'undefined') {
  const panel = document.getElementById('runner')
  panel.hidden = false
  for (const other of document.querySelectorAll('body > main > section')) if (other !== panel) other.hidden = true
  document.querySelector('[data-tab=library]').removeAttribute('aria-current')
  document.querySelector('[data-tab=runner]').setAttribute('aria-current', 'page')
  const runner = mountRunner(panel, { ...window.np, library() {} })
  function update(status) {
    document.getElementById('context').textContent = status.view?.name ?? ''
    document.getElementById('session-state').textContent = status.connection === 'local' ? 'За столом' : 'Игрок'
    runner.update(status)
  }
  update(await window.np.status())
  window.np.onStatus(update)
  window.runner = runner
  document.body.dataset.ready = 'true'
}
