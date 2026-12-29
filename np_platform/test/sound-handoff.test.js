import test from 'node:test'
import assert from 'node:assert/strict'
import { mountSound } from '../desktop/sound.js'
import { packSound } from '../desktop/sound-set.js'
import { silentWave } from '../desktop/smoke-audio.js'

// Only the DOM surface used by mountSound. No browser, mixer, room or files.
class Element {
  children = []
  dataset = {}
  events = {}
  append(...items) { this.children.push(...items) }
  before(item) { this.caption = item }
  replaceChildren(...items) { this.children = items }
  setAttribute() {}
  focus() {}
  click() { return this.onclick() }
  addEventListener(name, fn) { this.events[name] = fn }
  showModal() { this.open = true }
  close() { this.open = false; this.events.close() }
  get textContent() { return this.children.map(c => c.textContent ?? c).join('') }
  set textContent(value) { this.replaceChildren(value) }
  get isConnected() { return !!document.body.find(e => e === this) }
  find(test) {
    if (test(this)) return this
    for (const child of this.children) {
      const found = child.find?.(test)
      if (found) return found
    }
  }
}

function setup(t) {
  const media = [], urls = new Map()
  let serial = 0
  t.mock.method(URL, 'createObjectURL', blob => {
    const url = 'blob:memory-' + ++serial
    urls.set(url, blob)
    return url
  })
  t.mock.method(URL, 'revokeObjectURL', url => urls.delete(url))
  class Player {
    events = []
    paused = true
    currentTime = 0
    constructor() { media.push(this) }
    set src(url) { this.url = url; this.currentTime = 0; this.events.push('src') }
    get src() { return this.url }
    removeAttribute(name) { if (name === 'src') this.src = '' }
    load() { this.events.push('load') }
    pause() { this.paused = true; this.events.push('pause') }
    async play() { this.paused = false; this.events.push('play') }
  }
  const body = new Element(), parent = new Element()
  const doc = Object.assign(new Element(), { body, hidden:false, createElement:() => new Element() })
  const globals = { document: doc, window: new Element(), Audio: Player }
  const saved = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, globals)
  let sound
  t.after(() => {
    sound?.reset()
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  })
  sound = mountSound(parent)
  const dialog = body.find(e => e.className === 'np-sound-dialog')
  const open = () => parent.find(e => e.id === 'np-sound').click()
  const field = kind => dialog.find(e => e.dataset.sound === kind)
  const apply = () => dialog.find(e => e.dataset.soundApply !== undefined)
  const wave = new Blob([silentWave(800)], { type: 'audio/wav' })
  const bundle = packSound('Пристань', [
    { key:'track', id:'', label:'Общий.wav', file:wave },
    { key:'track', id:'Travel', label:'Дорога.wav', file:wave },
    { key:'voice', id:'npc', label:'Реплика.wav', file:wave },
  ])
  function upload() {
    field('set').files = [bundle]
    return field('set').onchange()
  }
  async function load(status) {
    sound.update(status, true)
    open()
    await upload()
    apply().click()
    dialog.close()
  }
  return { sound, dialog, open, field, apply, upload, load, urls, wave, caption:parent.caption,
    music:media[0], speech:media[1] }
}

function frame(me, gmId, sessionId, line, revision = 2) {
  const hostId = sessionId === 'first' ? 'gm' : 'owner'
  const entities = me === 'watch' ? {} : { ira:{ controlled:true, position:{ x:1, y:1 } } }
  if (line) entities.npc = { id:'npc', label:'Связист', greeting:{ field:'line', range:1 },
    fields:{ line }, position:{ x:2, y:1 } }
  return { connection:me === hostId ? 'host' : 'client', me, hostId, gmId,
    endpoint:{ host:'localhost', port:47821 }, view:{
      sessionId, revision, role:me === gmId ? 'gm' : 'player', name:'Пристань', scene:'dock',
      mode:{ id:'Travel', label:'Путь' }, entities,
    } }
}

