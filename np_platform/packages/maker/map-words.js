// Editor controls use the active language, never translate authored values.
export const word = (ru, en) => globalThis.document?.documentElement?.lang?.startsWith('en') ? en : ru
