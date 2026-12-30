// Capture real controls only. Never include a URL, invitation or password in
// a published step. Diagnostics contain step IDs, not user-entered values.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function lesson(name, prefix) {
  const output = process.argv.find(item => item.startsWith('--guide-screens='))?.slice('--guide-screens='.length)
  const contents = JSON.parse(await readFile(new URL('../guide/platform-' + name + '.json', import.meta.url), 'utf8'))
  const steps = contents.flatMap(section => section.steps)
  if (output) await mkdir(output, { recursive: false })
  let index = 0
  async function shot(page, key, ...controls) {
    const id = prefix + '-' + key
    const [expected, , actions] = steps[index++]
    assert.equal(id, expected)
    assert.equal(actions.length, controls.length, id)
    assert.ok(controls.length >= 1 && controls.length <= 3, id)
    for (const control of controls) await control.waitFor({ state: 'visible' })
    if (!output) return
    await page.mouse.move(1, 1)
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all([...document.images].filter(el => el.offsetWidth && el.src)
        .map(img => img.decode().catch(() => undefined)))
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    })
    await page.locator('.rn-moving').first().waitFor({ state: 'hidden' })
    assert.equal(await page.locator('input[type=password]:visible, .rn-invite:visible, #transport[open]').count(), 0, id)
    const safe = await page.evaluate(() => {
      const values = [...document.querySelectorAll('input, textarea')].filter(el => el.offsetWidth).map(el => el.value)
      return !/127\.0\.0\.1|localhost:|file:\/\/|[a-z]:[\\/]|[?]join=|#owner=|https?:\/\//i.test([document.body.innerText, ...values].join('\n'))
    })
    assert.ok(safe, id + ' has a local path or invitation')
    const marks = []
    for (const control of controls) {
      const mark = await control.evaluate(node => {
        const r = node.getBoundingClientRect()
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        return node.contains(hit) ? r.toJSON() : null
      })
      assert.ok(mark && mark.width && mark.height && mark.x >= 0 && mark.y >= 0 && mark.right <= 1367 && mark.bottom <= 769, id)
      marks.push(mark)
    }
    const image = await page.screenshot({ animations: 'disabled' })
    assert.deepEqual([image.readUInt32BE(16), image.readUInt32BE(20)], [1366, 768], id)
    await writeFile(join(output, id + '.png'), image, { flag: 'wx' })
    await writeFile(join(output, id + '.json'), JSON.stringify(marks), { flag: 'wx' })
  }
  return { shot, done: () => assert.equal(index, steps.length, name) }
}