for (const seat of ['owner', 'anna', 'lev', 'watch']) {
  test('Звук · передача, повторная передача и возврат без паузы · ' + seat, async t => {
    const { sound, load, open, dialog, music, urls } = setup(t)
    await load(frame(seat === 'owner' ? 'gm' : seat, 'gm', 'first'))
    sound.setLevels({ volume:67 })
    music.currentTime = 0.045
    const events = music.events.slice(), track = music.src
    open()
    const captions = dialog.find(e => e.type === 'checkbox')
    captions.checked = false
    captions.onchange()
    for (const gm of ['anna', 'lev', 'owner']) {
      const next = frame(seat, gm, gm)
      sound.update(next, true)
      sound.update(structuredClone(next), true) // separate artwork update
      assert.equal(dialog.open, true)
      assert.ok(dialog.textContent.includes('Дорога.wav'))
      assert.equal(captions.checked, false)
      assert.deepEqual(sound.getLevels(), { volume:67, muted:false })
      assert.equal(urls.size, 3)
      assert.equal(music.src, track)
      assert.equal(music.paused, false)
      assert.equal(music.currentTime, 0.045)
      assert.deepEqual(music.events, events)
    }
    const next = frame(seat, 'owner', 'owner', null, 3)
    next.view.mode = { id:'Fight', label:'Бой' }
    sound.update(next, true)
    assert.notEqual(music.src, track)
    assert.ok(urls.has(music.src))
    assert.equal(music.paused, false)
  })
}

test('Звук · слышимая реплика продолжается, закрытая исчезает вместе с подписью', async t => {
  const { sound, load, open, dialog, music, speech, caption } = setup(t)
  await load(frame('anna', 'gm', 'first'))
  sound.update(frame('anna', 'gm', 'first', 'Осторожно', 3), true)
  const events = speech.events.slice()
  speech.currentTime = 0.025
  sound.update(frame('anna', 'anna', 'second', 'Осторожно', 3), true)
  assert.equal(speech.paused, false)
  assert.equal(speech.currentTime, 0.025)
  assert.deepEqual(speech.events, events)
  assert.ok(caption.textContent.includes('Осторожно'))
  sound.update(frame('anna', 'lev', 'third', null, 3), true)
  assert.ok(speech.paused && !speech.src)
  assert.ok(caption.hidden && !caption.textContent && !caption.dataset.speaker)
  assert.equal(music.paused, false)
  open()
  assert.doesNotMatch(dialog.textContent, /Связист|Осторожно|Реплика\.wav/)
  dialog.close()
  sound.update(frame('anna', 'lev', 'third', 'Новая реплика', 4), true)
  assert.equal(speech.paused, false)
  assert.ok(caption.textContent.includes('Новая реплика'))
})

test('Звук · один ID собеседника не переносит другую реплику в новую роль', async t => {
  const { sound, load, open, dialog, speech, caption } = setup(t)
  await load(frame('anna', 'anna', 'second'))
  sound.update(frame('anna', 'anna', 'second', 'Пароль ведущего', 3), true)
  assert.equal(speech.paused, false)
  const plays = () => speech.events.filter(event => event === 'play').length
  assert.equal(plays(), 1)
  sound.update(frame('anna', 'owner', 'third', 'Добро пожаловать', 4), true)
  assert.ok(caption.hidden && !caption.textContent && !speech.src)
  assert.equal(plays(), 1)
  open()
  assert.match(dialog.textContent, /Добро пожаловать/)
  assert.doesNotMatch(dialog.textContent, /Пароль ведущего/)
})

