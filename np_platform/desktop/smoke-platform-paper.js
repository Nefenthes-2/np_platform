// Capture the real NP Platform pane. Host and all three seats live only in this smoke run.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { createRunnerService } from '../packages/runner/index.js'
import { home } from './protocol.js'

const tool = key => '[data-paper="' + key + '"]'
const tab = key => '[data-paper-page="' + key + '"]'
const member = id => '[data-paper-member="' + id + '"]'
const blue = 'dialog[data-paper=window] [data-color="#2352ab"]', red = 'dialog[data-paper=window] [data-color="#b53831"]'
const item = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
const page = (id, name = 'common', members = []) => ({ kind: 'paper', paperId: id, page: name, members })

// One participant sketches two islands and marks the ends of the crossing.
// Every line goes through the normal TLS endpoint with that person's identity.
async function islands(guest, sheet) {
  const green = '#176754', charcoal = '#293637', gold = '#b77712'
  const draw = async (color, size, points) => {
    const current = await guest.check(sheet)
    assert.ok(current.ok)
    const result = await guest.dispatch({ ...sheet, op: 'add', version: current.sheet.version,
      line: { color, size, points: points.flat() } })
    assert.ok(result.ok, result.message)
  }
  await draw(green, 6, [[88,305],[96,278],[122,264],[137,228],[183,220],[216,180],[242,185],
    [274,171],[310,185],[320,210],[344,246],[373,256],[386,292],[381,316],[402,341],
    [387,367],[345,376],[310,415],[275,415],[258,456],[224,460],[199,441],[150,440],
    [127,410],[134,381],[109,362],[86,345],[88,305]])
  await draw(green, 6, [[659,245],[684,221],[709,228],[746,188],[776,172],[835,196],[860,236],
    [892,241],[927,287],[930,345],[903,373],[875,383],[847,432],[774,422],[727,455],
    [704,403],[661,390],[655,368],[624,350],[640,310],[631,276],[659,245]])
  await draw(charcoal, 5, [[147,297],[189,246],[211,277],[241,228],[298,298],[147,297]])
  await draw(charcoal, 4, [[226,253],[239,264],[251,249]])
  await draw(charcoal, 5, [[740,311],[773,272],[810,311],[810,356],[741,356],[740,311],[810,311]])
  await draw(charcoal, 4, [[765,355],[765,331],[783,331],[783,356]])
  await draw(charcoal, 4, [[773,272],[773,225],[814,239],[773,248]])
  for (const [x, y] of [[181,356],[235,378],[853,309]]) {
    await draw(green, 5, [[x,y+21],[x,y+4],[x-18,y+4],[x,y-32],[x+18,y+4],[x,y+4]])
  }
  for (const [x, y] of [[480,204],[466,435],[366,479],[529,156]]) {
    await draw('#2352ab', 4, [[x-31,y+4],[x-16,y-5],[x,y+4],[x+16,y-5],[x+31,y+4]])
  }
  for (const [x, y] of [[351,334],[680,317]]) {
    const ring = Array.from({ length: 25 }, (_, i) => [
      x + Math.round(14 * Math.cos(i * Math.PI / 12)), y + Math.round(14 * Math.sin(i * Math.PI / 12)),
    ])
    await draw(gold, 7, ring)
  }
  return (await guest.check(sheet)).sheet.lines
}

