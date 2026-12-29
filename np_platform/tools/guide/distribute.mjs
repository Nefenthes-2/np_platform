import { copyFile, lstat, mkdir, readdir, readFile, constants } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

// The full historical collection is an optional release input. Clean source
// builds do not need old installers, browser profiles or screenshot archives.
export async function distributeGuides(root, destination) {
  const parent = join(root, 'out')
  const src = join(parent, 'guides')
  for (const path of [parent, src, join(src, 'images')]) {
    const info = await lstat(path).catch(error => {
      if (error.code !== 'ENOENT' || path === join(src, 'images')) throw error
      return null
    })
    if (!info) return false
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error('Expected local guide directory')
  }
  const index = join(src, 'index.html')
  if (!(await lstat(index)).isFile()) throw Error('Expected local guide index')
  const html = await readFile(index, 'utf8')
  const contents = new Set(html.match(/[a-f0-9]{64}\.(?:jpg|png)/g))
  const files = await readdir(join(src, 'images'))
  if (!contents.size || contents.size !== files.length || files.some(name => !contents.has(name)))
    throw Error('Guide images do not match index.html')
  const dest = join(destination, 'guides')
  await mkdir(dest)
  await mkdir(join(dest, 'images'))
  for (const file of files) {
    const image = join(src, 'images', file)
    if (!(await lstat(image)).isFile() ||
      createHash('sha256').update(await readFile(image)).digest('hex') !== file.slice(0, 64))
      throw Error('Unexpected image in guides')
    await copyFile(image, join(dest, 'images', file), constants.COPYFILE_EXCL)
  }
  await copyFile(index, join(dest, 'index.html'), constants.COPYFILE_EXCL)
  return true
}