test('Звук · старые строки, выбор записи и неподтверждённый набор не переживают понижение роли', async t => {
  const { sound, load, open, dialog, music, field, apply, upload, urls, wave } = setup(t)
  await load(frame('anna', 'anna', 'second', 'Только ведущему'))
  open()
  assert.match(dialog.textContent, /Только ведущему/)
  const voice = field('voice')
  await upload()
  const confirm = apply(), track = music.src
  sound.update(frame('anna', 'owner', 'third'), true)
  assert.ok(dialog.open)
  assert.equal(apply(), undefined)
  assert.doesNotMatch(dialog.textContent, /Связист|Только ведущему|Реплика\.wav/)
  confirm.click()
  voice.files = [wave]
  voice.onchange()
  assert.equal(urls.size, 3)
  assert.equal(music.src, track)
  assert.equal(field('voice'), undefined)
})

test('Звук · смена ведущего не включает выключенный звук', async t => {
  const { sound, load, music } = setup(t)
  await load(frame('watch', 'gm', 'first'))
  sound.setLevels({ volume:0, muted:true })
  const track = music.src
  sound.update(frame('watch', 'anna', 'second', null, 4), true)
  assert.equal(music.src, track)
  assert.ok(music.paused && music.muted)
  assert.deepEqual(sound.getLevels(), { volume:0, muted:true })
})

test('Звук · скрытая вкладка обновляет права и продолжает фон с прежнего места', async t => {
  const { sound, load, open, dialog, music, speech, upload, apply, field } = setup(t)
  await load(frame('anna', 'anna', 'second'))
  sound.update(frame('anna', 'anna', 'second', 'Личная реплика', 3), true)
  open()
  assert.ok(!speech.paused && field('voice'))
  const reading = upload()
  music.currentTime = 0.075
  const track = music.src
  document.hidden = true
  document.events.visibilitychange()
  sound.update(frame('anna', 'lev', 'third', null, 3), true)
  await reading
  assert.ok(!apply() && !field('voice') && !speech.src)
  assert.doesNotMatch(dialog.textContent, /Личная реплика|Связист/)
  assert.equal(music.paused, true)
  document.hidden = false
  document.events.visibilitychange()
  assert.equal(music.src, track)
  assert.equal(music.currentTime, 0.075)
  assert.equal(music.paused, false)
  assert.equal(speech.paused, true)
})

test('Звук · отдельная запись остаётся при передаче, выход очищает и её', t => {
  const { sound, open, field, music, urls, wave } = setup(t)
  sound.update(frame('gm', 'gm', 'first'), true)
  open()
  const picker = field('common')
  picker.files = [Object.assign(wave, { name:'Берег.wav' })]
  picker.onchange()
  const track = music.src
  assert.ok(urls.has(track))
  sound.update(frame('owner', 'anna', 'second'), true)
  assert.equal(music.src, track)
  assert.equal(music.paused, false)
  window.events.pagehide()
  assert.ok(music.paused && !music.src)
  assert.equal(urls.size, 0)
})

test('Звук · смена партии, сборки, места и выход освобождают записи', async t => {
  const { sound, load, open, dialog, music, urls } = setup(t)
  for (const change of [
    s => { s.gmId = 'anna' }, // same GM, new session even with the same campaign title
    s => { s.view.name = 'Другой стол' },
    s => { s.view.scene = 'outpost' },
    s => { s.view.description = 'Другая редакция' },
    s => { s.view.revision = 0 },
    s => { s.view.buildId = 'other' },
    s => { s.endpoint.port++ },
    s => { s.endpoint.host = 'other' },
    s => { s.me = 'other' },
    s => { s.hostId = 'other' },
    s => { s.gmId = null },
    s => { s.practice = true },
    s => { s.connection = 'disconnected' },
    s => { s.connection = 'offline'; s.view = null },
  ]) {
    await load(frame('watch', 'anna', 'second'))
    open()
    const next = frame('watch', 'lev', 'third')
    change(next)
    sound.update(next, true)
    assert.equal(urls.size, 0, String(change))
    assert.ok(music.paused && !music.src && !dialog.open)
    sound.reset()
  }
  await load(frame('owner', 'owner', 'returned'))
  // When the owner already leads, closing the room need not rotate the session.
  sound.update({ connection:'local', view:frame('owner', 'owner', 'returned').view }, true)
  assert.equal(urls.size, 0)
})
