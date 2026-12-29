// Run the same browser scenario against the checkout or a staged Runner Web.
// As in browser-check, only the QA operator chooses where to load the server.
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const target = file => process.env.NP_WEB_DIR
  ? pathToFileURL(resolve(process.env.NP_WEB_DIR, 'web', file))
  : new URL('../../web/' + file, import.meta.url)

export const { serveRunner } = await import(target('server.js'))
export const { autosaves } = await import(target('autosave.js'))
