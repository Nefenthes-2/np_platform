import { t } from '../locale.js'
import { box, button, el, head, icon, input, note, span } from './widgets.js'

const line = (...items) => box('rn-line rn-wrap', ...items)
const footer = (...items) => box('rn-line rn-wrap rn-pack-actions', ...items)
const stack = (...items) => box('rn-pack-stack', ...items)
const pathLabel = path => path.join(' › ')
const author = layer => layer.priority ?? 0
const effective = layer => layer.effective ?? author(layer)
const titleOf = layer => layer.name || layer.id
const gm = s => s.view.role === 'gm'
const owner = s => s.connection === 'local' ? gm(s) : s.connection === 'host' && !!s.me && s.me === s.hostId
const revision = value => t('Ревизия {revision}', { revision: value })

// A physical seat, the game role and the installation owner are independent.
// Keep only the identity, never an old view or its private projections.
function identity(s) {
  if (!s?.view?.sessionId || !s.extras?.packs || !['gm', 'player'].includes(s.view.role) ||
      !['local', 'host', 'client'].includes(s.connection)) return
  return JSON.stringify([s.view.sessionId, s.view.role, s.me, s.gmId, s.hostId, s.connection,
    s.connectionId, s.endpoint?.host, s.endpoint?.port, s.extras.packs.key, s.extras.packs.enabled])
}

function layersOf(layers) {
  // The host sends application order, not connection order. Disabled and
  // skipped packs keep their seats in the latter and in the submitted order.
  return layers.filter(p => p.kind === 'pack').sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}

function control(key, text, glyph, click, cls = '', title = text) {
  const b = button(text, glyph, () => {
    if (b.isConnected && !b.matches(':disabled')) click()
  }, cls, title)
  b.dataset.packs = key
  if (title !== text) b.setAttribute('aria-label', title)
  return b
}

function priority(text) {
  const n = Number(text)
  return /^[+-]?\d+$/.test(text.trim()) && n >= -2147483648 && n <= 2147483647 ? n : undefined
}

function stateLabel(p) {
  return p.enabled === false ? t('Отключён') : p.skipped ? t('Пропущен целиком') : t('Включён')
}

function description(p) {
  const policy = p.conflict_policy ?? 'fluid'
  const tag = span('rn-pack-policy', policy)
  tag.dataset.npHint = policy === 'atomic' ? t('При проигрыше пропускается весь пакет.') : t('Независимые изменения сохраняются.')
  const name = titleOf(p)
  return box('rn-pack-name', el('strong', '', name), line(
    name !== p.id && span('', p.id), span('', t('Версия {version}', { version: p.version })), tag,
    span(p.skipped ? 'rn-pack-gold' : p.enabled === false ? '' : 'rn-good', stateLabel(p))))
}

function packRow(p, index, ...tools) {
  const row = box('rn-pack-row', span('rn-pack-rank', index + 1), description(p), ...tools)
  row.dataset.packId = p.id
  if (p.skipped) {
    const { path, winner, reason } = p.skipped
    const defaultReason = 'Пакет пропущен целиком. Другое значение у «' + winner + '».'
    row.append(box('rn-pack-skip', pathLabel(path), ' · ',
      !reason || reason === defaultReason ? t('Выбран пакет «{winner}».', { winner }) : reason))
  }
  return row
}

function limited(items, make) {
  const list = box('rn-pack-list')
  let shown = 0
  function append() {
    const next = Math.min(shown + 20, items.length)
    const first = shown
    for (; shown < next; ++shown) list.append(make(items[shown]))
    if (shown < items.length) {
      const more = control('more', t('Показать ещё · осталось {count}', { count: items.length - shown }), 'plus', () => {
        more.remove()
        append()
      })
      list.append(more)
    }
    if (first) {
      const added = list.children[first]
      added.tabIndex = -1
      added.focus({ preventScroll: true })
      added.scrollIntoView({ block: 'nearest' })
    }
  }
  append()
  return list
}

