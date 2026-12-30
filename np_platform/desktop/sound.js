// Audio files are explicitly chosen by the local user. No path, URL,
// recording, subtitle history or audio payload is sent to the table.
import { t } from '../packages/runner/locale.js'
import { packSound, unpackSound } from './sound-set.js'

export function withinEarshot(view) {
  const people = Object.values(view?.entities ?? {})
  const listeners = people.filter(e => (e.assigned || e.controlled) && e.position)
  const lines = []
  for (const e of people) {
    if (!e.position || !e.greeting) continue
    const text = e.fields[e.greeting.field]
    if (typeof text !== 'string' || !text.trim()) continue
    const { x, y } = e.position
    if (listeners.some(p => p !== e &&
      Math.max(Math.abs(p.position.x-x),Math.abs(p.position.y-y)) <= e.greeting.range)) {
      lines.push({ id:e.id, name:e.label, text })
    }
  }
  return lines
}

// Never keep the previous status (members, portraits, private messages).
// The first delegation replaces the owner's reserved "gm" seat with a player ID.
function seat({ connection, endpoint, hostId, gmId, me, practice, view, buildId }) {
  if (practice || !view || !['host', 'client'].includes(connection) ||
      !endpoint?.host || !endpoint.port || !hostId || !gmId || !me) return null
  return { connection, host: endpoint.host, port: endpoint.port, hostId, gmId, me,
    buildId: view.buildId ?? buildId }
}

function sameRoom(a, b) {
  if (!a || !b || a.connection !== b.connection || a.host !== b.host || a.port !== b.port) return false
  const first = a.hostId === 'gm' && a.gmId === 'gm' && b.hostId !== 'gm'
  if (a.hostId !== b.hostId && !first) return false
  return a.connection === 'host' ? a.me === a.hostId && b.me === b.hostId : a.me === b.me
}

function node(tag, name, ...children) {
  const el = document.createElement(tag)
  el.className = name
  el.append(...children)
  return el
}

function button(label, onClick) {
  const el = node('button','',label)
  el.type = 'button'
  el.onclick = onClick
  return el
}

