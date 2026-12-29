// An isolated source for the two --smoke-packs runs. Only files with
// predetermined names are copied into a fresh OS test folder.
import { mkdtemp, copyFile, writeFile } from 'node:fs/promises'
import { join, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { examplePacks } from '../pack-examples.js'
import { encodeProject, encodePack } from '../../packages/project/index.js'

export async function makeFixture(folder) {
  const temp = await mkdtemp(join(tmpdir(), 'NP-smoke-'))
  const target = ext => join(temp, 'Партия.' + ext)
  if (folder) {
    await copyFile(join(folder, 'lighthouse-packs.npprj'), target('npprj'))
    await copyFile(join(folder, 'light-lens.nppack'), target('nppack'))
  } else {
    const { source, packs } = await examplePacks()
    await writeFile(target('npprj'), encodeProject(source), { flag: 'wx' })
    await writeFile(target('nppack'), encodePack(packs.find(pack => pack.id === 'light-lens')), { flag: 'wx' })
  }
  return basename(temp)
}

console.log(await makeFixture(process.argv[2]))
