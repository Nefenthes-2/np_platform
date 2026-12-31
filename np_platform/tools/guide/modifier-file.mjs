import { modifierProject } from '../../packages/engine/qa/modifiers.js'
import { encodeProject } from '../../packages/project/index.js'

// Build the same project that the Web walkthrough loads, without user files.
export const modifierStep = 'mo7-open'
export const modifierFile = () => ({
  name: 'Проба связи.npprj', bytes: encodeProject(modifierProject('square')),
})
