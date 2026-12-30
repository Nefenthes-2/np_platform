import { modeLabel, t } from '../packages/runner/locale.js'
import { withinEarshot } from '../packages/runner/src/music-format.js'
import { packSound, unpackSound } from './sound-set.js'
import { downloadClip, uploadFile } from './music-transfer.js'

export { withinEarshot }

function node(tag, name, ...children) {
  const element = document.createElement(tag)
  element.className = name
  element.append(...children)
  return element
}

function button(label, click) {
  const element = node('button', '', label)
  element.type = 'button'
  element.onclick = click
  return element
}

function hint(element, text) {
  element.dataset.npHint = text
  element.setAttribute('aria-label', text)
}

// A binary reply belongs to a particular seat. Web also revokes outstanding
// replies on character assignment. Keep completed audio the host still offers,
// but start a pending download with the new permissions.
function listenerScope({ view, me, connection, hostId, gmId }) {
  const assigned = view.role === 'player'
    ? Object.values(view.entities ?? {}).filter(row => row.assigned).map(row => row.id).sort() : []
  return JSON.stringify([view.sessionId, view.role, me, connection, hostId, gmId, assigned])
}

// One object URL per audible source. A role change can retain a player only
// when the host still offers exactly the same recording at this seat.
function playback(loop, { exchange, audible, session, scope, changed }) {
  const media = new Audio()
  media.loop = loop
  let slot, requested
  function stop() {
    requested = undefined
    if (!slot) return
    const old = slot
    slot = null
    old.controller.abort()
    media.pause()
    media.removeAttribute('src')
    media.load()
    if (old.uri) URL.revokeObjectURL(old.uri)
    changed()
  }
  function failed(item, error) {
    if (item !== slot || error?.name === 'AbortError') return
    item.blocked = error?.name === 'NotAllowedError'
    item.error = !item.blocked
    changed()
  }
  function play() {
    const item = slot
    if (!item?.uri || !audible() || !media.paused || item.starting || item.blocked || item.error) return
    item.starting = true
    media.play().catch(error => failed(item, error)).finally(() => {
      item.starting = false
      if (slot === item) changed()
    })
  }
  async function load(item) {
    try {
      const file = await downloadClip(exchange, item.clip, item.sessionId, { signal: item.controller.signal })
      if (slot !== item || scope() !== item.scope) return
      item.uri = URL.createObjectURL(file)
      item.file = file
      media.src = item.uri
      play()
    } catch (error) { failed(item, error) }
  }
  function sync(clip) {
    if (!clip) return stop()
    if (slot && (slot.clip.id !== clip.id || !slot.uri && slot.scope !== scope())) stop()
    requested = clip
    if (!audible()) {
      if (!media.paused) media.pause()
      return
    }
    if (slot) return play()
    slot = { clip, sessionId: session(), scope: scope(), controller: new AbortController() }
    void load(slot)
  }
  function resume(retry = false) {
    if (!audible()) return
    if (slot?.error && retry) {
      const clip = requested
      stop()
      sync(clip)
    } else if (slot?.blocked) {
      slot.blocked = false
      play()
    }
  }
  if (!loop) media.onended = stop
  return {
    sync, stop, resume,
    level(volume, muted) { media.volume = volume / 100; media.muted = muted },
    file: id => slot?.clip.id === id ? slot.file : null,
    get id() { return requested?.id },
    get blocked() { return !!slot?.blocked },
    get error() { return !!slot?.error },
    get playing() { return !media.paused },
  }
}

const modesFor = view => {
  const result = new Map()
  for (const mode of [...(view.modes ?? []), view.mode]) {
    if (mode?.id) result.set(mode.id, modeLabel(mode) || mode.id)
  }
  return result
}