function conflicts(ties) {
  if (!ties.length) return null
  return stack(head(t('Ничьи в текущей сборке · {count}', { count: ties.length })),
    limited(ties, ({ path, winner }) => box('rn-pack-tie',
      span('', pathLabel(path)), span('rn-pack-gold', t('Выбран пакет «{winner}».', { winner })))))
}

function comparison(before, after) {
  // On the owner route the host already stripped out all non-pack layers,
  // including their kind and private references.
  const visible = rows => layersOf(rows.map(row => ({ kind: 'pack', ...row })))
  // Safe for an owner playing as a guest. A skip may include a private
  // property path and reason. Only the fact of the skip can appear here.
  const previous = new Map(visible(before).map((p, index) => [p.id, { p, index }]))
  const list = box('rn-pack-list')
  const value = (p, index) => t('№{index} · приоритет {value}', { index: index + 1, value: effective(p) }) +
    ' · ' + stateLabel(p)
  visible(after).forEach((p, index) => {
    const old = previous.get(p.id)
    const a = old ? value(old.p, old.index) : '—'
    const b = value(p, index)
    const name = titleOf(p)
    const row = box('rn-pack-pair', el('strong', '', name, name !== p.id && ' · ' + p.id),
      span('rn-muted', t('Сейчас'), ' · ', a), span(a === b ? '' : 'rn-good', t('После'), ' · ', b))
    list.append(row)
  })
  return list
}

function changedValue(label, value) {
  // Absence differs from an explicit null, zero, false or empty string.
  return box('rn-pack-value', span('rn-muted', label),
    value === undefined ? span('rn-muted', t('Отсутствует')) : el('pre', '', JSON.stringify(value)))
}

function consequences({ revision: rev, warnings, packId }, count) {
  return stack(line(span('', revision(rev)), span('', t('Изменений · {count}', { count })),
    span(warnings ? 'rn-pack-gold' : 'rn-good', t('Конфликтов после применения · {count}', { count: warnings }))),
  box('rn-pack-caution', icon('info'), span('',
    t(packId ? 'Пакет может изменить правила и доступ к данным для всех. Назначения персонажей сохранятся.'
      : 'После применения начнётся новый сеанс. Ведущему нужно будет заново подтвердить назначения персонажей. Проект автора сохранится без изменений.'))))
}

