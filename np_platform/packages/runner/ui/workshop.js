import { startRename } from './workshop-rename.js'
import { numberNotice } from './workshop-number.js'
import { plannedNames } from './workshop-names.js'
import { t } from '../locale.js'
import { box, el, head, icon, note, span } from './widgets.js'
import { checkedPayload, groupLabels, workshopSeat, workshopVersion } from './workshop-model.js'
import { action, caption, formulaComparison, line, marked } from './workshop-forms.js'
import { workshopCatalog } from './workshop-catalog.js'

function objectSummary(data, edit) {
  const { position, hidden, participant, fields, custom } = edit
  const source = data.sources.find(item => item.id === edit.source)
  const location = position ? t('На карте') + ' · ' + position.x + ', ' + position.y : t('Вне карты')
  const summary = box('rn-ws-stack', line(icon(position ? 'map' : 'chest', 16),
    span('', location), span('rn-muted', t('Скрыт от игроков'), ' · ', hidden ? t('Да') : t('Нет')),
    span('rn-muted', t('В составе'), ' · ', participant ? t('Да') : t('Нет'))))
  const rows = el('dl', 'rn-ws-values')
  const previous = edit.kind === 'convert' && custom
    ? data.entities.find(item => item.id === edit.id)?.custom : undefined
  const old = new Map(previous?.map(field => [field.name, field]))
  function display(field, value) {
    if (value === null) return t('Нет значения')
    if (typeof value === 'boolean') return value ? t('Да') : t('Нет')
    if (Array.isArray(value)) return value.length ? value.map(v => display(field, v)).join(', ') : t('Пустой список')
    if (typeof value === 'object') return t('Составное значение')
    const option = field.options?.find(item => item.id === value)
    if (option) return caption(option)
    return typeof value === 'string' ? t('«{value}»', { value }) : String(value)
  }
  for (const field of source?.fields ?? custom ?? []) {
    if (source && !Object.hasOwn(fields ?? {}, field.name)) continue
    const value = source ? fields[field.name] : field.value
    const before = old.get(field.name)
    old.delete(field.name)
    const changed = before && (before.type !== field.type || before.value !== value)
    rows.append(el('dt', '', field.label || field.name),
      el('dd', '', changed && span('rn-muted', display(before, before.value), ' → '), display(field, value)))
  }
  if (old.size) summary.append(marked(box('rn-ws-warning', icon('info'),
    span('', t('Поля к удалению · {names}', { names: [...old.keys()].join(', ') }))), 'removed-fields'))
  if (rows.childElementCount) {
    const section = el('details', '', el('summary', '', t('Поля объекта · {n}', { n: rows.childElementCount / 2 })), rows)
    section.open = !!previous?.length
    summary.append(section)
  }
  return summary
}

function review(data, edit, answer) {
  const boxTitle = box('rn-ws-review-title', icon('eye', 25), head(answer.title))
  const lines = el('ul', 'rn-ws-summary')
  const details = [...answer.lines]
  const node = box('rn-ws-review', boxTitle, lines)
  if (edit.kind === 'group') {
    const names = groupLabels(data, answer)
    if (!names) throw Error(t('Не удалось получить предпросмотр. Повторите проверку.'))
    const group = el('ul', 'rn-ws-group-list')
    // The host may list each allocated ID and label in the summary. Format
    // the whole matching block once, keeping all other messages intact.
    const start = details.findIndex((_, at) => names.every((name, i) => details[at + i]?.endsWith(' · ' + name)))
    const rows = start < 0 ? [] : details.splice(start, names.length)
    names.forEach((name, i) => {
      const prefix = rows[i]?.slice(0, -name.length)
      group.append(el('li', '', prefix && span('rn-ws-group-key', prefix), span('rn-ws-group-label', name)))
    })
    node.append(head(t('Связанные образцы · {n}', { n: names.length })), group,
      note(edit.id
        ? t('У «{id}» сохранятся участие в составе, скрытие и прежние права. Группа появится вне карты. Новых прав игроки не получат.', { id: edit.id })
        : t('Эти образцы добавятся вместе. Фигуры не появятся на карте, игроки не получат управление.')))
  } else if (edit.kind === 'create' || edit.kind === 'convert') {
    if (edit.count > 1) node.append(head(t('Экземпляров · {n}', { n: edit.count })))
    node.append(objectSummary(data, edit))
  } else if (edit.kind === 'formula') {
    const formula = data.formulas.find(item => item.id === edit.id)
    node.append(formulaComparison(formula, edit.expression))
  } else if (edit.kind === 'forget') {
    const source = data.sources.find(item => item.id === edit.source)
    node.append(note(t('Из ваших шаблонов исчезнет «{name}». Объекты на столе останутся.', { name: source.label })))
  }
  for (const text of details) lines.append(el('li', '', text))
  node.append(box('rn-ws-warning', icon('info'),
    span('', t('Партия продолжится с текущего состояния. До применения мир не изменится.'))))
  return node
}

