import test from 'node:test'
import assert from 'node:assert/strict'
import { mountSound } from '../desktop/sound.js'
import { packSound } from '../desktop/sound-set.js'
import { setImmediate as settled } from 'node:timers/promises'
import { silentWave } from '../desktop/smoke-audio.js'

// Only the DOM surface used by mountSound. No browser, mixer, room or files.
class Element {
  constructor(tag = 'body') { this.tag = tag }
  children = []
  get lastElementChild() { return this.children.at(-1) }
  querySelector(name) { return this.find(el => el.tag === name) }
  querySelectorAll(names) {
    return this.children.flatMap(child => child instanceof Element
      ? [...(names.split(',').includes(child.tag) ? [child] : []), ...child.querySelectorAll(names)] : [])
  }
  hasAttribute(name) { return name === 'data-sound-save' && 'soundSave' in this.dataset }
  dataset = {}
  events = {}
  append(...items) { this.children.push(...items) }
  before(item) { this.caption = item }
  replaceChildren(...items) { this.children = items }
  setAttribute() {}
  focus() {}
  click() { return this.onclick() }
  addEventListener(name, fn) { this.events[name] = fn }
  show() { this.open = true }
  showModal() { this.open = true }
  style = {}
  getBoundingClientRect() { return { top:0, bottom:32, right:384, height:32, width:64 } }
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
  const doc = Object.assign(new Element(), { body, hidden:false, createElement:tag => new Element(tag) })
  class SizeObserver { observe() {} disconnect() {} }
  const globals = { document: doc, window: new Element(), Audio: Player, ResizeObserver: SizeObserver }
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
  const wire = []
  let gate, blocked = false
  sound = mountSound(parent, { exchange: async (method, payload, session) => {
    wire.push({ method, payload, session })
    assert.equal(method, 'music.chunk')
    if (gate) await gate
    const data = silentWave(800)
    return { data, offset: data.length, done: true }
  } })
  const dialog = body.find(e => e.className === 'np-sound-dialog')
  const speaker = parent.find(e => e.id === 'np-sound')
  const system = parent.find(e => e.id === 'np-music')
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
    await settled()
  }
  function delay() {
    let finish
    gate = new Promise(resolve => { finish = resolve })
    return () => { gate = null; finish() }
  }
  function blockOnce() {
    const play = media[0].play.bind(media[0])
    media[0].play = async () => {
      if (blocked) return play()
      blocked = true
      throw new DOMException('Gesture required', 'NotAllowedError')
    }
  }
  return { sound, dialog, speaker, system, field, apply, upload, load, urls, wave, caption:parent.caption,
    music:media[0], speech:media[1], wire, doc, delay, blockOnce }
}

const clip = id => ({ id, mime: 'audio/wav', size: silentWave(800).length })
function frame(me, gmId, sessionId, line, revision = 2, mode = 'Travel') {
  const hostId = sessionId === 'first' ? 'gm' : 'owner'
  const entities = me === 'watch' ? {} : { ira:{ controlled:true, position:{ x:1, y:1 } } }
  if (line) entities.npc = { id:'npc', label:'Связист', greeting:{ field:'line', range:1 },
    fields:{ line }, position:{ x:2, y:1 } }
  const music = { stamp: 1, active: clip(mode === 'Travel' ? 'road' : 'common'), playing: true }
  if (line) music.voices = [{ ...clip('voice'), target:'npc' }]
  if (me === gmId) music.clips = [
    { ...clip('common'), key:'track', target:'', label:'Общий.wav' },
    { ...clip('road'), key:'track', target:'Travel', label:'Дорога.wav' },
    { ...clip('voice'), key:'voice', target:'npc', label:'Реплика.wav' },
  ]
  return { connection:me === hostId ? 'host' : 'client', me, hostId, gmId, extras: { music },
    endpoint:{ host:'localhost', port:1234 }, view:{
      sessionId, revision, role:me === gmId ? 'gm' : 'player', name:'Пристань', scene:'dock',
      mode:{ id:mode, label:mode }, modes:[{id:'Travel',label:'Путь'},{id:'Fight',label:'Бой'}], entities,
    } }
}

