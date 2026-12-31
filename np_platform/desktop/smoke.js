// Isolated end-to-end check of the actual desktop app. The second player gets
// a separate application process, renderer, profile and Runner service.
import assert from 'node:assert/strict'
import { copyFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'
export function testDialogs(dir) {
  return {
    directory: async () => join(dir, 'Черновик'),
    destination: async (_title, name, ext) => process.argv.includes('--smoke-packs') &&
      ext === 'nppack' && name === 'panel-kit' ? join(dir, 'panel-kit.nppack') : join(dir, 'Партия.' + ext),
    choose: async (_title, filters) =>
      _title === 'Подложка карты' && process.argv.includes('--smoke-platform-calibration') ? join(dir, 'field-grid.png') :
      _title === 'Подложка карты' && (process.argv.includes('--smoke-frontier') || process.argv.includes('--smoke-templates')) ?
        fileURLToPath(new URL('../examples/art/tidegate-court.jpg', import.meta.url)) :
      join(dir, 'Партия.' + (filters[0].extensions.find(ext => ['npsave','npent','npgen','nppack'].includes(ext)) || 'npprj')),
  }
}

export function ui(win, dir, issues) {
  const web = win.webContents
  const js = code => web.executeJavaScript('(' + code + ')', true).catch(error => {
    const operation = code.startsWith('window.np[') ? code.split('](')[0] + ']' : code.slice(0, 170)
    throw Error([operation, error.message, ...issues.slice(-3)].join('\n'), { cause: error })
  })
  const invoke = (method, ...args) => js(`window.np[${JSON.stringify(method)}](...${JSON.stringify(args)})`)
  async function until(code, label = code, timeout = 18000) {
    const start = Date.now()
    while (!await js(`(async () => !!(${code}))()`)) {
      if (Date.now() - start > timeout || issues.length) {
        const log = await js("document.body.innerText.slice(-1200)")
        throw Error(label + '\n' + issues.join('\n') + '\n' + log)
      }
      await pause(40)
    }
  }
  async function click(selector) {
    const button = `document.querySelector(${JSON.stringify(selector)})`
    await until(`${button}?.getClientRects().length && !${button}.disabled`, selector)
    await js(`${button}.click()`)
  }
  async function shot(key) {
    await js('document.fonts.ready.then(() => Promise.all(Array.from(document.images).filter(i => i.getClientRects().length).map(i => i.decode()))).then(() => true)')
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
    web.invalidate()
    await web.capturePage(undefined, { stayHidden: true, stayAwake: true })
    await pause(120)
    const img = await web.capturePage(undefined, { stayHidden: true, stayAwake: true })
    assert.ok(!img.isEmpty(), key + ' capture is empty')
    await writeFile(join(dir, key + '.png'), img.toPNG())
    const layout = await js('({w:innerWidth, h:innerHeight, overflow: document.body.scrollWidth - innerWidth})')
    assert.ok(layout.overflow <= 1, JSON.stringify(layout))
  }
  async function perform(action, selector) {
    const rev = await js('window.np.status().then(s => s.view.revision)')
    await click(`#runner [data-action="${action}"]`)
    if (selector) await click('#runner ' + selector)
    await click('#runner [data-runner="confirm"]')
    await until(`(await window.np.status()).view.revision === ${rev + 1}`, action)
  }
  async function answer(message, choice = 'agree', snapshot) {
    await until('document.querySelector("#replace[open]")', message)
    assert.equal(await js('document.querySelector("#replace-title").textContent'), message)
    assert.equal(await js('document.activeElement.value'), 'cancel')
    assert.equal(await js('document.querySelectorAll(".np-question[open]").length'), 1)
    if (snapshot) await shot(snapshot)
    await click('#replace [value="' + choice + '"]')
    await until('!document.querySelector("#replace[open]")')
  }
  return { js, until, click, shot, invoke, perform, answer, tryClosing: () => win.close() }
}

// Capture the same in-app buttons used by the standalone, annotated tutorial.
export function guidePoints({ js, until, shot }, dir) {
  return async function point(id, ...selectors) {
    await until(`(${JSON.stringify(selectors)}).every(s => document.querySelector(s)?.getClientRects().length)`, id)
    await shot(id)
    const points = await js(`(${JSON.stringify(selectors)}).map(s => document.querySelector(s).getBoundingClientRect().toJSON())`)
    for (const r of points) assert.ok(r.x >= 0 && r.y >= 0 && r.right <= 1367 && r.bottom <= 769, id + ' ' + JSON.stringify(r))
    await writeFile(join(dir, id + '.json'), JSON.stringify(points))
  }
}

// Tests run against the same one-component process as the installed app.
// A separate launch can consume an export from an earlier isolated profile.
export async function run(win, dir, issues, startupError, component) {
  console.log('NP smoke · ' + dir)
  const author = component === 'maker'
  const test = ui(win, dir, issues)
  await test.until('document.body.dataset.ready === "true"', 'Инициализация окна')
  assert.deepEqual(await test.js('[...document.styleSheets].map(s=>new URL(s.href).pathname)'), [
    '/desktop/theme.css','/desktop/library.css','/packages/' + component + '/style.css','/desktop/panels.css',
    ...(author ? [] : ['/desktop/sound.css']), '/desktop/top-bar.css', '/desktop/blank-dialog.css', ...(author ? ['/desktop/maker-profile.css', '/desktop/maker-layout.css'] : []),
  ])
  assert.equal(await test.js('typeof require'), 'undefined')
  const other = author ? 'runner' : 'maker'
  assert.equal(await test.js('document.getElementById("' + other + '")'), null)
  assert.equal(await test.js('typeof np.' + (author ? 'host' : 'preview')), 'undefined')
  const peer = process.argv.find(arg => arg.startsWith('--smoke-peer='))
  const resume = process.argv.find(arg => arg.startsWith('--smoke-resume='))
  const from = process.argv.find(arg => arg.startsWith('--smoke-open='))?.split('=')[1]
  const point = guidePoints(test, dir)
  const studio = process.argv.includes('--smoke-studio')
  const packs = process.argv.includes('--smoke-packs')
  if (studio || packs) {
    win.setContentSize(1366, 768)
    await test.until('innerWidth === 1366 && innerHeight === 768', 'Размер окна руководства')
    if (studio && !author) await point('studio-open', '[data-operation="local"]')
  }
  if (from) {
    assert.ok(packs || !author)
    assert.match(from, /^NP-smoke-[a-zA-Z0-9]{6}$/)
    for (const ext of packs && author ? ['npprj', 'nppack'] : process.argv.includes('--smoke-templates') ? ['npprj','npgen'] : ['npprj']) {
      const file = 'Партия.' + ext
      await copyFile(join(tmpdir(), from, file), join(dir, file))
    }
    if (!packs) {
      await test.click('[data-operation="local"]')
      await test.until('!document.querySelector("#runner").hidden && (await window.np.status()).view')
    }
  }
  if (!author && (peer || resume)) {
    const { client, restore } = await import('./smoke-runner.js')
    if (peer) await client(test, Number(peer.split('=')[1]))
    else await restore(test, resume.split('=')[1], dir)
  } else if (packs) {
    assert.ok(from)
    const { packTour } = author ? await import('./smoke-packs-maker.js') : await import('./smoke-packs-runner.js')
    await packTour(test, point, dir, win)
  } else if (studio) {
    if (author) {
      const { studioMaker } = await import('./smoke-maker.js')
      await studioMaker(test, point)
    } else {
      assert.ok(from)
      const { studioRunner } = await import('./smoke-runner.js')
      await studioRunner(test, point, win)
    }
  } else if (['templates','frontier','labels','teams'].some(id => process.argv.includes('--smoke-' + id))) {
    win.setContentSize(1366, 768)
    if (process.argv.includes('--smoke-templates')) {
      const { makeTemplates } = await import('./smoke-templates.js')
      await makeTemplates(test, point, dir, author)
    } else if (process.argv.includes('--smoke-frontier')) {
      const { makeFrontier } = await import('./smoke-frontier.js')
      await makeFrontier(test, point, author)
    } else if (author) {
      const { makeMapBadge, makeTeams } = await import('./smoke-maker.js')
      if (process.argv.includes('--smoke-labels')) await makeMapBadge(test, point)
      else await makeTeams(test, point)
    } else {
      assert.ok(from)
      const { view } = await test.invoke('status')
      if (process.argv.includes('--smoke-labels')) {
        assert.equal(view.map.landscape.legend.d.badge, 'Т')
        assert.equal(view.map.landscape.rows[47][14], 'd')
        await point('maker-sign-play', '#runner [data-cell="14,47"]', '#runner [data-runner="tileLabels"]')
      } else {
        assert.equal(view.turns.current, 'boris')
        assert.equal(view.turns.team.label, 'Восток')
        assert.equal(view.turns.team.nextActor, 'nina')
        await point('maker-first-turn', '.rn-turn-name', '[data-runner="endTurn"]')
      }
    }
  } else if (from) {
    assert.equal((await test.invoke('status')).view.entities.ira.fields.силы, 4)
    await test.perform('Шаг', '[data-cell="1,1"]')
  } else {
    const message = 'Проверьте расположение файлов приложения. <b>проверка</b> # 1 & 2'
    const notice = await startupError(message)
    try {
      const check = ui(notice, dir, issues)
      await check.until('document.querySelector("#reason").textContent === ' + JSON.stringify(message))
      assert.equal(await check.js('typeof window.np'), 'undefined')
      assert.equal(await check.js('!!document.querySelector("#reason b")'), false)
      await check.shot('question-startup')
    } finally { notice.destroy() }
    await test.shot('library')
    if (author) {
      const { runMaker } = await import('./smoke-maker.js')
      await runMaker(test, win)
    } else {
      const { runRunner } = await import('./smoke-runner.js')
      await runRunner(test, win, dir)
    }
  }
  assert.deepEqual(issues, [])
  await writeFile(join(dir, 'result.json'), JSON.stringify({ ok: true, component, peer: !!peer, resume: !!resume }))
  console.log('NP smoke · OK · ' + (peer ? 'client' : resume ? 'fresh process' : component))
}
