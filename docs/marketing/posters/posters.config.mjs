/**
 * Configuration for Ferry's 6-poster ultra-minimalist series across 4 aspect ratios.
 * Strictly headline + crisp 2x UI frame, set in Ferry's native Noto Sans Variable.
 */

export const RATIOS = [
  { id: '16x9', label: '16:9 Landscape (2560x1440)', cssWidth: 1280, cssHeight: 720, dpr: 2 },
  { id: '4x3', label: '4:3 Editorial (2000x1500)', cssWidth: 1000, cssHeight: 750, dpr: 2 },
  { id: '1x1', label: '1:1 Square Feed (1440x1440)', cssWidth: 720, cssHeight: 720, dpr: 2 },
  { id: '3x4', label: '3:4 Mobile Portrait (1440x1920)', cssWidth: 720, cssHeight: 960, dpr: 2 }
]

export const POSTERS = [
  {
    id: '01-hero-workspace',
    headline: 'One window.\nZero alt-tabbing.',
    accentWords: ['Zero alt-tabbing.'],
    source: 'sources/01-workspace-terminal.png',
    layout16x9: 'split-hero',
    crop: {
      '16x9': { mode: 'contain', scale: 1, shiftY: 0 },
      '4x3': { mode: 'width-fit', scale: 1, shiftY: 0 },
      '1x1': { mode: 'width-fit', scale: 1, shiftY: 0 },
      '3x4': { mode: 'width-fit', scale: 1, shiftY: 0 }
    }
  },
  {
    id: '02-live-log-tail',
    headline: 'Tail server\nlogs live.',
    accentWords: ['logs live.'],
    source: 'sources/02-log-tail.png',
    layout16x9: 'top-stage',
    crop: {
      '16x9': { mode: 'width-fit', scale: 1, shiftY: -20 },
      '4x3': { mode: 'width-fit', scale: 1, shiftY: -12 },
      '1x1': { mode: 'width-fit', scale: 1, shiftY: -26 },
      '3x4': { mode: 'width-fit', scale: 1, shiftY: -22 }
    }
  },
  {
    id: '03-server-monitor',
    headline: 'Live server health.\nZero agents.',
    accentWords: ['Zero agents.'],
    source: 'sources/03-server-monitor.png',
    layout16x9: 'top-stage',
    crop: {
      '16x9': { mode: 'width-fit', scale: 1, shiftY: -22 },
      '4x3': { mode: 'width-fit', scale: 1, shiftY: -14 },
      '1x1': { mode: 'width-fit', scale: 1, shiftY: -26 },
      '3x4': { mode: 'width-fit', scale: 1, shiftY: -22 }
    }
  },
  {
    id: '04-instant-migration',
    headline: 'Switch from WinSCP\nin 30 seconds.',
    accentWords: ['in 30 seconds.'],
    source: 'sources/04-sites-import.png',
    layout16x9: 'split-hero',
    crop: {
      '16x9': { mode: 'contain', scale: 1, shiftY: 0 },
      '4x3': { mode: 'contain', scale: 1, shiftY: 0 },
      '1x1': { mode: 'modal-focus', scale: 1.04, shiftY: -2 },
      '3x4': { mode: 'modal-focus', scale: 1.02, shiftY: -2 }
    }
  },
  {
    id: '05-edit-and-sync',
    headline: 'Edit remote configs\nright in place.',
    accentWords: ['right in place.'],
    source: 'sources/05-editor-nginx.png',
    layout16x9: 'top-stage',
    crop: {
      '16x9': { mode: 'width-fit', scale: 1, shiftY: -6 },
      '4x3': { mode: 'contain', scale: 1, shiftY: 0 },
      '1x1': { mode: 'modal-focus', scale: 1.06, shiftY: 0 },
      '3x4': { mode: 'modal-focus', scale: 1.04, shiftY: 0 }
    }
  },
  {
    id: '06-local-first-vault',
    headline: 'Local-first.\nEncrypted. Yours.',
    accentWords: ['Yours.'],
    source: 'sources/06-sessions-home.png',
    layout16x9: 'split-hero',
    crop: {
      '16x9': { mode: 'contain', scale: 1, shiftY: 0 },
      '4x3': { mode: 'contain', scale: 1, shiftY: 0 },
      '1x1': { mode: 'modal-focus', scale: 1.04, shiftY: 0 },
      '3x4': { mode: 'modal-focus', scale: 1.02, shiftY: 0 }
    }
  }
]