export function mountSound(parent, { exchange } = {}) {
  const trigger = button('', () => open('volume'))
  trigger.id = 'np-sound'
  trigger.setAttribute('aria-expanded', 'false')
  const system = button('', () => open('music'))
  system.id = 'np-music'
  hint(system, t('Аудиосистема'))
  for (const el of [trigger, system]) {
    el.hidden = true
    el.setAttribute('aria-haspopup', 'dialog')
    parent.append(el)
  }
  // The only markup here is these two fixed symbols.
  trigger.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h4l5-5v16l-5-5H3z"/><path class="np-speaker" d="M16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14"/><path class="np-quiet" d="m16 9 6 6m0-6-6 6"/></svg>'
  system.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 17V6l11-3v12M9 10l11-3"/><ellipse cx="6" cy="17" rx="3" ry="2.5"/><ellipse cx="17" cy="15" rx="3" ry="2.5"/></svg>'
  const notice = button('', () => open('lines'))
  notice.className = 'np-caption'
  notice.hidden = true
  hint(notice, t('Прочесть реплику целиком'))
  notice.setAttribute('aria-live', 'polite')
  parent.before(notice)

  const dialog = node('dialog', 'np-sound-dialog')
  document.body.append(dialog)
  const title = node('h2', '')
  const header = node('header', '', title, button(t('Закрыть'), () => dialog.close()))
  const warning = node('p', 'np-audio-warning')
  warning.setAttribute('role', 'alert')
  const feedback = node('p', 'np-audio-feedback')
  feedback.setAttribute('role', 'status')
  const resume = button(t('Воспроизвести'), () => { music.resume(true); speech.resume(true) })
  resume.dataset.soundResume = ''
  const ask = node('div', 'np-sound-confirm')
  const destination = node('div', 'np-audio-files')
  const progress = node('p', 'np-audio-progress')
  progress.setAttribute('role', 'status')
  const level = node('input', '')
  level.type = 'range'
  level.dataset.soundLevel = 'volume'
  level.min = '0'
  level.max = '100'
  level.oninput = () => setLevels({ volume: level.valueAsNumber })
  const value = node('output', '')
  const toggle = button('', () => setLevels({ muted: !muted }))
  toggle.dataset.soundLevel = 'muted'
  toggle.innerHTML = trigger.innerHTML
  level.setAttribute('aria-label', t('Громкость'))
  const volumeBar = node('div', 'np-level np-volume-bar', toggle, node('label', '', level, value))
  const read = node('input', '')
  read.type = 'checkbox'
  read.checked = true
  read.onchange = () => { if (!read.checked) clearCaption() }
  const readLabel = node('label', 'np-read', read, t('Показывать реплику при приближении'))

  let muted = false, volume = 40, foreground = false, firstGreeting = true
  let view, mix, panel, job, timer, nearby = [], pending, speechLine
  const listeners = new Set()
  const shown = () => !!view && foreground && !document.hidden
  const audible = () => shown() && !muted && volume > 0
  const canEdit = () => view?.role === 'gm' && typeof exchange === 'function'
  const source = { exchange, audible, session: () => view?.sessionId, scope: () => view?.scope, changed: reflect }
  const music = playback(true, source), speech = playback(false, source)
  const getLevels = () => ({ volume, muted })
  function onLevels(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  function reflect() {
    const quiet = muted || !volume
    const blocked = music.blocked || speech.blocked
    const error = music.error || speech.error
    const status = quiet ? t('Звук выключен') : blocked ? t('Нажмите, чтобы включить звук')
      : t('Громкость · {volume}%', { volume })
    hint(trigger, status)
    trigger.dataset.quiet = String(quiet)
    trigger.dataset.blocked = String(!quiet && blocked)
    trigger.dataset.playing = String(!quiet && (music.playing || speech.playing))
    system.dataset.playing = String(!!mix?.active)
    level.value = String(volume)
    level.setAttribute('aria-valuetext', volume + '%')
    value.textContent = volume + '%'
    hint(toggle, muted ? t('Включить') : t('Выключить'))
    toggle.setAttribute('aria-pressed', String(muted))
    feedback.textContent = quiet ? '' : blocked ? t('Нажмите «Воспроизвести», чтобы разрешить звук.')
      : error ? t('Не удалось воспроизвести запись. Проверьте соединение и формат файла.') : ''
    resume.hidden = quiet || !(blocked || error)
  }
  function setLevels(next, { preview = false } = {}) {
    const before = getLevels()
    if (Number.isFinite(next.volume)) volume = Math.max(0, Math.min(100, Math.round(next.volume)))
    if (typeof next.muted === 'boolean') muted = next.muted
    if (before.muted === muted && before.volume === volume) return
    for (const channel of [music, speech]) channel.level(volume, muted)
    music.sync(mix?.active)
    if (!audible()) speech.stop()
    reflect()
    if (!preview) for (const listener of listeners) listener(getLevels())
  }
  function gesture() {
    if (shown()) { music.resume(); speech.resume() }
  }
  function clearCaption() {
    clearTimeout(timer)
    notice.hidden = true
    delete notice.dataset.speaker
    notice.replaceChildren()
  }
  function voice(id) {
    return mix?.voices?.find(clip => clip.target === id)
  }
  function say(line) {
    if (!line || !shown()) return
    if (read.checked && !dialog.open) {
      clearCaption()
      notice.replaceChildren(node('strong', '', line.name), node('span', '', line.text))
      notice.dataset.speaker = line.id
      notice.hidden = false
      timer = setTimeout(clearCaption, Math.max(5000, Math.min(14000, line.text.length * 70)))
    }
    speechLine = line
    speech.stop()
    if (audible()) speech.sync(voice(line.id))
  }

  function cancel() {
    job?.controller.abort()
    job = pending = undefined
    progress.textContent = ''
    ask.replaceChildren()
  }

  function confirm(message, label, action) {
    const marker = pending = {}
    const yes = button(label, () => {
      if (marker !== pending || !dialog.open || !canEdit()) return
      cancel()
      action()
    })
    yes.dataset.soundApply = ''
    ask.replaceChildren(node('p', '', message), node('div', 'np-level', yes, button(t('Отмена'), cancel)))
    yes.focus({ preventScroll: false })
  }

  function lock() {
    const busy = !!job
    destination.setAttribute('aria-busy', String(busy))
    for (const control of destination.querySelectorAll('button,input')) {
      control.disabled = busy || control.hasAttribute('data-sound-save') && !mix?.clips?.length
    }
    abort.hidden = !job?.cancellable
  }

  const abort = button(t('Отменить передачу'), () => job?.controller.abort())
  abort.dataset.soundAbort = ''
  async function run(work, cancellable = false) {
    if (!canEdit() || !dialog.open || panel !== 'music' || job) return
    cancel()
    warning.textContent = ''
    const task = job = { controller: new AbortController(), sessionId: view.sessionId,
      stamp: mix?.stamp ?? 0, name: view.name, cancellable }
    const signal = task.controller.signal
    let percent
    const onProgress = (offset, size) => {
      const amount = Math.floor(offset * 100 / size)
      if (job === task && percent !== amount) {
        percent = amount
        progress.textContent = t('Передано {amount}%', { amount })
      }
    }
    lock()
    try {
      await work({ ...task, signal, onProgress })
    } catch (error) {
      if (task === job && !signal.aborted) warning.textContent = t(error.message)
    } finally {
      if (task === job) {
        job = undefined
        progress.textContent = ''
        lock()
      }
    }
  }

  function applyFile(file, key, target) {
    return run(async ({ sessionId, stamp, signal, onProgress }) => {
      const id = await uploadFile(exchange, file, 'music', sessionId, { signal, onProgress })
      try {
        signal.throwIfAborted()
        job.cancellable = false
        lock()
        await exchange('music.set', { id, key, target, stamp }, sessionId)
      } catch (error) {
        try { await exchange('upload.cancel', { id }, sessionId) } catch { /* Already discarded. */ }
        throw error
      }
    }, true)
  }
  function change(op, payload) {
    return run(({ sessionId, stamp }) => exchange(op, { ...payload, stamp }, sessionId))
  }
  function chooseSet(file) {
    return run(async ({ name, signal }) => {
      const clips = await unpackSound(file, name)
      signal.throwIfAborted()
      const summary = clips.length === 1 ? t('Записей в наборе — 1.')
        : t('Записей в наборе — {count}.', { count: clips.length })
      const replace = mix?.clips?.length ? ' ' + t('Текущие записи будут заменены.') : ''
      confirm(summary + replace, t('Применить набор'), () => applyFile(file, 'set', ''))
    })
  }
  function saveSet() {
    return run(async ({ name, sessionId, stamp, signal, onProgress }) => {
      const clips = [], rows = mix.clips
      const size = rows.reduce((total, row) => total + row.size, 0)
      let done = 0
      for (const row of rows) {
        const file = music.file(row.id) || speech.file(row.id) ||
          await downloadClip(exchange, row, sessionId, { signal, onProgress: n => onProgress(done + n, size) })
        signal.throwIfAborted()
        if (stamp !== mix?.stamp) throw Error('Музыка за столом изменилась. Проверьте записи и повторите.')
        clips.push({ key: row.key, id: row.target, label: row.label, file })
        done += row.size
        onProgress(done, size)
      }
      const download = document.createElement('a')
      download.download = 'NP ' + name.replace(/[^\p{L}\p{N} _.-]/gu, '-').slice(0, 60) + '.npaudio'
      download.href = URL.createObjectURL(packSound(name, clips))
      dialog.append(download)
      download.click()
      download.remove()
      setTimeout(() => URL.revokeObjectURL(download.href), 60000)
    }, true)
  }

  function picker(key, target) {
    const input = node('input', '')
    input.type = 'file'
    input.hidden = true
    input.accept = key === 'set' ? '.npaudio' : 'audio/*'
    input.dataset.sound = key === 'track' && !target ? 'common' : key
    if (key === 'track') input.dataset.mode = target
    if (key === 'voice') input.dataset.voice = target
    const sessionId = view.sessionId
    input.onchange = () => {
      const file = input.files[0]
      input.value = ''
      if (!file || !input.isConnected || sessionId !== view?.sessionId || !canEdit() || job) return
      if (key === 'set') return chooseSet(file)
      if (!file.size || !file.type.startsWith('audio/')) {
        warning.textContent = t('Выберите непустой аудиофайл.')
        return
      }
      return applyFile(file, key, target)
    }
    return input
  }

  function row(key, target, label, clip, canReplace = true) {
    const info = node('div', 'np-music-info', node('strong', '', label))
    if (clip) info.append(node('span', '', clip.label))
    const actions = node('div', 'np-music-buttons')
    const entry = node('section', 'np-music-row', info, actions)
    entry.dataset.soundRow = key
    entry.dataset.target = target
    entry.dataset.active = String(!!clip && clip.id === mix?.active?.id)
    if (canReplace) {
      const input = picker(key, target)
      const choose = button(clip ? t('Заменить запись') : t('Выбрать файл'), () => input.click())
      choose.setAttribute('aria-label', label + ' · ' + choose.textContent)
      choose.dataset.soundChoose = key
      actions.append(choose, input)
    }
    if (clip) {
      if (key === 'voice' && voice(target)) {
        const test = button(t('Прослушать'), () => {
          if (!audible()) warning.textContent = t('Включите звук на этом устройстве.')
          else say(nearby.find(line => line.id === target))
        })
        test.dataset.soundListen = ''
        actions.append(test)
      }
      const remove = button(t('Убрать'), () => change('music.clear', { key, target }))
      remove.dataset.soundRemove = key
      remove.setAttribute('aria-label', t('Убрать') + ' · ' + label)
      actions.append(remove)
    }
    destination.append(entry)
  }

  function labels() {
    for (const line of nearby) {
      destination.append(node('blockquote', '', line.name + ' · ' + line.text))
      if (panel === 'music') row('voice', line.id, t('Голос · {name}', { name: line.name }),
        mix?.clips?.find(clip => clip.key === 'voice' && clip.target === line.id))
    }
    if (!nearby.length) destination.append(node('p', 'np-audio-hint', panel === 'music'
      ? t('Подойдите к собеседнику, чтобы прочесть реплику и назначить ему голос.')
      : t('Сейчас рядом нет собеседников.')))
  }

  function render() {
    const y = dialog.scrollTop
    const focus = document.activeElement
    const previous = focus?.closest?.('[data-sound-row]')
    destination.replaceChildren()
    if (panel === 'lines') return labels()
    if (panel !== 'music' || !canEdit()) return
    const rows = mix?.clips ?? []
    const set = picker('set', '')
    const save = button(t('Сохранить набор'), saveSet)
    save.dataset.soundSave = ''
    const load = button(t('Открыть набор'), () => set.click())
    const fileButtons = node('div', 'np-music-buttons', load, set, save)
    if (rows.length) {
      const clear = button(t('Очистить набор'), () =>
        confirm(t('Убрать все записи для участников стола?'), t('Убрать все'), () =>
          change('music.clear', { key: 'set' })))
      clear.dataset.soundClear = ''
      fileButtons.append(clear)
    }
    const tracks = new Map(rows.filter(r => r.key === 'track').map(r => [r.target, r]))
    const heading = node('div', 'np-level np-music-heading', node('h3', '', t('Музыка')))
    if (tracks.size) {
      const play = button(mix.playing ? t('Остановить музыку') : t('Включить музыку'),
        () => change('music.play', { playing: !mix.playing }))
      play.dataset.soundPlayback = ''
      play.setAttribute('aria-pressed', String(mix.playing))
      heading.append(play)
    }
    destination.append(heading, node('p', 'np-audio-hint',
      t('Музыку слышит весь стол. Если у режима нет своей записи, звучит общая.')))
    row('track', '', t('Общая музыка'), tracks.get(''))
    for (const [id, label] of view.modes) {
      row('track', id, t('Музыка · {mode}', { mode: label }), tracks.get(id))
      if (view.mode === id) {
        destination.lastElementChild.dataset.current = 'true'
        destination.lastElementChild.querySelector('strong').append(node('small', '', t('Сейчас')))
      }
    }
    destination.append(node('h3', '', t('Реплики')), readLabel)
    labels()
    const other = rows.filter(r => r.key === 'voice'
      ? !nearby.some(line => line.id === r.target) : r.target && !view.modes.has(r.target))
    if (other.length) destination.append(node('h3', '', t('Другие записи набора')))
    for (const clip of other) row(clip.key, clip.target, clip.target, clip, false)
    destination.append(node('h3', '', t('Набор звука')), fileButtons, node('p', 'np-audio-hint',
      t('Набор доступен каждому новому ведущему до закрытия партии. Сохраните .npaudio, чтобы использовать записи снова.')))
    lock()
    if (previous) {
      const next = [...destination.querySelectorAll('[data-sound-row]')].find(item =>
        item.dataset.soundRow === previous.dataset.soundRow && item.dataset.target === previous.dataset.target)
      next?.querySelector('button')?.focus({ preventScroll: true })
    }
    dialog.scrollTop = y
  }

  let outside = false
  let anchor
  function placeVolume() {
    if (!dialog.open || panel !== 'volume') return
    const button = trigger.getBoundingClientRect()
    const { width, height } = dialog.getBoundingClientRect()
    const left = Math.min(button.right - width, window.innerWidth - width - 8)
    const below = button.bottom + 6
    const top = below + height <= window.innerHeight - 8 ? below : button.top - height - 6
    dialog.style.left = Math.max(8, left) + 'px'
    dialog.style.top = Math.max(8, top) + 'px'
  }
  function showVolume() {
    dialog.show()
    trigger.setAttribute('aria-expanded', 'true')
    placeVolume()
    level.focus({ preventScroll: true })
    anchor = new AbortController()
    const { signal } = anchor
    const dismiss = event => {
      if (dialog.contains(event.target) || trigger.contains(event.target)) return
      outside = true
      closePanel()
    }
    document.addEventListener('pointerdown', dismiss, { capture: true, signal })
    document.addEventListener('focusin', dismiss, { capture: true, signal })
    window.addEventListener('resize', placeVolume, { signal })
    const observer = new ResizeObserver(placeVolume)
    observer.observe(dialog)
    observer.observe(trigger)
    signal.addEventListener('abort', () => observer.disconnect())
  }

  function open(which) {
    if (dialog.open && panel === 'volume') {
      closePanel()
      if (which === 'volume') return
    }
    if (!shown() || dialog.open || (which === 'music' && !canEdit())) return
    gesture()
    outside = false
    panel = dialog.dataset.panel = which
    warning.textContent = ''
    title.textContent = which === 'music' ? t('Аудиосистема') : which === 'lines' ? t('Реплики') : t('Мой звук')
    dialog.setAttribute('aria-label', title.textContent)
    dialog.replaceChildren(header)
    if (which === 'volume') dialog.append(volumeBar)
    if (which !== 'lines') dialog.append(feedback, resume)
    if (which === 'music') dialog.append(progress, abort, ask, warning)
    if (which !== 'volume') dialog.append(destination)
    clearCaption()
    render()
    if (which === 'volume') showVolume()
    else {
      dialog.showModal()
      dialog.scrollTop = 0
    }
  }
  function cleanPanel() {
    if (anchor) {
      anchor.abort()
      anchor = null
      trigger.setAttribute('aria-expanded', 'false')
      dialog.style.left = dialog.style.top = ''
    }
    cancel()
    destination.replaceChildren()
    warning.textContent = ''
    dialog.replaceChildren()
    panel = null
  }
  function closePanel() {
    if (dialog.open) dialog.close()
    cleanPanel()
  }
  dialog.addEventListener('keydown', event => {
    event.stopPropagation()
    if (event.key === 'Escape' && panel === 'volume') {
      event.preventDefault()
      dialog.close()
    }
  })
  dialog.addEventListener('close', () => {
    if (dialog.open) return
    const back = panel === 'music' ? system : trigger
    cleanPanel()
    if (!outside && !back.hidden) back.focus({ preventScroll: true })
  })

  function reset() {
    view = mix = speechLine = null
    nearby = []
    trigger.hidden = system.hidden = true
    foreground = false
    firstGreeting = true
    clearCaption()
    closePanel()
    music.stop()
    speech.stop()
    reflect()
  }
  function update(status, active) {
    const next = status.connection === 'disconnected' ? null : status.view
    if (!next) return reset()
    const previous = view
    const previousMix = mix
    const changed = !previous || previous.sessionId !== next.sessionId || previous.role !== next.role
    const editor = next.role === 'gm'
    // Keep only what the controls need. Do not retain the old status, private
    // names, captions or in-flight files after a change of seat.
    view = { sessionId: next.sessionId, revision: next.revision, role: next.role, name: next.name,
      mode: next.mode?.id, modes: editor ? modesFor(next) : new Map(),
      scope: status.extras?.music ? listenerScope(status) : undefined }
    const incoming = status.extras?.music
    mix = incoming && { stamp: incoming.stamp, playing: incoming.playing,
      active: incoming.active, voices: incoming.voices, clips: editor ? incoming.clips : undefined }
    const sameTable = previous && previous.name === next.name &&
      (!changed || previousMix?.active?.id && previousMix.active.id === mix?.active?.id ||
        speech.id && voice(speechLine?.id)?.id === speech.id)
    const wasShown = foreground
    foreground = !!active
    trigger.hidden = !foreground
    system.hidden = !foreground || !editor
    system.disabled = !canEdit()
    if (changed) {
      cancel()
      warning.textContent = ''
    }
    if (panel && (!active || panel === 'music' && !canEdit() || panel === 'lines' && changed ||
        changed && !sameTable)) closePanel()
    if (!sameTable && changed) {
      if (!previous || previous.name !== next.name) firstGreeting = true
      clearCaption()
      music.stop()
      speech.stop()
    }

    const here = changed || previous.revision !== next.revision ? withinEarshot(next) : nearby
    const matching = line => line && here.some(n =>
      n.id === line.id && n.name === line.name && n.text === line.text)
    if (!matching(nearby.find(line => line.id === notice.dataset.speaker))) clearCaption()
    if (!matching(speechLine) || !shown()) {
      speech.stop()
      speechLine = null
    } else if (speech.id) speech.sync(voice(speechLine.id))
    const updated = previousMix?.stamp !== mix?.stamp
    const linesChanged = here !== nearby && JSON.stringify(here) !== JSON.stringify(nearby)
    const message = here.find(line => {
      const was = nearby.find(item => item.id === line.id)
      if (!was || was.text !== line.text) return !changed || !previous
      return updated && !changed && voice(line.id) &&
        voice(line.id).id !== previousMix?.voices?.find(clip => clip.target === line.id)?.id
    })
    nearby = here
    if (dialog.open && (changed || linesChanged || updated || previous?.mode !== view.mode)) render()
    music.sync(mix?.active)
    if (!shown()) clearCaption()
    else if (firstGreeting) {
      firstGreeting = false
      say(nearby[0])
    } else if (message && wasShown) say(message)
    reflect()
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearCaption()
      speech.stop()
    } else if (shown() && firstGreeting) {
      firstGreeting = false
      say(nearby[0])
    }
    music.sync(mix?.active)
    reflect()
  })
  document.addEventListener('pointerdown', gesture, true)
  document.addEventListener('keydown', gesture, true)
  window.addEventListener('pagehide', reset)
  for (const channel of [music, speech]) channel.level(volume, muted)
  reflect()
  return { update, reset, getLevels, setLevels, onLevels }
}