export function packDialogs({ api, status, show, close, report, setLive }) {
  // A response belongs to exactly one mounted screen. Even reopening the same
  // panel in the same session must not let an earlier exchange write into it.
  function screen(kind, title, allowed = gm) {
    const s = status(), key = identity(s)
    if (!key || !allowed(s)) return
    if (kind !== 'notice' && typeof api?.exchange !== 'function') return
    const sessionId = s.view.sessionId
    const content = el('fieldset', 'rn-pack-content')
    const feedback = box('rn-pack-feedback')
    feedback.setAttribute('role', 'status')
    const root = stack(content, feedback)
    root.dataset.packPage = kind
    const watchers = []
    let busy = false, retired = false

    function current() {
      if (retired) return false
      const now = status()
      if (root.isConnected && identity(now) === key && allowed(now)) return true
      retired = true
      watchers.length = 0
      content.replaceChildren()
      feedback.replaceChildren()
      root.replaceChildren()
      if (root.isConnected) close()
      return false
    }

    function notify(text, error = false) {
      feedback.textContent = text
      feedback.classList.toggle('rn-negative', error)
      if (error) feedback.scrollIntoView({ block: 'nearest' })
    }

    function live() {
      if (current()) for (const fn of watchers) fn(status())
    }

    async function run(op, data, done, failed) {
      if (busy || !current()) return
      const focused = document.activeElement
      busy = content.disabled = true
      root.setAttribute('aria-busy', 'true')
      notify(t('Ожидаем ответа…'))
      try {
        const answer = await api.exchange(op, data, sessionId)
        if (!current()) return
        if (!answer || answer.ok === false) throw Error(answer?.message || t('Операция отклонена.'))
        notify('')
        done(answer)
      } catch (error) {
        if (!current()) return
        failed?.()
        // The owner can be a player. Never show a server diagnostic there.
        notify(kind === 'approval' ? t('Не удалось обработать предложение. Проверьте, действует ли запрос.')
          : t(error?.message || 'Операция отклонена.'), true)
      } finally {
        busy = content.disabled = false
        root.removeAttribute('aria-busy')
        if (current() && content.contains(focused) && document.activeElement === document.body)
          focused.focus({ preventScroll: true })
      }
    }

    root.addEventListener('click', event => {
      if (!current()) event.stopPropagation()
    }, true)
    show('packs', title, root)
    setLive(live)
    return { content, current, notify, run, watch(fn) { watchers.push(fn); fn(status()) } }
  }

  function reportControls(page, back) {
    const area = stack()
    let last
    function render(info, fallback = false) {
      area.replaceChildren()
      if (!info.hasReport && !info.error) return
      const actions = line()
      const read = () => page.run('report.read', {}, display)
      function display(reply) {
        if (typeof reply.text !== 'string') throw Error(t('Не удалось прочитать отчёт.'))
        const viewer = screen('report', t('Отчёт о конфликтах'))
        if (!viewer) return
        viewer.content.append(line(control('back', t('Назад'), 'back', back),
          control('close', t('Закрыть'), '', close, 'rn-push')), el('pre', 'rn-pack-report', reply.text))
      }
      if (info.written) {
        actions.append(control('open-report', t('Открыть отчёт'), 'book', () => {
          page.run('report.open', {}, answer => {
            if (answer.opened) page.notify(t('Отчёт открыт.'))
            else display(answer)
          }, () => render(info, true))
        }))
      } else {
        area.append(box('rn-negative', t('Не удалось записать отчёт.'), info.error && ' ' + t(info.error)))
        actions.append(control('retry', t('Повторить'), 'load', () => {
          page.run('report.retry', {}, result => render({ hasReport: true, written: result.written, error: result.error }))
        }))
      }
      if (!info.written || fallback) actions.append(control('read', t('Показать текст'), 'eye', read))
      area.append(actions)
    }
    page.watch(s => {
      const { hasReport, written, error } = s.extras.packs
      const signature = JSON.stringify([hasReport, written, error])
      if (last !== signature) {
        last = signature
        render({ hasReport, written, error })
      }
    })
    return area
  }

  function notice() {
    const page = screen('notice', t('Конфликт пакетов'), s => s.extras.packs.warning === true)
    if (!page) return false
    const s = status(), { enabled } = s.extras.packs
    const buttons = line()
    const total = span('rn-pack-gold')
    page.watch(now => {
      const { count } = now.extras.packs
      total.hidden = !Number.isInteger(count)
      total.textContent = total.hidden ? '' : gm(now) ? t('Конфликтов · {count}', { count })
        : t('Публичных конфликтов · {count}', { count })
    })
    page.content.append(box('rn-pack-alert', icon('list', 30), stack(
      el('strong', '', t('Пакеты с равным приоритетом задали разные значения.')),
      note(t('В каждом таком случае выбрано значение пакета, подключённого позже.')), total)))
    if (gm(s) && typeof api?.exchange === 'function') {
      if (enabled) buttons.append(control('resolve', t('Разрешить конфликт'), 'edit', () => load(true)))
      buttons.append(reportControls(page, notice))
    }
    buttons.append(control('continue', t('Продолжить'), 'next', close, 'rn-primary rn-push'))
    page.content.append(buttons)
    return true
  }

  function load(editing) {
    const page = screen(editing ? 'edit' : 'list', editing ? t('Разрешить конфликт') : t('Пакеты'))
    if (!page) return false
    const { enabled, overlaps, count } = status().extras.packs
    if (!editing) {
      const summary = line(Number.isInteger(overlaps) && span('', t('Пересечений · {count}', { count: overlaps })),
        Number.isInteger(count) && span(count ? 'rn-pack-gold' : 'rn-good', t('Конфликтов · {count}', { count })))
      const reports = reportControls(page, open)
      reports.classList.add('rn-push')
      summary.append(reports)
      page.content.append(summary)
    }
    if (!enabled) {
      page.content.append(note(t('В этой партии изменение приоритетов недоступно.')))
      return true
    }
    page.run('packs.list', {}, data => {
      if (data.revision !== status().view.revision) throw Error(expired())
      const packs = layersOf(data.layers)
      if (!packs.length) return page.content.append(note(t('Нет подключённых пакетов.')))
      const draft = packs.map(p => ({ p, text: String(effective(p)), reset: false }))
      if (editing) return edit(data, draft)
      const list = box('rn-pack-list')
      packs.forEach((p, i) => list.append(packRow(p, i, box('rn-pack-priority',
        el('strong', '', t('Приоритет · {value}', { value: effective(p) })),
        span('rn-muted', t('У автора · {value}', { value: author(p) }))))))
      page.content.append(line(head(t('Порядок подключения')),
        control('resolve', data.ties.length ? t('Разрешить конфликт') : t('Изменить приоритеты'), 'edit', () => {
          if (page.current()) edit(data, draft)
        }, 'rn-primary rn-push')), list)
      const ties = conflicts(data.ties)
      if (ties) page.content.append(ties)
    }, () => page.content.append(control('reload', t('Повторить'), 'load', () => load(editing))))
    return true
  }

  function open() {
    return load(false)
  }

  function edit(data, draft, message) {
    const page = screen('edit', data.ties.length ? t('Разрешить конфликт') : t('Изменить приоритеты'),
      s => gm(s) && s.extras.packs.enabled)
    if (!page) return
    const list = box('rn-pack-list')
    const initial = layersOf(data.layers)
    const preview = control('preview', t('Предпросмотр'), 'eye', request, 'rn-primary rn-push')
    const invalid = box('rn-negative', t('Введите целое число от −2147483648 до 2147483647.'))
    invalid.setAttribute('role', 'alert')
    const ties = conflicts(data.ties)
    page.content.append(note(t('Побеждает пакет с большим приоритетом. При равенстве побеждает тот, который стоит ниже в списке.')),
      note(t('Изменения действуют только в этой партии. Кнопка справа от числа возвращает приоритет автора.')),
      list)
    if (ties) page.content.append(ties)
    page.content.append(invalid, footer(control('cancel', t('Отмена'), 'back', open), preview))
    if (message) page.notify(message, true)
    draw()

    function validate() {
      invalid.hidden = draft.every(item => priority(item.text) !== undefined)
      preview.disabled = !invalid.hidden || draft.every(({ p, text, reset }, i) =>
        p.id === initial[i].id && priority(text) === effective(p) && !reset)
    }

    function draw() {
      list.replaceChildren()
      draft.forEach((item, index) => {
        const { p } = item, name = titleOf(p)
        const field = input(item.text)
        field.dataset.packs = 'priority'
        field.setAttribute('aria-label', t('Приоритет пакета «{name}»', { name }))
        field.spellcheck = false
        const reset = control('reset', '', 'load', () => {
          field.value = String(author(p))
          item.reset = effective(p) !== author(p) || p.override != null
          changed()
          validate()
          field.focus()
        }, '', t('Вернуть приоритет автора для «{name}» · {value}', { name, value: author(p) }))
        function changed() {
          item.text = field.value
          const value = priority(item.text)
          field.setAttribute('aria-invalid', String(value === undefined))
          reset.disabled = value === author(p) && (p.override == null || item.reset)
        }
        field.addEventListener('input', () => {
          item.reset = false
          changed()
          validate()
        })
        function move(step) {
          const to = index + step
          if (to < 0 || to >= draft.length) return
          draft.splice(index, 1)
          draft.splice(to, 0, item)
          draw()
          const dest = list.children[to]
          const next = dest.querySelector(step < 0 ? '[data-packs=up]' : '[data-packs=down]')
          ;(next.disabled ? dest.querySelector('input') : next).focus()
        }
        const up = control('up', '↑', '', () => move(-1), '', t('Поднять «{name}»', { name }))
        const down = control('down', '↓', '', () => move(1), '', t('Опустить «{name}»', { name }))
        up.disabled = index === 0
        down.disabled = index === draft.length - 1
        const tools = box('rn-pack-tools', field, reset, up, down,
          span('rn-muted', t('У автора · {value}', { value: author(p) })))
        list.append(packRow(p, index, tools))
        changed()
      })
      validate()
    }

    function request() {
      if (!page.current()) return
      validate()
      if (preview.disabled) return
      const rev = status().view.revision
      const order = draft.map(item => item.p.id)
      const settings = Object.fromEntries(draft.map(({ p, text, reset }) => {
        const n = priority(text)
        return [p.id, { priority: reset || (n === author(p) && p.override == null) ? null : n }]
      }))
      page.run('packs.preview', { order, settings }, plan => {
        if (!plan.id || plan.revision !== rev || status().view.revision !== rev) return page.notify(expired(), true)
        compare(data, draft, plan)
      })
    }
  }

  function expired() {
    return t('Партия изменилась. Проверьте результат ещё раз.')
  }

  function compare(data, draft, plan) {
    const page = screen('preview', t('Предпросмотр'), s => gm(s) && s.extras.packs.enabled)
    if (!page) return
    const local = owner(status())
    const back = () => edit(data, draft)
    const confirm = control('confirm', local ? t('Применить') : t('Отправить владельцу'),
      local ? 'check' : 'send', () => {
        if (!page.current() || stale()) return
        page.run('packs.confirm', { id: plan.id }, reply => {
          if (stale()) return
          if (typeof reply.pending !== 'boolean') throw Error(t('Операция отклонена.'))
          close()
          report(reply.pending ? t('Предложение отправлено. Решение принимает владелец комнаты.')
            : t('Приоритеты применены. Подтвердите назначения персонажей.'))
        }, () => { confirm.disabled = true })
      }, 'rn-primary rn-push')
    page.content.append(consequences(plan, plan.changes.length), comparison(data.layers, plan.layers))
    if (plan.changes.length) {
      page.content.append(head(t('Изменения в сборке')), limited(plan.changes, change =>
        box('rn-pack-diff', el('strong', '', pathLabel(change.path)),
          changedValue(t('Сейчас'), change.before), changedValue(t('После'), change.after))))
    } else page.content.append(note(t('Итоговые значения не изменятся.')))
    if (!local) page.content.append(note(t('До согласия владельца комната продолжит работу с прежними настройками.')))
    page.content.append(footer(control('back', t('Назад'), 'back', back),
      control('cancel', t('Отмена'), '', open, 'rn-flat'), confirm))

    function stale() {
      if (status().view.revision === plan.revision) return false
      edit(data, draft, expired())
      return true
    }
    page.watch(stale)
  }

  function approval() {
    const request = status()?.extras?.packs?.approval
    if (!request?.id) return false
    const { id, revision: rev, fromName, count } = request
    const page = screen('approval', t(request.packId ? 'Подключить пакет' : 'Изменение приоритетов'), s => {
      const next = s.extras.packs.approval
      return owner(s) && s.view.revision === rev && next?.id === id && next.revision === rev &&
        next.fromName === fromName && next.count === count
    })
    if (!page) return false
    page.content.append(el('strong', '', request.packId
      ? t('Ведущий «{name}» предлагает подключить пакет «{pack}».', { name: fromName, pack: request.packId })
      : t('Ведущий «{name}» предлагает изменить порядок или приоритеты пакетов.', { name: fromName })))
    page.run('packs.proposal', { id }, proposal => {
      if (proposal.fromName !== fromName || proposal.revision !== rev || proposal.count !== count)
        throw Error(expired())
      page.content.append(consequences(proposal, count), comparison(proposal.before, proposal.after),
        footer(control('decline', t('Отклонить'), 'close', () => answer(false)),
          control('approve', t('Принять'), 'check', () => answer(true), 'rn-primary rn-push')))
    }, () => page.content.append(control('reload', t('Повторить'), 'load', approval)))
    function answer(approve) {
      page.run('packs.answer', { id, approve }, result => {
        if (result.ok !== true) throw Error(expired())
        close()
        report(approve ? t('Предложение принято.') : t('Предложение отклонено.'))
      })
    }
    return true
  }

  return { open, notice, approval }
}