export function mountSound(parent) {
  const trigger = button('', open)
  trigger.id = 'np-sound'
  trigger.dataset.npHint = t('Звук и реплики')
  trigger.hidden = true
  trigger.setAttribute('aria-label', trigger.dataset.npHint)
  trigger.setAttribute('aria-haspopup','dialog')
  // Only a fixed, bundled symbol uses SVG markup. All project values are text.
  trigger.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h4l5-5v16l-5-5H3z"/><path class="np-speaker" d="M16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14"/><path class="np-quiet" d="m16 9 6 6m0-6-6 6"/></svg>'
  parent.append(trigger)
  const notice = button('',open)
  notice.className = 'np-caption'
  notice.dataset.npHint = t('Прочесть реплику целиком')
  notice.hidden = true
  notice.setAttribute('aria-live','polite')
  parent.before(notice)
  const dialog = node('dialog','np-sound-dialog')
  dialog.setAttribute('aria-label',trigger.dataset.npHint)
  document.body.append(dialog)
  const tracks = new Map(), voices = new Map()
  const music = new Audio(), speech = new Audio()
  music.loop = true
  let view, room, muted = false, volume = 40, captions = true, foreground = false
  const listeners = new Set()
  let nearby = [], current, talking, timeout
  const warning = node('p','np-audio-warning')
  const destination = node('div', 'np-audio-files')
  const title = node('h2','',trigger.dataset.npHint)
  const level = node('input','')
  level.type = 'range'
  level.dataset.soundLevel = 'volume'
  level.min = '0'
  level.max = '100'
  const toggle = button('', () => setLevels({ muted: !muted }))
  toggle.dataset.soundLevel = 'muted'
  const read = node('input','')
  read.type = 'checkbox'
  read.checked = captions
  read.onchange = () => {
    captions = read.checked
    if (!captions) clearCaption()
  }
  level.oninput = () => setLevels({ volume: level.valueAsNumber })
  const setFile = node('input','')
  setFile.type = 'file'
  setFile.accept = '.npaudio'
  setFile.dataset.sound = 'set'
  setFile.hidden = true
  const bundle = node('div','np-sound-bundle')
  const ask = node('div','np-sound-confirm')
  const save = button(t('Сохранить набор'),saveSet)
  save.dataset.soundSave = ''
  const load = button(t('Открыть набор'),()=>setFile.click())
  bundle.append(node('div','np-level',load,save,setFile),ask)
  let operation = 0

  function clearPending() {
    operation++
    ask.replaceChildren()
  }
  function saveSet() {
    if (!view) return
    warning.textContent = ''
    try {
      const clips = []
      for (const [key,list] of [['track',tracks],['voice',voices]]) {
        for (const [id,{ name:label,file }] of list) clips.push({key,id,label,file})
      }
      const blob = packSound(view.name,clips)
      const download = document.createElement('a')
      download.download = 'NP ' + view.name.replace(/[^\p{L}\p{N} _.-]/gu, '-').slice(0,60) + '.npaudio'
      download.href = URL.createObjectURL(blob)
      dialog.append(download)
      download.click()
      download.remove()
      setTimeout(()=>URL.revokeObjectURL(download.href),60000)
    } catch (error) {
      warning.textContent = t(error.message)
    }
  }
  setFile.onchange = async () => {
    const file = setFile.files[0]
    setFile.value = ''
    if (!file || !view) return
    clearPending()
    const ticket = operation
    warning.textContent = ''
    try {
      const clips = await unpackSound(file,view.name)
      if (ticket !== operation || !dialog.open) return
      const confirm = button(t('Применить набор'), () => {
        if (ticket !== operation) return
        clearPending()
        silence()
        releaseFiles()
        for (const {key,id,label,file} of clips) {
          const list = key === 'voice' ? voices : tracks
          list.set(id,{name:label,file,uri:URL.createObjectURL(file)})
        }
        render()
        playTrack()
      })
      confirm.dataset.soundApply = ''
      const summary = clips.length === 1 ? t('Записей в наборе — 1.')
        : t('Записей в наборе — {count}.', { count: clips.length })
      const replace = tracks.size || voices.size ? ' ' + t('Текущие записи будут заменены.') : ''
      ask.append(node('p','', summary + replace),
        node('div','np-level',confirm,button(t('Отмена'),clearPending)))
    } catch (error) {
      if (ticket === operation) warning.textContent = t(error.message)
    }
  }
  dialog.append(node('header','',title,button(t('Закрыть'),()=>dialog.close())),
    node('div','np-level',toggle,node('label','',t('Громкость'),level)),
    node('label','np-read',read,t('Показывать реплику при приближении')),
    bundle,warning,destination,
    node('p','np-audio-hint',t('Звук работает на этом устройстве. Сохраните набор .npaudio перед сменой партии. В файл войдут все выбранные записи. Участники стола их не получают.')))
  dialog.addEventListener('keydown', e => e.stopPropagation())
  dialog.addEventListener('close', () => {
    clearPending()
    if (!trigger.hidden) trigger.focus({ preventScroll:true })
  })
  const shown = () => !!view && foreground && !document.hidden
  // Both panels use integer percentages. A preview drives the same two
  // players, but cannot notify the preference writer or commit a draft.
  function getLevels() { return { volume, muted } }
  function onLevels(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  function setLevels(next, { preview = false } = {}) {
    const before = getLevels()
    if (Number.isFinite(next.volume)) volume = Math.max(0, Math.min(100, Math.round(next.volume)))
    if (typeof next.muted === 'boolean') muted = next.muted
    if (before.muted !== muted) playTrack()
    else if (before.volume !== volume) applyLevels()
    else return
    if (!preview) for (const listener of listeners) listener(getLevels())
  }
  function applyLevels() {
    level.value = String(volume)
    level.setAttribute('aria-valuetext', volume + '%')
    music.volume = speech.volume = volume / 100
    music.muted = speech.muted = muted
    toggle.textContent = muted ? t('Включить') : t('Выключить')
    toggle.setAttribute('aria-pressed',String(muted))
    trigger.dataset.quiet = String(muted || volume === 0 || !current && !talking)
  }
  function clearCaption() {
    clearTimeout(timeout)
    notice.hidden = true
    delete notice.dataset.speaker
    notice.replaceChildren()
  }
  function say(line) {
    if (!shown() || !line) return
    if (captions && !dialog.open) {
      clearCaption()
      notice.replaceChildren(node('strong','',line.name),node('span','',line.text))
      notice.dataset.speaker = line.id
      notice.hidden = false
      timeout = setTimeout(clearCaption,Math.max(5000,Math.min(14000,line.text.length * 70)))
    }
    const selected = voices.get(line.id)
    if (!selected || muted) return
    speech.pause()
    talking = line.id
    speech.src = selected.uri
    applyLevels()
    play(speech)
  }
  speech.onended = () => { talking = null; applyLevels() }

  function play(media) {
    warning.textContent = ''
    media.play().catch(error => {
      if (error.name === 'AbortError') return
      warning.textContent = error.name === 'NotAllowedError'
        ? t('Нажмите «Воспроизвести», чтобы разрешить звук.')
        : t('Не удалось прочитать запись. Попробуйте другой локальный файл.')
      if (media === speech) talking = null
      applyLevels()
    })
  }
  function playTrack() {
    const next = tracks.get(view?.mode?.id) ?? tracks.get('')
    if (current !== next) {
      music.pause()
      current = next
      if (next) music.src = next.uri
      else music.removeAttribute('src')
    }
    if (!shown() || muted || !next) music.pause()
    else if (music.paused) play(music)
    applyLevels()
  }
  function addFile(list, id, label, playNow) {
    const picker = node('input','')
    picker.type = 'file'
    picker.accept = 'audio/*'
    picker.dataset.sound = list === voices ? 'voice' : id ? 'track' : 'common'
    const chosen = list.get(id)
    picker.hidden = true
    const choose = button(chosen ? t('Заменить запись') : t('Выбрать файл'),()=>picker.click())
    const row = node('section','',node('div','np-level',node('strong','',label),choose),picker)
    const replace = file => {
      clearPending()
      const previous = list.get(id)
      if (previous) URL.revokeObjectURL(previous.uri)
      list.delete(id)
      if (file) list.set(id, {uri:URL.createObjectURL(file),name:file.name,file})
      if (list === tracks) playTrack()
      else {
        speech.pause()
        speech.removeAttribute('src')
        talking = null
      }
      if (file && list === voices && !muted) playNow()
      applyLevels()
      render()
    }
    picker.onchange = () => {
      if (!dialog.open || !row.isConnected) return
      const file = picker.files[0]
      if (!file) return
      if (!file.type.startsWith('audio/') || !file.size) {
        warning.textContent = t('Выберите непустой аудиофайл.')
        picker.value = ''
        return
      }
      replace(file)
    }
    if (chosen) row.append(node('div','np-level',node('span','',chosen.name),
      button(t('Воспроизвести'),playNow),button(t('Убрать'),()=>replace(null))))
    destination.append(row)
  }
  function render() {
    if (!view) return
    destination.replaceChildren()
    save.disabled = !(tracks.size || voices.size)
    const { mode } = view
    if (mode) addFile(tracks,mode.id,t('Фон · {mode}', { mode: mode.label }), () => {
      music.currentTime = 0
      if (muted) setLevels({ muted: false })
      else playTrack()
    })
    addFile(tracks,'',t('Общий фон для остальных режимов'), () => {
      if (mode && tracks.has(mode.id)) {
        warning.textContent = t('Для текущего режима выбран отдельный фон. Снимите его, чтобы запустить общий.')
        return
      }
      music.currentTime = 0
      if (muted) setLevels({ muted: false })
      else playTrack()
    })
    for (const line of nearby) {
      destination.append(node('blockquote','',line.name + ' · ' + line.text))
      addFile(voices,line.id,t('Голос · {name}', { name: line.name }), () => { setLevels({ muted: false }); say(line) })
    }
    if (!nearby.length) destination.append(node('p','np-audio-hint',t('Подойдите к собеседнику, чтобы прочесть реплику и назначить ему голос.')))
  }
  function open() {
    if (!view || dialog.open) return
    warning.textContent = ''
    clearCaption()
    render()
    dialog.showModal()
  }
  function silence() {
    clearCaption()
    music.pause()
    speech.pause()
    talking = null
    applyLevels()
  }
  function releaseFiles() {
    current = null
    for (const media of [music,speech]) { media.removeAttribute('src'); media.load() }
    for (const list of [tracks,voices]) {
      for (const { uri } of list.values()) URL.revokeObjectURL(uri)
      list.clear()
    }
  }
  function reset() {
    if (dialog.open) dialog.close()
    clearPending()
    silence()
    releaseFiles()
    destination.replaceChildren()
    nearby = []
    room = view = null
  }
  function update(status, active) {
    const next = status.connection === 'disconnected' ? null : status.view
    const incoming = seat(status)
    const same = sameRoom(room, incoming)
    const leaderChanged = same && room.gmId !== incoming.gmId
    // Runner rotates sessionId for a handoff, a new edition and a new game.
    // Only the handoff changes gmId within the same room. The public view
    // currently identifies a campaign by name and scene, without a build hash.
    const handoff = leaderChanged && room.buildId === incoming.buildId && view.name === next.name &&
      view.scene === next.scene && view.description === next.description && next.revision >= view.revision
    const changed = view?.sessionId !== next?.sessionId || view?.role !== next?.role ||
      leaderChanged || (!!room && !same)
    const wasOpen = foreground
    if (changed && !handoff) reset()
    room = incoming
    foreground = active
    trigger.hidden = !active || !next
    const refresh = changed || view?.revision !== next?.revision || wasOpen !== active
    view = next
    if (!shown() && !handoff) return silence()
    if (!refresh) return
    const now = withinEarshot(view)
    function stillAudible(id) {
      const before = nearby.find(line => line.id === id)
      return before && now.some(line => line.id === id && line.name === before.name && line.text === before.text)
    }
    // A handoff is not an approach. Keep the playhead for an audible line,
    // discard stale UI even in a hidden tab, and never replay a GM-only line.
    if (handoff) {
      clearPending()
      warning.textContent = ''
      if (!dialog.open) destination.replaceChildren()
    }
    const message = !handoff && now.find(n => !nearby.some(p => n.id === p.id && n.text === p.text))
    if (talking ? !stillAudible(talking) : handoff && speech.src) {
      speech.pause()
      speech.removeAttribute('src')
      speech.load()
      talking = null
    }
    if (!stillAudible(notice.dataset.speaker)) clearCaption()
    const redraw = handoff || JSON.stringify(now) !== JSON.stringify(nearby) || dialog.dataset.mode !== view.mode?.id
    nearby = now
    if (dialog.open && redraw) render()
    dialog.dataset.mode = view.mode?.id || ''
    if (!shown()) return silence()
    playTrack()
    if (message) say(message)
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) silence()
    else if (shown()) playTrack()
  })
  window.addEventListener('pagehide', reset)
  applyLevels()
  return { update, reset, getLevels, setLevels, onLevels }
}
