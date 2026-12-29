import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { documentActions } from '../desktop/documents.js'
import { mountQuestion } from '../desktop/question.js'
import { languagePack, readLanguage, setLanguage, t } from '../packages/runner/locale.js'

const language = readLanguage(), pack = languagePack()
afterEach(() => setLanguage(language, pack))

// The production question owns the text and decisions. No window or table.
function question(translate, options) {
  function element() {
    return Object.assign(new EventTarget(), {
      children: [], append(...items) { this.children.push(...items) },
      setAttribute() {}, showModal() {},
      close(value) { this.returnValue = value; this.dispatchEvent(new Event('close')) },
    })
  }
  const body = element()
  const previous = globalThis.document
  globalThis.document = { body, createElement: element }
  try {
    const ask = mountQuestion(translate, options)
    const [panel] = body.children
    const [section, title, detail, actions] = panel.children
    const [cancel, agree] = actions.children
    return { ask, section, title, detail, cancel, agree }
  } finally {
    if (previous === undefined) delete globalThis.document
    else globalThis.document = previous
  }
}

test('Web · имя кампании после подстановки не становится ключом перевода', async () => {
  const template = 'Восстановить партию «{name}»?'
  setLanguage('es', { format: 'np-language-1', language: 'es', name: 'Español', base: 'en',
    strings: { [template]: '{name}?', 'Восстановить': 'Recuperar', 'Отмена': 'Cancelar' } })
  const ui = question(t, { pretranslated: true })
  assert.equal(t('Сменить партию?'), 'Switch games?')
  for (const name of ['Сменить партию', 'Сохранить {name} $& <b>']) {
    const answer = ui.ask({ message: t(template, { name }), action: t('Восстановить') })
    assert.equal(ui.title.textContent, name + '?')
    assert.equal(ui.agree.textContent, 'Recuperar')
    assert.equal(ui.cancel.textContent, 'Cancelar')
    assert.equal(ui.section.textContent, 'Game table')
    ui.cancel.onclick()
    assert.equal(await answer, false)
  }
})

test('Web · краткий вызов переводит стандартные подписи и сохраняет готовые строки', async () => {
  setLanguage('en', null)
  const ui = question(t, { pretranslated: true })
  const pending = ui.ask({ message: t('Сменить партию?'), detail: 'Сохранить\nОткрыть' })
  assert.equal(await ui.ask({ message: 'Второй вопрос' }), false)
  assert.equal(ui.title.textContent, 'Switch games?')
  assert.equal(ui.detail.textContent, 'Сохранить\nОткрыть')
  assert.equal(ui.agree.textContent, 'Continue')
  assert.equal(ui.cancel.textContent, 'Cancel')
  ui.agree.onclick()
  assert.equal(await pending, true)
})

test('Windows · закрытие комнаты и потеря действий переводятся по отдельности и вместе', async () => {
  const room = 'Комната закроется. Игроки отключатся.'
  const dirty = 'Несохранённые действия будут потеряны. Чтобы сохранить партию, нажмите «Отмена» и вернитесь к столу.'
  for (const lang of ['ru', 'en', 'es']) {
    setLanguage(lang, lang === 'es' ? { format: 'np-language-1', language: 'es', name: 'Español',
      base: 'en', strings: { [room]: 'Se cerrará la sala.' } } : null)
    const ui = question(t)
    const dialogs = { confirm: (message, detail, action) => ui.ask({ message, detail, action }) }
    for (const [connection, changed, lines] of [
      ['host', true, [room, dirty]], ['host', false, [room]], ['local', true, [dirty]],
    ]) {
      const game = { dirty: changed, table: { status: () => ({ connection }) } }
      const result = documentActions(dialogs, game).preview({})
      assert.equal(ui.title.textContent, t('Сменить партию?'))
      assert.equal(ui.detail.textContent, lines.map(line => t(line)).join('\n'))
      if (lang !== 'ru') assert.doesNotMatch(ui.detail.textContent, /[а-яё]/i)
      ui.cancel.onclick()
      assert.equal(await result, null)
    }
  }
})
