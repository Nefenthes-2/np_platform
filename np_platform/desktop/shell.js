import { mountQuestion } from './question.js'
import { mountLibrary } from './library.js'

export const $ = selector => document.querySelector(selector)

export function shell(bridge, translate = text => text) {
  bridge.onQuestion(mountQuestion(translate))
  const selected = mountLibrary($('#library'), translate)
  let tab = 'library', running = false
  function note(error) {
    $('#np-note span').textContent = translate(error.message || String(error))
    $('#np-note').hidden = false
  }
  $('#np-note button').onclick = () => { $('#np-note').hidden = true }
  window.addEventListener('unhandledrejection', event => note(event.reason))

  function show(next) {
    tab = next
    for (const section of document.querySelectorAll('body > main > section')) section.hidden = section.id !== next
    for (const t of document.querySelectorAll('.np-head [data-tab]')) {
      if (t.dataset.tab === next) t.setAttribute('aria-current', 'page')
      else t.removeAttribute('aria-current')
    }
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
  }

  function ready(commands) {
    for (const button of document.querySelectorAll('[data-operation], .np-head [data-tab]')) {
      button.onclick = async () => {
        if (running) return
        running = true
        button.setAttribute('aria-busy', 'true')
        try {
          $('#np-note').hidden = true
          await commands[button.dataset.operation || button.dataset.tab]()
        } catch (error) {
          note(error)
        } finally {
          running = false
          button.removeAttribute('aria-busy')
        }
      }
    }
    document.body.dataset.ready = 'true'
  }
  return { selected, show, note, ready, get tab() { return tab } }
}
