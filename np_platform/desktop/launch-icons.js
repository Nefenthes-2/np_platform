// The menu uses the same outlined compass, quill and gaming die as the
// application chrome. Text is always separate from the icon.
const paths = {
  save: 'M4 3h12l5 5v13H3V3Zm3 0v7h9V3M7 21v-7h10v7',
  guide: 'M5 4c0-1 1-2 2-2h12v17H7c-3 0-3 3 0 3h12M5 4v16M9 6h6M9 10h4',
  note: 'M19 11v9H4V4h10M11 13l1-4 8-7 3 3-8 7-4 1Zm6-9 3 3',
  maker: 'M3 21 15 9M6 18l1-8c3-5 8-7 14-7-1 6-2 9-5 11h-4l1 2-1 1-6 1M9 21h11',
  runner: 'M12 2 2.7 8v9l9.3 5 9.3-5V8ZM12 2 6 16h12ZM2.7 8 6 16l6 6 6-6 3.3-8M2.7 8h18.6',
  settings: 'M3 6h6m4 0h8M3 12h12m4 0h2M3 18h3m4 0h11M13 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM19 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM10 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  exit: 'M11 4H4v16h7M9 12h12m-5-5 5 5-5 5',
  arrow: 'm9 6 6 6-6 6',
  back: 'M21 12H3m7-7-7 7 7 7',
  full: 'M9 4H4v5m11-5h5v5M9 20H4v-5m11 5h5v-5',
  restore: 'M4 9h5V4m11 5h-5V4M4 15h5v5m6 0v-5h5',
  library: 'M12 6C8 3 5 3 2 4v15c3-1 6-1 10 2v-15c4-3 7-3 10-2v15c-3-1-6-1-10 2',
  language: 'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20ZM3 8h18M3 16h18M12 2c-5 6-5 14 0 20 5-6 5-14 0-20Z',
  history: 'M3 4v6h6m-6 0a9 9 0 1 1 2 8M12 7v5l4 2',
  classic: 'M3 4h18v16H3ZM3 9h18M9 9v11',
  close: 'M6 6l12 12M6 18 18 6',
  pin: 'm7 4 10 0-1 7 3 4H5l3-4Zm5 11v6',
  reset: 'M4 9a9 9 0 1 1 0 6M4 3v6h6',
  local: 'M3 4h18v13H3Zm5 17h8m-4-4v4',
  network: 'M6 8a3 3 0 1 0 0-6 3 3 0 1 0 0 6Zm12 1a3 3 0 1 0 0-6 3 3 0 1 0 0 6Zm-6 12a3 3 0 1 0 0-6 3 3 0 1 0 0 6ZM9 5l6 1M7 8l4 7m6-6-4 6',
  player: 'M12 3a4 4 0 1 0 0 8 4 4 0 1 0 0-8ZM4 21a8 7 0 0 1 16 0Z',
  host: 'M3 6l5 4 4-6 4 6 5-4-2 11H5ZM6 20h12',
  resume: 'M6 4v16l13-8Z',
  file: 'M2 19V5h7l3 3h8v3M2 19l3-8h17l-3 8H2Z',
  blank: 'M4 3h11l5 5v13H4ZM14 3v6h6m-8 2v7m-3.5-3.5h7',
  add: 'M12 4v16M4 12h16',
  missing: 'M12 3 2 21h20ZM12 9v5m0 3v.2',
}
export function lineIcon(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'np-glyph')
  path.setAttribute('d', paths[id] || paths.library)
  svg.append(path)
  return svg
}