export async function paperTutorial(table, testPath) {
  assert.ok(process.argv.includes('--smoke-platform-paper') && process.argv.includes('--smoke'))
  const { app, webContents } = await import('electron')
  assert.equal(app.getPath('userData'), testPath)
  const frames = webContents.getAllWebContents().filter(frame => frame.getURL() === home)
  assert.equal(frames.length, 1)
  const [runner] = frames
  const { js, until, click, invoke } = table
  const snapshot = () => invoke('status')
  const before = await snapshot()
  assert.equal(before.connection, 'local')
  assert.equal(before.view.role, 'gm')
  const rect = selector => js(item(selector) + '.getBoundingClientRect().toJSON()')
  function ready(kind, n) {
    return until(item(tool('window')) + '?.dataset.page===' + JSON.stringify(kind) +
      ' && document.querySelector("canvas[data-paper=canvas][data-ready=true][aria-busy=false]") && ' +
      item(tool('count')) + '.textContent.endsWith("· ' + n + '")', 'Лист ' + kind + ', штрихов ' + n)
  }
  const peers = []
  const password = randomUUID()
  async function point(id, ...selectors) {
    const visible = await js('document.body.innerText')
    assert.ok(!visible.includes(password) && !visible.includes('127.0.0.1') && !visible.includes('file:///'))
    await table.point('ps9-' + id, ...selectors)
  }
  async function swipe(points) {
    const mouse = (type, [x, y], extra = {}) => runner.sendInputEvent({ type,
      x: Math.round(x), y: Math.round(y), ...extra })
    mouse('mouseMove', points[0])
    mouse('mouseDown', points[0], { button: 'left', clickCount: 1 })
    for (const p of points.slice(1)) {
      mouse('mouseMove', p, { modifiers: ['leftButtonDown'] })
      await pause(9)
    }
    mouse('mouseUp', points.at(-1), { button: 'left', clickCount: 1 })
    mouse('mouseMove', [12, 12])
  }
  async function paint(points) {
    const r = await rect(tool('canvas'))
    await swipe(points.map(([x, y]) => [r.x + x * r.width / 1024, r.y + y * r.height / 640]))
  }

  try {
    const { endpoint, paper, me } = await invoke('host', {
      host: '127.0.0.1', port: 0, name: 'Вера', password,
    })
    assert.equal(endpoint.host, '127.0.0.1')
    for (const name of ['Лея', 'Марк', 'Соня']) {
      const guest = createRunnerService()
      peers.push(guest)
      await guest.join({ ...endpoint, name, password })
    }
    const [lea, mark, sonya] = peers, first = lea.status().me, second = mark.status().me
    const common = page(paper.id)
    const sketch = await islands(lea, common)
    const drawing = () => invoke('check', common).then(r => r.sheet.lines)
    await until('(await np.status()).paper.pages.some(p => p.page==="common" && p.count===' + sketch.length + ')')
    await point('open', '[data-quick=paper]')
    await click('[data-quick=paper]')
    await ready('common', sketch.length)
    await point('route', blue, tool('size'), tool('canvas'))
    await click(blue)
    await js('(() => { const el=' + item(tool('size')) +
      '; el.value="9"; el.dispatchEvent(new Event("input",{bubbles:true})) })()')
    await paint([[351,334],[368,325],[394,306],[420,299],[439,301],[461,310],[482,328],
      [505,347],[529,357],[558,360],[580,353],[596,338],[616,321],[633,311],[652,310],[680,317]])
    await ready('common', sketch.length + 1)
    const own = (await drawing()).at(-1)
    assert.equal(own.owner, me)
    assert.equal(own.color, '#2352ab')
    assert.equal(own.size, 9)
    assert.ok(own.points.length > 10)

    await point('window', tool('grip') + ' h3', tool('fit'))
    const header = await rect(tool('grip')), previous = await rect(tool('window'))
    await swipe([[header.x + 82, header.y + 16], [header.x + 117, header.y + 20], [header.x + 159, header.y + 25]])
    await until(item(tool('window')) + '.getBoundingClientRect().left > ' + (previous.left + 40), 'Окно сдвинулось')
    await click(tool('fit'))
    await until(item(tool('window')) + '.getBoundingClientRect().width > ' + previous.width)
    await click(tool('fit'))
    await until(item(tool('window')) + '.getBoundingClientRect().width === ' + previous.width)
    await point('erase', tool('erase'), tool('canvas'))
    await click(tool('erase'))
    await paint([[490,270],[490,380]])
    await ready('common', sketch.length)
    assert.deepEqual(await drawing(), sketch)
    await point('undo', tool('undo'))
    await click(tool('undo'))
    await ready('common', sketch.length + 1)
    assert.deepEqual((await drawing()).at(-1), own)
    await point('clear', tool('clear'))
    await click(tool('clear'))
    await click(tool('confirm'))
    await ready('common', sketch.length)
    assert.deepEqual(await drawing(), sketch)
    await point('private', tab('personal'))
    await click(tab('personal'))
    await ready('personal', 0)
    await point('cross', red, tool('canvas'))
    await click(red)
    await paint([[407,216],[447,249],[485,294],[524,330],[574,387],[609,417]])
    await ready('personal', 1)
    await paint([[610,224],[574,255],[518,308],[470,350],[433,391],[407,423]])
    await ready('personal', 2)
    const personal = page(paper.id, 'personal')
    assert.equal((await invoke('check', personal)).sheet.lines.length, 2)
    for (const guest of peers) assert.deepEqual((await guest.check(personal)).sheet.lines, [])

    await point('group', tab('group'))
    await click(tab('group'))
    await click(member(first))
    await click(member(second))
    await point('invite', member(first), member(second), tool('applyMembers'))
    await click(tool('applyMembers'))
    await ready('group', 0)
    const group = page(paper.id, 'group', [second, first, me])
    assert.equal((await sonya.check(group)).code, 'FORBIDDEN')
    const result = await mark.dispatch({ ...group, version: 0, op: 'add',
      line: { color: '#2352ab', size: 10, points: [301,329,422,310,558,321,710,315,616,245,710,315,625,393] } })
    assert.ok(result.ok)
    await ready('group', 1)
    assert.equal((await lea.check(group)).sheet.lines[0].owner, second)
    await point('return', tool('audience'), tab('group'))
    await click(tab('group'))
    await point('again', tool('conversation'))
    await click(tool('conversation'))
    await ready('group', 1)
    assert.equal((await invoke('check', group)).sheet.lines[0].owner, second)
    await click(tool('close'))
    await until('!document.querySelector("dialog[data-paper=window]")')
    assert.equal((await snapshot()).view.revision, before.view.revision)
  } finally {
    for (const peer of peers) peer.close()
    if ((await snapshot()).connection === 'host') await invoke('leave')
  }
}