for (const seat of ['owner', 'anna', 'lev', 'watch']) {
  test('Звук · передача, повторная передача и возврат без паузы · ' + seat, async t => {
    const { sound, load, speaker, system, dialog, music, urls, wire } = setup(t)
    await load(frame(seat === 'owner' ? 'gm' : seat, 'gm', 'first'))
    sound.setLevels({ volume:67 })
    music.currentTime = 0.045
    const events = music.events.slice(), track = music.src
    speaker.click()
    for (const gm of ['anna', 'lev', 'owner']) {
      const next = frame(seat, gm, gm)
      await load(next)
      await load(structuredClone(next))
      assert.equal(dialog.open, true)
      assert.equal(dialog.dataset.panel, 'volume')
      assert.doesNotMatch(dialog.textContent, /\.wav|набор/)
      assert.equal(system.hidden, seat !== gm)
      assert.deepEqual(sound.getLevels(), { volume:67, muted:false })
      assert.equal(urls.size, 1)
      assert.equal(music.src, track)
      assert.equal(music.paused, false)
      assert.equal(music.currentTime, 0.045)
      assert.deepEqual(music.events, events)
    }
    assert.equal(wire.length, 1)
    await load(frame(seat, 'owner', 'owner', null, 3, 'Fight'))
    assert.notEqual(music.src, track)
    assert.ok(urls.has(music.src) && !urls.has(track))
    assert.equal(music.paused, false)
    assert.equal(wire.length, 2)
  })
}

test('Слышимая реплика продолжается, закрытая исчезает вместе с подписью', async t => {
  const { load, system, dialog, music, speech, caption } = setup(t)
  await load(frame('anna', 'gm', 'first'))
  await load(frame('anna', 'gm', 'first', 'Осторожно', 3))
  const events = speech.events.slice()
  speech.currentTime = 0.025
  await load(frame('anna', 'anna', 'second', 'Осторожно', 3))
  assert.equal(speech.paused, false)
  assert.equal(speech.currentTime, 0.025)
  assert.deepEqual(speech.events, events)
  assert.ok(caption.textContent.includes('Осторожно'))
  await load(frame('anna', 'lev', 'third', null, 3))
  assert.ok(speech.paused && !speech.src)
  assert.ok(caption.hidden && !caption.textContent && !caption.dataset.speaker)
  assert.equal(music.paused, false)
  system.click()
  assert.ok(system.hidden && !dialog.open)
  assert.doesNotMatch(dialog.textContent, /Связист|Осторожно|Реплика\.wav/)
  await load(frame('anna', 'lev', 'third', 'Новая реплика', 4))
  assert.equal(speech.paused, false)
  assert.ok(caption.textContent.includes('Новая реплика'))
})

test('Один ID собеседника не переносит другую реплику в новую роль', async t => {
  const { load, dialog, speech, caption } = setup(t)
  await load(frame('anna', 'anna', 'second'))
  await load(frame('anna', 'anna', 'second', 'Пароль ведущего', 3))
  const plays = () => speech.events.filter(event => event === 'play').length
  assert.equal(plays(), 1)
  await load(frame('anna', 'owner', 'third', 'Добро пожаловать', 4))
  assert.ok(caption.hidden && !caption.textContent && !speech.src)
  assert.equal(plays(), 1)
  await load(frame('anna', 'owner', 'third', 'Новая реплика', 5))
  caption.click()
  assert.match(dialog.textContent, /Новая реплика/)
  assert.doesNotMatch(dialog.textContent, /Пароль ведущего|Реплика\.wav/)
})

test('Старые строки, выбор записи и неподтверждённый набор не переживают понижение роли', async t => {
  const { load, system, dialog, music, field, apply, upload, urls, wave, wire } = setup(t)
  await load(frame('anna', 'anna', 'second', 'Только ведущему'))
  system.click()
  assert.match(dialog.textContent, /Только ведущему/)
  const voice = field('voice')
  await upload()
  const confirm = apply(), track = music.src
  assert.ok(confirm)
  await load(frame('anna', 'owner', 'third'))
  assert.ok(!dialog.open && system.hidden)
  assert.equal(apply(), undefined)
  assert.doesNotMatch(dialog.textContent, /Связист|Только ведущему|Реплика\.wav|Дорога\.wav/)
  confirm.click()
  voice.files = [wave]
  voice.onchange()
  assert.ok(wire.every(item => item.method === 'music.chunk'))
  assert.equal(urls.size, 1)
  assert.equal(music.src, track)
  assert.equal(field('voice'), undefined)
})