function checkList(data) {
  if (typeof data?.stamp !== 'string' || typeof data.nextId !== 'string' ||
      ![data.entities, data.sources, data.formulas, data.grids].every(Array.isArray))
    throw Error(t('Не удалось прочитать список. Обновите его.'))
}

// An apply crosses a session boundary. The status notification and the RPC
// reply can arrive in either order. Never let a late reply select an object
// in another room, in a second replacement, or under a new dialog.
export function workshopWindow({ screen, api, status, report, select, openSheet }) {
  let active, pending, renaming, disposed = false

  function discard() {
    const job = pending
    pending = null
    job?.placement?.stop()
  }

  function advance(next) {
    const job = pending
    if (!job) return
    const session = next?.view?.sessionId
    if (job.seat !== workshopSeat(next) || (job.next && job.next !== session)) {
      discard()
      return
    }
    if (session !== job.from) job.next = session
    // A transport receipt can identify the replacement explicitly. The
    // ordinary {ok, id?} response still works without a receipt.
    if (job.next && job.expected && job.next !== job.expected) {
      discard()
      return
    }
    if (job.next && job.done && !job.scheduled) {
      job.scheduled = true
      // Runner finishes its own selection and repaint in update().
      queueMicrotask(() => {
        if (pending !== job) return
        pending = null
        const now = status()
        if (disposed || active || workshopSeat(now) !== job.seat || now.view.sessionId !== job.next) {
          job.placement?.stop()
          return
        }
        // Only a matching receipt and the matching live edition may carry
        // a series across the boundary. Do not select or refocus on cancel.
        if (job.placement) {
          if (!job.placement.current()) return
          if (job.expected === job.next && job.id && now.view.entities[job.id] &&
              job.placement.resume(job.edit, job.id)) return
          job.placement.stop()
        }
        if (job.id && now.view.entities[job.id]) select?.(job.id)
        report?.(t('Правка применена.'))
      })
    }
  }

  function update(next = status()) {
    if (fetching && (workshopSeat(next) !== fetching.seat || workshopVersion(next) !== fetching.key)) fetching = null
    advance(next)
    renaming?.observe(next)
    active?.observe(next)
  }

  function destroy() {
    disposed = true
    fetching = null
    renaming?.close()
    discard()
    active?.close()
  }

  let fetching, adding = false
  function list() {
    const current = status()
    const seat = workshopSeat(current)
    if (!seat || disposed) throw Error(t('Мастерская доступна только ведущему.'))
    const sessionId = current.view.sessionId
    const key = workshopVersion(current)
    if (fetching?.key === key && fetching.seat === seat) return fetching.promise
    const query = { key, seat }
    fetching = query
    query.promise = Promise.resolve().then(() => api.exchange('workshop.list', {}, sessionId)).then(data => {
      if (fetching !== query || workshopSeat(status()) !== seat || data?.stamp !== status().extras.workshop.stamp)
        throw Error(t('Партия изменилась. Проверьте выбор заново.'))
      checkList(data)
      return data
    }).catch(error => {
      if (fetching === query) fetching = null
      throw error
    })
    return query.promise
  }

  // All triggers use the same permission gate. Only the object list in
  // this very workshop may open an editor above an existing modal.
  async function rename(id, anchor, owner) {
    if (disposed || renaming || adding || pending) return false
    if (owner ? active !== owner || !owner.allowName() : active || document.querySelector('dialog[open]')) return false
    const editor = startRename({ screen, api, status, report, list, id, anchor,
      async apply(job, token) {
        if (renaming !== editor || disposed || pending || owner && active !== owner) return false
        pending = job
        owner?.saving(true)
        try {
          const result = await api.exchange('workshop.apply', checkedPayload({ token }), job.from)
          if (pending !== job) return false
          if (result?.ok !== true) throw Error(t('Применение не подтверждено. Проверьте партию.'))
          job.done = true
          job.expected = result.sessionId
          owner?.close(true)
          advance(status())
          return true
        } catch (reason) {
          if (pending === job) pending = null
          if (active && active === owner) owner.saving(false)
          throw reason
        }
      },
    })
    if (!editor) return false
    renaming = editor
    try { return await editor.done }
    finally { if (renaming === editor) renaming = null }
  }

  // Selection is the confirmation for a single new piece. A prepared token
  // is still required. Anything requiring input opens the ordinary editor.
  async function create(source, cell, placement) {
    // The local palette may provide a request instead of a bare coordinate.
    // Only the ordinary, explicit edit below is ever sent to the host.
    if (cell && Object.hasOwn(cell, 'position') && typeof cell.current === 'function') {
      placement = cell
      cell = placement.position
    }
    if (adding || pending || active || disposed || renaming) return false
    const initial = status()
    const seat = workshopSeat(initial)
    if (!seat) return false
    const from = initial.view.sessionId, key = workshopVersion(initial)
    const valid = () => !disposed && !active && workshopSeat(status()) === seat &&
      status().view.sessionId === from && workshopVersion(status()) === key && (!placement || placement.current())
    adding = true
    let job
    try {
      const data = await list()
      if (!valid()) return false
      const current = source && data.sources.find(row => row.id === source.id)
      if (source && !current) throw Error(t('Партия изменилась. Проверьте выбор заново.'))
      const position = cell && { x: cell.x, y: cell.y }
      const participant = !!current?.playable
      const count = placement?.count ?? 1
      const edit = { kind: 'create', source: current?.id ?? null, participant, ...(position && { position }) }
      if (count > 1) edit.count = count
      const previous = placement?.previous
      Object.assign(edit, plannedNames(data.entities, current, placement, count))
      if (previous?.kind === 'create' && previous.source === edit.source && position) {
        for (const key of ['fields', 'custom', 'participant', 'hidden']) {
          if (Object.hasOwn(previous, key)) edit[key] = previous[key]
        }
        if (current?.hidden) edit.hidden = true
      }
      async function completeFields(problem) {
        if (!valid()) return false
        placement?.editing()
        await open({ source: edit.source, ...position, participant, problem, count, labels: edit.labels, placement })
        if (!active && !pending) placement?.stop()
        return false
      }
      const missing = current?.fields.find(field => field.required && field.value === undefined &&
        !Object.hasOwn(edit.fields ?? {}, field.name) &&
        !(position && (field.name === data.map?.x || field.name === data.map?.y)))
      if (missing) return await completeFields(t('Заполните поле «{name}».', { name: missing.label || missing.name }))
      let plan
      try {
        plan = await api.exchange('workshop.preview', checkedPayload({ stamp: data.stamp, edit }), from)
      } catch (reason) {
        return await completeFields(numberNotice(reason.message))
      }
      if (!valid() || !plan?.token) return false
      job = pending = { seat, from, id: plan.id, edit, placement }
      const result = await api.exchange('workshop.apply', { token: plan.token }, from)
      if (pending !== job) return false
      if (!result?.ok) throw Error(t('Применение не подтверждено. Проверьте партию.'))
      Object.assign(job, { done: true, expected: result.sessionId, id: result.id ?? job.id })
      advance(status())
      return true
    } catch (reason) {
      if (valid()) report?.(reason.message, true)
      if (job && pending === job) discard()
      return false
    } finally { adding = false }
  }

  async function open(options = {}) {
    const start = status(), seat = workshopSeat(start)
    if (disposed || !seat || active || renaming || !screen.isConnected) return false
    discard()
    const sessionId = start.view.sessionId
    let board = start.view.map?.board?.id
    const opener = document.activeElement
    const closeButton = action('close', '', 'close', () => close(), 'rn-flat', t('Закрыть') + ' · Esc')
    const refresh = action('refresh', '', 'load', () => load(), 'rn-flat', t('Обновить список'))
    const name = span('rn-muted')
    const header = box('rn-ws-header', icon('hammer', 23), el('h2', '', t('Мастерская')), name, refresh, closeButton)
    const previewButton = action('preview', t('Предпросмотр'), 'eye', () => preview(), 'rn-primary',
      t('Предпросмотр') + ' · Ctrl+Enter')
    previewButton.setAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter')
    const applyButton = action('apply', t('Применить'), 'check', apply, 'rn-primary')
    const cancelButton = action('cancel', t('Отмена'), '', () => close(), 'rn-flat')
    const back = action('back', t('К правке'), 'back', editAgain)
    const retry = action('retry', t('Обновить список'), 'load', () => load())
    const step = span('rn-ws-step')
    const footer = box('rn-ws-footer', step, cancelButton, back, retry, previewButton, applyButton)
    const feedback = marked(box('rn-ws-message'), 'error')
    feedback.setAttribute('role', 'alert')
    const loading = box('rn-ws-empty')
    loading.setAttribute('role', 'status')
    const stage = box('rn-ws-stage', loading)
    const dialog = marked(el('dialog', 'rn-workshop', header, stage, feedback, footer), 'window')
    dialog.setAttribute('aria-label', t('Мастерская'))
    closeButton.autofocus = true
    let busy, version, data, catalog, token, reviewId, reviewEdit, stale = false, focus, ready = false
    let dirty = false
    const scope = { close, observe,
      allowName() {
        if (!observe(status()) || busy || token || stale) return false
        if (dirty) error(t('Сначала примените правку или закройте Мастерскую.'))
        return !dirty
      },
      saving(on) { busy = on ? 'apply' : null; footerState() },
    }
    active = scope

    function close(keepJob = false) {
      if (active !== scope) return
      active = null
      if (!keepJob) {
        renaming?.close()
        discard()
        options.placement?.stop()
      }
      if (dialog.open) dialog.close()
      dialog.replaceChildren()
      dialog.remove()
      catalog = data = token = reviewId = reviewEdit = focus = null
      if (opener?.isConnected && document.activeElement === document.body) opener.focus({ preventScroll: true })
    }

    function observe(next) {
      if (active !== scope) return false
      if (!dialog.open || seat !== workshopSeat(next) || next.view.sessionId !== sessionId) {
        close(!!pending && busy === 'apply' && seat === workshopSeat(next))
        return false
      }
      if (data && !stale && busy !== 'apply' && version !== workshopVersion(next)) {
        stale = true
        editAgain()
        error(t('Партия изменилась. Обновите список и проверьте правку заново.'))
      }
      return true
    }

    function error(message, notice = false) {
      if (!message) stage.querySelector('[aria-invalid=true]')?.removeAttribute('aria-invalid')
      feedback.classList.toggle('rn-ws-notice', notice)
      feedback.textContent = numberNotice(message)
    }

    function footerState() {
      const checking = !!token
      dialog.dataset.step = checking ? 'review' : catalog ? 'edit' : 'load'
      dialog.setAttribute('aria-busy', String(!!busy))
      stage.inert = !!busy
      refresh.disabled = !!busy || checking
      cancelButton.hidden = checking || !!busy
      previewButton.hidden = !catalog || checking || !ready || stale
      applyButton.hidden = back.hidden = !checking
      retry.hidden = !!busy || (!stale && !!catalog)
      for (const b of [back, applyButton, previewButton]) b.disabled = !!busy
      const why = busy ? t('Дождитесь окончания операции.') : catalog?.reason
      previewButton.disabled = !!why
      previewButton.dataset.npHint = why || t('Предпросмотр') + ' · Ctrl+Enter'
      if (why) previewButton.setAttribute('aria-description', why)
      else previewButton.removeAttribute('aria-description')
      step.textContent = busy === 'apply' ? t('Применяем…') : busy === 'preview' ? t('Проверяем…') :
        checking ? t('2 из 2 · Проверка') : ready && !stale ? t('1 из 2 · Правка') : ''
    }

    function clear(canPreview) {
      ready = canPreview
      if (!stale) error('')
      footerState()
    }

    function inspect(id) {
      if (busy || !observe(status()) || stale) return
      close()
      select(id)
      openSheet?.(id)
    }

    async function load() {
      if (busy || !observe(status())) return false
      const requested = workshopVersion(status())
      busy = 'list'
      error('')
      loading.textContent = t('Загружаем мастерскую…')
      footerState()
      try {
        const next = await api.exchange('workshop.list', {}, sessionId)
        if (!observe(status())) return false
        if (requested !== workshopVersion(status())) throw Error(t('Партия изменилась. Проверьте выбор заново.'))
        checkList(next)
        // Keep typed values through a refresh when the catalogue is identical.
        // A changed definition always needs a new, explicit choice and preview.
        const nextBoard = status().view.map?.board?.id
        const retain = data && board === nextBoard && JSON.stringify({ ...data, stamp: next.stamp }) === JSON.stringify(next)
        if (board !== nextBoard) {
          options.placement?.stop()
          options = { id: options.id }
        }
        board = nextBoard
        if (!retain) dirty = false
        const replacement = retain ? catalog : workshopCatalog(next, options, {
          preview, inspect: select && inspect, clear,
          rename: (id, anchor) => rename(id, anchor, scope),
          access: async id => {
            if (!observe(status()) || stale) return
            const tag = data.stamp
            const answer = await api.exchange('workshop.access', { stamp: tag, id }, sessionId)
            if (observe(status()) && !stale && tag === data.stamp) return answer
          },
        })
        data = next
        version = requested
        stale = false
        name.textContent = name.dataset.npHint = data.name ?? ''
        catalog = replacement
        stage.replaceChildren(catalog.node)
        catalog.mounted()
        if (!retain && stage.dataset.loaded) error(t('Список обновлён. Проверьте выбор и поля заново.'), true)
        if (!stage.dataset.loaded && options.problem) error(options.problem, true)
        stage.dataset.loaded = 'true'
        return true
      } catch (reason) {
        if (observe(status())) {
          loading.textContent = t('Список недоступен.')
          error(reason.message)
        }
        return false
      } finally {
        if (active === scope) {
          busy = null
          footerState()
          const missing = options.problem && catalog?.node.querySelector(
            '[data-missing]:not([hidden]) :is(input, select, textarea, button):enabled')
          if (missing) missing.focus()
          else (catalog?.node.querySelector('[aria-selected=true]') ?? retry).focus({ preventScroll: true })
        }
      }
    }

    function editAgain() {
      if (active !== scope || !catalog) return
      token = reviewId = reviewEdit = null
      error('')
      if (!catalog.node.isConnected) stage.replaceChildren(catalog.node)
      footerState()
      if (!busy && !stale && focus?.isConnected) focus.focus({ preventScroll: true })
      focus = null
    }

    async function preview(edit) {
      if (!catalog || token || busy || !observe(status()) || stale || (!edit && catalog.reason)) return
      error('')
      try {
        const command = edit ?? catalog.read()
        if (!command) return
        const payload = checkedPayload({ stamp: data.stamp, edit: command })
        focus = document.activeElement
        busy = 'preview'
        footerState()
        const answer = await api.exchange('workshop.preview', payload, sessionId)
        if (!observe(status()) || stale) return
        if (!answer?.token || typeof answer.token !== 'string' || typeof answer.title !== 'string' ||
            !Array.isArray(answer.lines) || !answer.lines.every(text => typeof text === 'string'))
          throw Error(t('Не удалось получить предпросмотр. Повторите проверку.'))
        stage.replaceChildren(review(data, command, answer))
        token = answer.token
        reviewId = answer.id
        reviewEdit = command
      } catch (reason) {
        if (observe(status()) && !stale) {
          const row = reason.workshopField && [...stage.querySelectorAll('.rn-ws-field')]
            .find(el => el.dataset.field === reason.workshopField)
          const custom = Number.isInteger(reason.workshopCustom) && stage.querySelectorAll('.rn-ws-custom')[reason.workshopCustom]
          const invalid = (custom && [...custom.querySelectorAll('[data-workshop]')]
            .find(el => el.dataset.workshop === reason.workshopControl)) ||
            row?.querySelector('input:not([type=search]), textarea, select, button') ||
            stage.querySelector('input:invalid, select:invalid')
          if (invalid) {
            if (invalid.closest('.rn-ws-optional')) stage.querySelector('[data-workshop=all-fields]')?.click()
            if (invalid.closest('.rn-filtered-field')) {
              const search = stage.querySelector(custom ? '[data-find-fields=custom]' : '[data-find-fields=template]')
              if (search) {
                search.value = ''
                search.dispatchEvent(new Event('input'))
              }
            }
            focus = invalid
            invalid.setAttribute('aria-invalid', 'true')
            invalid.focus()
          }
          error(reason.message)
        }
      } finally {
        if (active === scope) {
          busy = null
          footerState()
          if (token) back.focus({ preventScroll: true })
          else if (stale) retry.focus()
          else if (focus?.isConnected) focus.focus({ preventScroll: true })
          if (!token) focus = null
        }
      }
    }

    async function apply() {
      if (busy || !token || !observe(status()) || stale) return
      const job = { seat, from: sessionId, id: reviewId, placement: options.placement, edit: reviewEdit }
      pending = job
      busy = 'apply'
      footerState()
      try {
        const answer = await api.exchange('workshop.apply', checkedPayload({ token }), sessionId)
        if (pending !== job) return
        if (answer?.ok !== true) throw Error(t('Применение не подтверждено. Проверьте партию.'))
        job.done = true
        job.expected = answer.sessionId
        job.id = answer.id ?? job.id
        close(true)
        advance(status())
      } catch (reason) {
        if (pending !== job) return
        pending = null
        busy = null
        if (observe(status()) && !stale) {
          editAgain()
          error(reason.message)
        }
      }
    }

    dialog.addEventListener('cancel', event => {
      event.preventDefault()
      if (!busy && token) editAgain()
      else if (busy || !catalog?.back()) close()
    })
    dialog.addEventListener('close', () => close())
    dialog.addEventListener('keydown', event => {
      event.stopPropagation()
      if (event.isComposing) return
      if (event.key === 'Enter' && event.repeat && event.target.closest('button')) event.preventDefault()
      if ((event.ctrlKey || event.metaKey) && event.code === 'KeyS') event.preventDefault()
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault()
        if (!event.repeat && !previewButton.disabled && previewButton.getClientRects().length) preview()
      }
      if (event.key !== 'Tab') return
      const nodes = [...dialog.querySelectorAll('button, input, select, textarea, summary, [tabindex]')]
        .filter(node => node.tabIndex >= 0 && !node.disabled && !node.closest('[inert]') && node.getClientRects().length)
      if (event.target === (event.shiftKey ? nodes[0] : nodes.at(-1))) {
        event.preventDefault()
        ;(event.shiftKey ? nodes.at(-1) : nodes[0]).focus()
      }
    })
    stage.addEventListener('input', event => {
      if (!event.target.matches('input[type=search], [data-workshop=filter]')) dirty = true
      if (!stale) error('')
    })
    stage.addEventListener('click', event => {
      if (!stale && event.target.closest('button')) error('')
    }, true)
    screen.append(dialog)
    dialog.showModal()
    return load()
  }

  // Both entry points use the same one-shot receipt. The edition can
  // reach a delegated GM before their RPC finishes.
  async function applyImport(plan) {
    const now = status(), seat = workshopSeat(now)
    if (active || adding || renaming || disposed || !seat || pending) throw Error(t('Партия изменилась. Проверьте выбор заново.'))
    const job = pending = { seat, from: now.view.sessionId, id: plan.kind === 'entity' ? plan.id : undefined }
    try {
      const result = await api.exchange('workshop.apply', { token: plan.token }, job.from)
      if (result?.ok !== true) throw Error(t('Применение не подтверждено. Проверьте партию.'))
      if (pending === job && !result.pending) {
        Object.assign(job, { done: true, expected: result.sessionId })
        advance(status())
      } else if (pending === job) pending = null
      return result
    } catch (reason) {
      if (pending === job) pending = null
      throw reason
    }
  }

  return { open, list, create, rename: (id, anchor) => rename(id, anchor), update, destroy, applyImport }
}
