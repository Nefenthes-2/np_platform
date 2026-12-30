import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setTimeout as pause } from 'node:timers/promises'
import { createRunnerService } from '../packages/runner/index.js'
import { silentWave } from './smoke-audio.js'
import { tableSamples } from './table-samples.js'

const q = JSON.stringify
const cell = (x, y) => '[data-cell="' + x + ',' + y + '"]'
const tool = (id, value) => '[data-world="' + id + '"]' + (value ? '[data-id="' + value + '"]' : '')
const file = id => '[data-import="' + id + '"]'
const target = selector => 'document.querySelector(' + q(selector) + ')'
const command = id => '[data-runner="' + id + '"]'

export async function tableTutorial({ home, at, frames, testPath }) {
  assert.ok(process.argv.includes('--smoke-platform-table') && process.argv.includes('--smoke'))
  const { app } = await import('electron')
  assert.equal(app.getPath('userData'), testPath)
  for (const id of ['runner','new','local','blank']) await home.click('[data-action=' + id + ']')
  const { js, until, click, point, invoke } = await at('runner')
  const runner = frames.get('runner').web
  const files = tableSamples()
  const ready = selector => until(target(selector) + '?.getClientRects().length', selector)
  const world = () => js('np.status().then(s=>s.view)')
  const password = randomUUID()
  const show = async (id, ...selectors) => {
    await js('document.querySelector(".rn-toast:not([hidden]) button")?.click()')
    const visible = await js('document.body.innerText')
    assert.ok(!visible.includes(password) && !visible.includes('127.0.0.1') && !visible.includes('file:///'))
    await point('t95-' + id, ...selectors)
  }
  async function mouse(type, selector, extra = {}) {
    const rect = await js(target(selector) + '.getBoundingClientRect().toJSON()')
    runner.sendInputEvent({ type, x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2), ...extra })
    await pause(65)
  }
  async function stroke(start, end = start) {
    const revision = (await world()).revision
    await mouse('mouseMove', start)
    await mouse('mouseDown', start, { button: 'left', clickCount: 1 })
    if (end !== start) await mouse('mouseMove', end, { modifiers: ['leftButtonDown'] })
    await mouse('mouseUp', end, { button: 'left', clickCount: 1 })
    runner.sendInputEvent({ type: 'mouseMove', x: 2, y: 1 })
    await until('(await np.status()).view.revision > ' + revision, 'Штрих по карте')
  }
  async function attach(selector, { name, bytes }, type = '', drop = false) {
    // Fixture injection is local to this isolated renderer. Actual imports
    // use exactly the same binary file and IPC protocol as a user selection.
    await js(`(() => {
      const field = ${target(selector)}
      const data = new DataTransfer()
      const raw = Uint8Array.from(atob('${bytes.toString('base64')}'), ch => ch.charCodeAt(0))
      data.items.add(new File([raw], ${q(name)}, { type:${q(type)} }))
      if (${drop}) {
        const r = field.getBoundingClientRect()
        for (const event of ['dragover','drop']) field.dispatchEvent(new DragEvent(event, {
          bubbles:true, cancelable:true, dataTransfer:data, clientX:r.x+r.width/2, clientY:r.y+r.height/2 }))
      } else {
        field.files = data.files
        field.dispatchEvent(new Event('change', { bubbles:true }))
      }
    })()`)
  }
  async function apply(shot) {
    const before = (await world()).sessionId
    await click(file('preview'))
    if (shot) await show(shot, file('back'), file('apply'))
    await click(file('apply'))
    await until('!document.querySelector("dialog.rn-import") && (await np.status()).view.sessionId !== ' + q(before))
  }

  await click('[data-blank-source=open]')
  await js('document.querySelector("[data-blank=map]:not(:checked)")?.click()')
  await show('open', '[data-blank-source=open]', '[data-blank=map]', '[data-blank=create]')
  await click('[data-blank=create]')
  await ready(tool('add'))
  const spot = cell(12, 8)
  await show('board', tool('pointer'), tool('add'), spot)
  await mouse('mouseMove', spot)
  await mouse('mouseDown', spot, { button: 'right', clickCount: 1 })
  await mouse('mouseUp', spot, { button: 'right', clickCount: 1 })
  await show('menu', '[data-context-add]', '[data-context-mark]', '[data-context-import]')
  await click('[data-context-add]')
  const fighter = '[data-context-source="template:fighter"]'
  await show('choice', '[data-context-source=""]', fighter)
  await click(fighter)
  await until('(await np.status()).view.entities.empty_0?.position?.x === 12')
  await click(tool('add'))
  const pin = tool('pin-source', 'template:fighter')
  await ready(pin)
  await js(target(pin) + '.scrollIntoView({block:"center"})')
  await click(pin)
  await show('pin', tool('blank'), pin, tool('collapse'))
  await click(tool('collapse'))
  await click(tool('settings'))
  await show('tools', tool('show-tool', 'paint'), tool('move-up', 'paint'), tool('collapse'))
  await click(tool('collapse'))
  await click(tool('paint'))
  await click(tool('material', 'x'))
  await click(tool('pin-brush'))
  await show('wall', tool('material', 'x'), tool('pin-brush'), tool('price-settings'), tool('arm'))
  await click(tool('arm'))
  await stroke(cell(10, 5))
  assert.equal((await world()).map.tiles[5][10], 0)
  await click(tool('pointer'))
  await click(tool('shapes'))
  await click(tool('shape', 'rect'))
  await click(tool('material', 'h'))
  await show('rect', tool('shape', 'rect'), tool('material', 'h'), tool('arm'))
  await click(tool('arm'))
  await show('corners', cell(14, 6), cell(18, 10))
  await stroke(cell(14, 6), cell(18, 10))
  assert.equal((await world()).map.tiles.flat().filter(x => x === 2).length, 16)
  await click(tool('pointer'))
  await click(tool('pieces'))
  await click(tool('visibility-cells'))
  await click(tool('fog', 'hide'))
  await show('fog', tool('visibility-cells'), tool('fog', 'hide'), tool('arm'))
  await click(tool('arm'))
  await stroke(cell(16, 8))
  await until(target(cell(16, 8)) + '.dataset.visibility === "hide"')
  await click(tool('pointer'))
  await show('undo', cell(16, 8), tool('undo'))
  await click(tool('undo'))
  await until('!' + target(cell(16, 8)) + '.dataset.visibility')
  await click(tool('draw'))
  await show('draw', tool('drawing', 'arrow'), tool('drawing', 'mark'), tool('pointer'))
  await click(tool('pointer'))

  await show('import', command('import'), cell(9, 8), tool('stamp'))
  await click(command('import'))
  await show('files', file('actor'), file('item'), file('image'), file('pack'))
  await click(file('cancel'))
  await attach(cell(9, 8), files.traveller, '', true)
  await ready(file('preview'))
  await show('actor', file('label'), file('participant'), file('place'), file('preview'))
  await apply('check')
  assert.equal((await world()).entities.lea.position.x, 9)
  await attach(tool('stamp'), files.torches, '', true)
  await ready(file('preview'))
  assert.ok(await js(target(file('template')) + '.checked'))
  await show('template', file('template'), file('preview'))
  await apply()
  await click(command('import'))
  await attach(file('file'), files.coast, 'application/json')
  await show('map', file('replace'), file('preview'))
  await click(file('replace'))
  await apply()
  await click(command('import'))
  await attach(file('file'), files.shore)
  await show('pack', file('entry'), file('preview'))
  await apply()
  assert.ok((await world()).entities.cache)
  const art = await readFile(new URL('../examples/art/tidegate-river.png', import.meta.url))
  await attach(cell(4, 5), { name: 'Река.png', bytes: art }, 'image/png', true)
  await show('image', file('image-mode'), file('preview'))
  await apply()
  await until('(await np.status()).view.map.background')
  await pause(550)
  await show('shore', command('import'), command('players'))

  const peer = createRunnerService()
  try {
    const { endpoint } = await invoke('host', { host: '127.0.0.1', port: 0, name: 'Вера', password })
    await peer.join({ ...endpoint, name: 'Марк', password })
    await until('(await np.status()).members.some(row=>row.online && row.name === "Марк")')
    await click(command('players'))
    await show('players', '.rn-player-row:last-child', command('playersRoom'))
    await click(command('playersRoom'))
    const player = '[data-assign="lea"] select'
    await ready(player)
    await js(target(player) + '.value = ' + q(peer.status().me))
    await click('[data-assign="lea"] button[type=submit]')
    await until('(await np.status()).view.assignments.lea === ' + q(peer.status().me))
    await click('.rn-room .rn-dialog-title button')
    const name = '[data-actor="lea"] .rn-you'
    await until(target(name) + '?.textContent === "Марк"')
    await show('nickname', name, command('players'))
    await click(command('players'))
    await show('sheet', '[data-character="lea"]', '.rn-players .rn-dialog-title button')
    await click('.rn-players .rn-dialog-title button')
    await show('music', '#np-sound', '#np-music')
    await click('#np-sound')
    await ready('.np-volume-bar')
    await show('level', '[data-sound-level=volume]', '[data-sound-level=muted]', '#np-sound')
    await click('#np-sound')
    await until('!document.querySelector(".np-sound-dialog[open]")')
    await click('#np-music')
    const choose = id => '[data-sound-row=track][data-target="' + id + '"] [data-sound-choose]'
    await show('modes', choose(''), choose('Travel'), choose('Fight'))
    for (const [selector, name, size] of [['[data-sound=common]', 'Берег.wav', 3600],
      ['[data-sound=track][data-mode=Fight]', 'Тревога.wav', 4800]]) {
      await attach(selector, { name, bytes: silentWave(size) }, 'audio/wav')
      await until('(await np.status()).extras.music?.clips.some(c=>c.label === ' + q(name) + ')')
    }
    await ready('[data-sound-playback]')
    await show('pause', '[data-sound-playback]', '[data-sound-save]')
    await click('[data-sound-playback]')
    await until('(await np.status()).extras.music.playing === false')
    await click('.np-sound-dialog header button')
    assert.equal((await world()).mode.id, 'Travel')
  } finally {
    peer.close()
    if ((await invoke('status')).connection === 'host') await invoke('leave')
  }
}
