// The combined desktop supplies common preferences. Maker's standalone
// renderer remains independent of the Runner bundle and its locale files.
import { t, reloadLanguage } from '../packages/runner/locale.js'
import { readPreferences } from '../packages/runner/ui/preferences.js'
import { mountMakerProfile } from './maker-profile.js'
import { desktopMaker } from './maker-app.js'

await desktopMaker({
  t, mountProfile: () => mountMakerProfile({ t, readLanguage: reloadLanguage, readPreferences }),
})
