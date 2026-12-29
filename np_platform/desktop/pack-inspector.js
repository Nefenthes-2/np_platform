import { digest } from '../packages/project/src/json.js'
import { conflictReports } from './conflict-reports.js'
import { buildProject } from '../packages/project/src/build.js'
import { upgradePacks } from '../packages/project/src/packs.js'
import { packSelection } from '../packages/project/src/make-pack.js'
import { comparePackBuilds, emptyReport } from '../packages/project/src/overlays.js'
import { diagnostic } from './diagnostic.js'

// Maker calls this on an isolated candidate. Invalid proposals are useful too:
// show their diagnostics with no side effects on the active draft or session.
export function inspectPacks(source, { upgrade = false, base } = {}) {
  const result = { errors: [], report: emptyReport(), changes: [], maps: {}, suggestedIds: [] }
  try {
    let candidate = source
    if (upgrade) {
      const converted = upgradePacks(source)
      Object.assign(result, converted)
      candidate = converted.upgraded
    }
    const build = buildProject(candidate)
    result.buildId = build.id
    result.maps = build.maps ?? {}
    result.report = build.packReport ?? { ...emptyReport(), buildId: build.id }
    result.available = packSelection(build)
    const previous = base ?? (upgrade ? source : undefined)
    if (previous) {
      try {
        result.changes = comparePackBuilds(buildProject(previous), build)
      } catch (error) {
        // A broken draft may be repaired by connecting the missing extension.
        // The user can apply the repaired candidate even without a baseline.
        result.comparisonError = diagnostic(error)
      }
    }
  } catch (error) {
    const issue = diagnostic(error)
    result.errors.push(issue)
    result.report = error.report ?? { ...emptyReport(), errors: [issue] }
  }
  return result
}

// Draft fields may be incomplete while typing. Write reports only for explicit
// inspections of the pack list. Reopening the exact same preview reuses its file.
export function authorPacks(root, openPath) {
  const store = conflictReports(root)
  const files = new Map()
  function inspected(source, options) {
    const result = inspectPacks(source, options)
    const { report } = result
    const key = report.buildId || digest([report.layers, report.errors, report.entries])
    let file = files.get(key)
    if (!file) {
      file = store.create(report)
      if (file) files.set(key, file)
      while (files.size > 12) {
        const [old, unused] = files.entries().next().value
        store.release(unused.id)
        files.delete(old)
      }
    }
    return { ...result, file }
  }
  async function packReport(op, id) {
    const key = [...files].find(([, file]) => file.id === id)?.[0]
    if (!key) throw Error('Откройте список пакетов заново.')
    if (op === 'read') return { text: store.read(id) }
    if (op === 'retry') {
      const file = store.retry(id)
      files.set(key, file)
      return file
    }
    if (op === 'open') {
      const path = store.file(id)
      if (!path || !openPath || await openPath(path)) return { text: store.read(id) }
      return { opened: true }
    }
    throw Error('Нет такого действия с отчётом.')
  }
  return { inspectPacks: inspected, packReport }
}
