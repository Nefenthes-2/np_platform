import { topBar, blankChoice } from './top-bar.js'
import { shell, $ } from './shell.js'
import { layoutMaker, movableForms } from './maker-layout.js'
import { mountMaker } from '../packages/maker/view.js'
import { quickTest } from '../packages/maker/quick-test.js'

export async function desktopMaker({ t = text => text, mountProfile, editSettings } = {}) {
  const bridge = window.np
  const ui = shell(bridge, t)
  let sentName = null
  const selected = ui.selected
  let profile
  let editorReady = false, editorName = '', dirtySent = false

  const bar = topBar({
    bridge, t, ui, maker: true, blank: () => edit(() => beginBlank(), null, true),
    openSettings: editSettings && (async () => {
      const warning = await editSettings()
      profile.refresh()
      context()
      if (warning) ui.note(warning)
    }),
  })

  async function beginBlank(current) {
    const options = await blankChoice(t, !!current)
    return options ? bridge.blankDocument(options, options.source === 'current' ? current : undefined) : null
  }

  function context() {
    bar.update({ ready: editorReady })
    if (bridge.draftName && sentName !== editorName) {
      sentName = editorName
      bridge.draftName(editorName).catch(ui.note)
    }
    const name = ui.tab === 'maker' ? editorName : ''
    $('#context').textContent = name || ''
    const dirty = editorReady && maker.dirty()
    $('#draft-dot').hidden = !dirty
    if (dirty !== dirtySent) {
      dirtySent = dirty
      bridge.modified(dirty)
    }
    document.title = 'NP Maker · ' + (name || t('Проекты'))
  }

  function show(next) {
    ui.show(next)
    context()
  }

  movableForms($('#maker'))
  const maker = mountMaker($('#maker'), {
    layoutMaker,
    blankProject: beginBlank,
    open: bridge.open, saveDraft: bridge.saveDraft, exportProject: bridge.exportProject,
    importPack: bridge.importPack, exportPack: bridge.exportPack, inspectPacks: bridge.inspectPacks,
    makePack: bridge.makePack, packReport: bridge.packReport,
    inspect: bridge.inspect, parse: bridge.parse, readJSON: bridge.readJSON, format: bridge.format,
    tryAction: bridge.tryAction,
    importGenerator: bridge.importGenerator, exportGenerator: bridge.exportGenerator,
    exportEntity: bridge.exportEntity, pickEntity: bridge.pickEntity, importEntity: bridge.importEntity,
    pickImage: bridge.pickImage,
    async preview(source) {
      const view = await bridge.preview(source)
      quickTest($('#maker'), view, source, bridge.probe)
      return true
    },
    changed() {
      if (editorReady) {
        editorName = maker.name()
        context()
      }
    },
  })
  async function edit(getDocument, guide, fresh = false) {
    if (editorReady && maker.dirty() && !await bridge.discard()) return
    const source = await getDocument()
    if (!source) return
    if (fresh) await maker.loadBlank(source)
    else await maker.load(source, guide)
    editorName = source.name
    editorReady = true
    show('maker')
  }

  const commands = {
    library: () => show('library'),
    edit: () => edit(() => bridge.example(selected().key, 'edit')),
    blank: () => edit(bridge.blank),
    lesson: () => edit(() => bridge.example('guard', 'edit'), {
      type: 'Знак', action: 'Страж.Стойка', group: 'grants',
      title: 'Как работает стойка',
      text: 'Выберите Иру владельцем для пробы и нажмите «Выполнить». В исходном проекте защита вырастет с 7 до 9. В «Герой» → «Стойка» измените прибавку с 2 на 3. Повторите пробу. Должно получиться 10.',
    }),
    open: () => edit(bridge.open),
    maker: () => editorReady ? show('maker') : commands.edit(),
  }
  show('library')
  try {
    const review = await bridge.startupReview?.()
    if (review) await edit(() => review)
  } catch (error) { ui.note(error) }
  profile = mountProfile?.()
  if (bridge.platform) {
    bridge.onShow(data => {
      profile.refresh()
      bar.style(data.classic)
      if (data.action === 'recent') return edit(() => bridge.recentDocument(data.id)).catch(ui.note)
      if (data.action === 'review') return edit(() => data.source, null, true).catch(ui.note)
      show(editorReady ? 'maker' : 'library')
    })
  }
  ui.ready(commands)
}

if (!window.np.platform) {
  const { makerPreferences } = await import('./maker-preferences.js')
  await desktopMaker(makerPreferences())
}