test('Смена ведущего не включает выключенный звук. Предпросмотр уровня не меняет предпочтения', async t => {
  const { sound, load, music, speaker } = setup(t)
  await load(frame('watch', 'gm', 'first'))
  const saved = []
  sound.onLevels(value => saved.push(value))
  sound.setLevels({ volume: 70 }, { preview: true })
  assert.equal(music.volume, 0.7)
  assert.deepEqual(saved, [])
  sound.setLevels({ volume:0, muted:true })
  const track = music.src
  await load(frame('watch', 'anna', 'second', null, 4))
  assert.equal(music.src, track)
  assert.ok(music.paused && music.muted)
  assert.equal(speaker.dataset.quiet, 'true')
  assert.deepEqual(saved, [{ volume:0, muted:true }])
  assert.deepEqual(sound.getLevels(), saved[0])
})

test('Скрытая вкладка обновляет права и продолжает музыку с прежнего места', async t => {
  const { sound, load, system, dialog, music, speech, upload, apply, field } = setup(t)
  await load(frame('anna', 'anna', 'second'))
  await load(frame('anna', 'anna', 'second', 'Личная реплика', 3))
  system.click()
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

test('Запрос до отзыва доступа не возвращает запись после смены роли и выхода', async t => {
  const { sound, load, music, urls, delay, wire } = setup(t)
  const finish = delay()
  await load(frame('gm', 'gm', 'first'))
  assert.equal(wire.length, 1)
  const next = frame('owner', 'anna', 'second')
  next.extras.music.active = null
  sound.update(next, true)
  finish()
  await settled()
  assert.equal(urls.size, 0)
  assert.ok(music.paused && !music.src)
  await load(frame('owner', 'anna', 'second'))
  assert.equal(urls.size, 1)
  window.events.pagehide()
  assert.ok(music.paused && !music.src)
  assert.equal(urls.size, 0)
})

test('Назначение во время получения музыки заменяет запрос. Готовая запись играет без перерыва', async t => {
  const { load, music, urls, delay, wire } = setup(t)
  const finish = delay()
  await load(frame('watch', 'gm', 'first'))
  const next = frame('watch', 'gm', 'first', null, 3)
  next.view.entities.ira = { id: 'ira', assigned: true, controlled: true }
  await load(next)
  assert.equal(wire.length, 2)
  next.view.revision++
  await load(next)
  assert.equal(wire.length, 2)
  finish()
  await settled()
  assert.equal(urls.size, 1)
  assert.ok(music.src && !music.paused)
  const same = music.src
  music.currentTime = 0.05
  await load(frame('watch', 'gm', 'first', null, 5))
  assert.equal(music.src, same)
  assert.equal(music.currentTime, 0.05)
  assert.equal(wire.length, 2)
})

test('Переход в другой стол, обрыв и отсутствие представления освобождают прежние записи', async t => {
  const { sound, load, system, dialog, music, urls } = setup(t)
  for (const next of [
    { connection: 'disconnected' }, { connection: 'offline', view: null },
    { connection: 'local', view: { ...frame('anna', 'anna', 'next').view, name: 'Пустой стол' } },
    { ...frame('anna', 'lev', 'third'), extras: null },
    { ...frame('anna', 'lev', 'third'), practice: true, extras: null },
  ]) {
    await load(frame('anna', 'anna', 'second'))
    system.click()
    assert.ok(dialog.open)
    await load(next)
    assert.equal(urls.size, 0)
    assert.ok(music.paused && !music.src && !dialog.open)
    sound.reset()
  }
})

test('Статус раньше показа Runner · первая реплика читается один раз при открытии', async t => {
  const { sound, load, caption, speech } = setup(t)
  const start = frame('anna', 'owner', 'first', 'Приветствие')
  sound.update(start, false)
  assert.equal(caption.hidden, true)
  await load(start)
  assert.match(caption.textContent, /Приветствие/)
  assert.equal(speech.paused, false)
  sound.update(start, false)
  await load(start)
  assert.equal(caption.hidden, true)
  assert.equal(speech.events.filter(event => event === 'play').length, 1)
})

test('Отказ автовоспроизведения снимается настоящим обработчиком жеста без повторной загрузки', async t => {
  const { blockOnce, doc, load, speaker, music, wire } = setup(t)
  blockOnce()
  await load(frame('watch', 'gm', 'first'))
  assert.equal(speaker.dataset.blocked, 'true')
  assert.equal(music.paused, true)
  doc.events.pointerdown()
  await settled()
  assert.equal(music.paused, false)
  assert.equal(speaker.dataset.blocked, 'false')
  assert.equal(wire.length, 1)
})
