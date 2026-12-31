import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { guidePoints, ui } from './smoke.js'

// Exercise actual preloads, per-frame IPC, hidden editors, game and local profile.
// Only native file dialogs are redirected to the isolated --smoke directory.
export async function smokePlatform({ win, menu, frames, current, guide, issues, testPath }) {
  const at = async target => {
    const start = Date.now()
    const frame = () => target === 'home' ? menu : frames.get(target)
    while (!frame() || current() !== frame()) {
      if (Date.now() - start > 10000 || issues.length)
        throw Error('Expected ' + target + ': ' + issues.join(' / ') + '\n' +
          await current().web.executeJavaScript('document.body.innerText.slice(-650)'))
      await pause(40)
    }
    const screen = ui({ webContents: frame().web, close: () => win.close() }, testPath, issues)
    await screen.until("document.body.dataset.ready === 'true'")
    if (target !== 'home') {
      const expected = target === 'maker' ? 'Maker' : 'Runner'
      assert.equal(await screen.js('document.querySelector(".np-brand[data-quick=np] span").textContent'), expected)
      assert.ok((await screen.js('document.querySelector(".np-brand").getAttribute("aria-label")')).startsWith(expected))
    }
    // On Windows an offscreen child can include the non-client area of
    // its parent. Render the same content rectangle as the visible window.
    if (frame().view && !await screen.js('innerWidth === 1366 && innerHeight === 768')) {
      frame().web.enableDeviceEmulation({ screenPosition: 'desktop',
        screenSize: { width: 1366, height: 768 }, viewSize: { width: 1366, height: 768 },
        viewPosition: { x: 0, y: 0 }, deviceScaleFactor: 1, scale: 1 })
      await pause(180)
    }
    console.log('NP platform test · ' + target)
    assert.ok(await screen.js('innerWidth === 1366 && innerHeight === 768'))
    const capture = async key => {
      if (target === 'home') return homeShot(key)
      const web = frame().web
      await pause(250)
      await screen.js('document.fonts.ready.then(() => true)')
      web.invalidate()
      const image = await web.capturePage({ x: 0, y: 0, width: 1366, height: 768 }, { stayHidden: true, stayAwake: true })
      assert.ok(!image.isEmpty(), key + ' capture is empty')
      assert.deepEqual(image.getSize(), { width: 1366, height: 768 }, key)
      await writeFile(join(testPath, key + '.png'), image.toPNG())
    }
    const homeShot = screen.shot
    screen.shot = async key => {
      console.log('NP platform test · ' + key)
      let timer
      try {
        await Promise.race([capture(key), new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('Timed out waiting for ' + key)), 6000)
        })])
      } finally { clearTimeout(timer) }
    }
    screen.point = guidePoints(screen, testPath)
    return screen
  }
  async function pressEscape() {
    const { web } = current()
    web.focus()
    web.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
    web.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
    await pause(120)
  }
  async function selectedEscape(screen, selector) {
    await screen.until(selector, 'Выбор на карте')
    await screen.click('[data-quick=full]')
    await screen.until('document.querySelector("[data-quick=full]").getAttribute("aria-pressed") === "true"')
    await pause(200)
    await pressEscape()
    await screen.until('!(' + selector + ')', 'Первое нажатие снимает выделение')
    assert.ok(win.isFullScreen())
    await pressEscape()
    await screen.until('document.querySelector("[data-quick=full]").getAttribute("aria-pressed") === "false"',
      'Второе нажатие закрывает полный экран', 4500)
    assert.equal(win.isFullScreen(), false)
    win.setContentSize(1366, 768)
  }
  win.setContentSize(1366, 768)
  const home = await at('home')
  assert.equal(await home.js('typeof window.np'), 'undefined')
  await home.point('np9-start', '[data-action=maker]', '[data-action=runner]', '[data-action=settings]')
  await home.click('#language')
  await home.point('np9-language', '#language', '#languages button[lang="en"]')
  await home.click('#language')
  await home.point('np9-layout', '#classic', '#full', '#guides')
  if (process.argv.includes('--smoke-fullscreen')) {
    win.setSkipTaskbar(true)
    win.setOpacity(0)
    await home.click('#full')
    await home.until('(await npMenu.state()).full && document.getElementById("full").getAttribute("aria-pressed") === "true"',
      'Вход в полный экран', 4500)
    const web = win.webContents
    await pause(150)
    web.focus()
    web.sendInputEvent({ type: 'keyDown', keyCode: 'F11' })
    web.sendInputEvent({ type: 'keyUp', keyCode: 'F11' })
    await home.until('!(await npMenu.state()).full && document.getElementById("full").getAttribute("aria-pressed") === "false"',
      'Возврат через F11', 4500)
    assert.equal(win.isFullScreen(), false)
    await home.click('#full')
    await home.until('(await npMenu.state()).full')
    await pause(200)
    await home.click('#language')
    await pressEscape()
    await home.until('document.getElementById("languages").hidden')
    assert.ok(win.isFullScreen())
    await pressEscape()
    await home.until('!(await npMenu.state()).full', 'Выход из полного экрана на главной', 4500)
    win.setContentSize(1366, 768)
    console.log('NP Platform · fullscreen passed')
  }
  if (process.argv.includes('--smoke-platform-table')) {
    const { tableTutorial } = await import('./smoke-platform-table.js')
    await tableTutorial({ home, at, frames, testPath })
    assert.deepEqual(issues, [])
    console.log('NP Platform · placement, palette, imports, players and shared music passed')
    return
  }
  if (process.argv.includes('--smoke-platform-network')) {
    const { networkTour } = await import('./smoke-platform-tour.js')
    await networkTour({ home, at, frames, win })
    assert.deepEqual(issues, [])
    console.log('NP Platform · network passed')
    return
  }
  await home.click('[data-action=maker]')
  const maker = await at('maker')
  await maker.until('document.querySelector("body.np-compact")')
  assert.equal(await maker.js('typeof np.join + typeof window.npMenu'), 'undefinedundefined')
  await maker.click('[data-operation=edit]')
  await maker.until('document.body.dataset.section === "maker"')
  await maker.point('np9-maker', '[data-quick=entity]', '[data-quick=save]', '[data-quick=np]')
  const makerExercises = {
    gestures: () => import('./smoke-platform-gestures.js'),
    inspector: () => import('./smoke-platform-inspector.js'),
    editors: () => import('./smoke-platform-editors.js'),
    fragments: () => import('./smoke-platform-fragments.js'),
    calibration: () => import('./smoke-platform-calibration.js'),
    zones: () => import('./smoke-platform-zones.js'),
    graph: () => import('./smoke-platform-graph.js'),
  }
  for (const [name, load] of Object.entries(makerExercises)) {
    if (!process.argv.includes('--smoke-platform-' + name)) continue
    const exercise = (await load())[name + 'Tutorial']
    await exercise({ maker, home, at, frames, testPath, win })
    assert.deepEqual(issues, [])
    console.log('NP Platform · Maker ' + name + ' tutorial passed')
    return
  }
  if (process.argv.includes('--smoke-platform-maker')) {
    const { makerTutorial } = await import('./smoke-platform-maker.js')
    await makerTutorial(maker, testPath)
    assert.deepEqual(issues, [])
    console.log('NP Platform · Maker tutorial passed')
    return
  }
  if (process.argv.includes('--smoke-fullscreen')) {
    await maker.click('[data-maker=map]')
    await selectedEscape(maker, 'document.querySelector(".mk-inspector .mk-hero")')
  }
  const project = await maker.js('document.title')
  await maker.click('[data-quick=np]')
  await at('home')
  await home.until('document.querySelector("[data-action=maker] small")')
  await home.click('[data-action=runner]')
  await home.click('[data-action=new]')
  await home.click('[data-action=local]')
  await home.click('[data-action=example]')
  const table = await at('runner')
  assert.equal(await table.js('typeof np.saveDraft + typeof window.npMenu'), 'undefinedundefined')
  await table.click('[data-operation=play]')
  await table.until('document.body.dataset.section === "runner"')
  const id = await table.js('np.status().then(s => s.view.sessionId)')
  await table.point('np9-runner', '[data-quick=workshop]', '[data-quick=paper]', '[data-quick=np]')
  if (process.argv.includes('--smoke-platform-access')) {
    const { accessTutorial } = await import('./smoke-platform-access.js')
    await accessTutorial({ win, home, table, maker, at, frames, testPath })
    assert.deepEqual(issues, [])
    console.log('NP Platform · Access tutorial passed')
    return
  }
  if (process.argv.includes('--smoke-platform-paper')) {
    const { paperTutorial } = await import('./smoke-platform-paper.js')
    await paperTutorial(table, testPath)
    assert.deepEqual(issues, [])
    console.log('NP Platform · Paper tutorial passed')
    return
  }
  if (process.argv.includes('--smoke-fullscreen'))
    await selectedEscape(table, 'document.querySelector(".rn-sheet").dataset.actorId')
  await table.click('[data-quick=paper]')
  await table.until('document.querySelector("dialog[data-paper=window][open]")')
  await table.shot('paper-in-platform')
  await table.click('[data-paper=close]')
  await table.click('[data-quick=np]')
  await at('home')
  await home.until('document.querySelector("[data-action=runner] small")')
  await home.point('np9-recent', '#play', '#edit', '#minimize')
  await home.click('[data-action=maker]')
  await at('maker')
  await maker.until('document.body.dataset.section === "maker"')
  assert.equal(await maker.js('document.title'), project)
  await maker.click('[data-quick=np]')
  await at('home')
  await home.click('#classic')
  await at('maker')
  await maker.until('document.body.classList.contains("np-classic")')
  await maker.click('[data-quick=classic]')
  await at('runner')
  await table.until('document.body.classList.contains("np-classic")')
  assert.equal(await table.js('np.status().then(s => s.view.sessionId)'), id)
  await table.point('np9-classic', '[data-quick=classic]', '[data-quick=new-menu]')
  await table.click('[data-quick=new-menu]')
  await at('home')
  await home.until('document.querySelector("[data-action=runner] small")')
  if (process.argv.includes('--smoke-platform-full')) {
    const { fullTour } = await import('./smoke-platform-tour.js')
    await fullTour({ win, home, table, maker, at, frames, guide, testPath })
  }
  assert.deepEqual(issues, [])
  const result = { ok: true, sessionRetained: true, project, version: (await home.js('npMenu.state()')).version }
  await writeFile(join(testPath, 'result.json'), JSON.stringify(result))
  console.log('NP Platform · passed · ' + result.version)
}
