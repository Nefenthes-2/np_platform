// Build an offline guide from the actual browser checks. Each annotation
// corresponds to one visible control, captured in the same viewport.
import { readFileSync as read, writeFileSync as write } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { arrows } from './geometry.mjs'
import { gridSample, gridSteps } from '../../desktop/calibration-sample.js'
import { modifierFile, modifierStep } from './modifier-file.mjs'
import { sections } from './sections.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const [input, output] = process.argv.slice(2)
assert.ok(input && output, 'node tools/guide/build.mjs <screens> <output.html> [--platform | --studio | --packs | --prefix=tpl-]')
const { version } = JSON.parse(read(join(root, '../../package.json')))
assert.match(version, /^[\w.-]+$/)
const flag = process.argv[4]
const { title, chapters } = sections(flag)
const edition = flag === '--platform' ? 'Platform' : flag === '--studio' ? 'Studio' : flag === '--packs' ? 'Packs'
  : flag === '--prefix=server-' ? 'Server' : flag === '--prefix=tpl-' ? 'Templates'
  : flag ? 'Runner-' + flag.slice('--prefix='.length) : 'Runner'
const content = chapters.flatMap(({section, source, role, steps}) =>
  steps.map(([id, title, actions, expect, note, edge]) => {
    assert.match(id, /^[a-z0-9-]+$/)
    const path = join(input, source, id)
    const rects = JSON.parse(read(path + '.json')).map(({x,y,width,height}) => [x,y,width,height])
    const type = source === 'practice' ? 'jpeg' : 'png'
    const bytes = read(path + (type === 'png' ? '.png' : '.jpg'))
    const url = 'data:image/' + type + ';base64,' + bytes.toString('base64')
    assert.equal(rects.length, actions.length, id)
    assert.ok(actions.length && actions.every(Boolean) && expect && note && edge, id)
    for (const [x,y,w,h] of rects) assert.ok(x >= 0 && y >= 0 && w > 0 && h > 0 &&
      x + w <= 1367 && y + h <= 769, id)
    const marks = arrows(1366, 768, rects)
    const art = marks.map(({no, rect: [left,top,w,h], x,y,r,points,tip}) =>
      '<g class="target" data-i="' + no + '">' +
      '<rect x="' + left + '" y="' + top + '" width="' + w + '" height="' + h + '" rx="5" fill="none" stroke="#ffdb61" stroke-width="3"/>' +
      '<path d="M' + x + ' ' + y + ' L' + tip.join(' ') + '" stroke="#ffdb61" stroke-width="6" stroke-linecap="round"/>' +
      '<polygon points="' + points.map(p => p.join(',')).join(' ') + '" fill="#ffdb61" stroke="#ffdb61"/>' +
      '<circle cx="' + x + '" cy="' + y + '" r="' + (r+1) + '" fill="#ffdb61" stroke="#15272b" stroke-width="3"/>' +
      '<text x="' + x + '" y="' + (y+8) + '" text-anchor="middle" fill="#10272b" font-size="24" font-weight="800">' + no + '</text></g>'
    ).join('')
    return {section, id, title, actions, expect, note, edge, role, art, url}
  }))
assert.equal(new Set(content.map(s => s.id)).size, content.length)
const sample = content.some(step => gridSteps.includes(step.id)) ? gridSample() : null
const project = content.some(step => step.id === modifierStep) ? modifierFile() : null
const html = read(join(root, 'guide.html'), 'utf8')
  .replace('@@CHECK_LINK@@', () => project ?
    '<a id="check-project" hidden download="' + project.name + '" href="data:application/octet-stream;base64,' +
      project.bytes.toString('base64') + '">Скачать ' + project.name + '</a>' : '')
  .replace('@@CHECK_STEP@@', () => JSON.stringify(modifierStep))
  .replace('@@GRID_LINK@@', () => sample ?
    '<a id="grid-plan" hidden download="' + sample.name + '" href="data:image/png;base64,' +
      sample.bytes.toString('base64') + '">Скачать ' + sample.name + '</a>' : '')
  .replace('@@GRID_STEPS@@', () => JSON.stringify(gridSteps))
  .replace('@@THEME@@', () => read(join(root, 'theme.html'), 'utf8'))
  .replaceAll('@@EDITION@@', edition)
  .replaceAll('@@TITLE@@', title)
  .replaceAll('@@VERSION@@', version)
  .replace('@@DATA@@', () => JSON.stringify(content).replaceAll('<', '\\u003c'))
write(resolve(output), html, { encoding: 'utf8', flag: 'wx' })
console.log(content.length, 'steps,', content.reduce((n,r) => n+r.actions.length, 0), 'markers,', Buffer.byteLength(html), 'bytes')
