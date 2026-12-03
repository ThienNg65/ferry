/**
 * Configuration for Ferry's 6-poster Obsidian Telemetry series across 4 aspect ratios.
 * Logical CSS viewports are rendered at 2x Retina DPR for ultra-crisp typography and UI.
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
    index: '01',
    code: 'SYS.01 / SSH + SFTP + LOGS',
    headline: 'One window.\nZero alt-tabbing.',
    accentWords: ['Zero alt-tabbing.'],
    subline: 'Dual-pane SFTP, SSH terminal, and live server tabs on one socket.',
    specs: ['WINDOWS 10 & 11', '~23 MB', 'LOCAL-FIRST'],
    source: 'sources/01-workspace-terminal.png',
    layout16x9: 'split-hero',
    crop: {
      '16x9': { mode: 'contain', scale: 1, shiftY: 0 },
      '4x3': { mode: 'width-fit', scale: 1, shiftY: 0 },
      '1x1': { mode: 'width-fit', scale: 1, shiftY: 0 },
      '3x4': { mode: 'width-fit', scale: 1, shiftY: 0 }
    },
    callout: {
      kicker: 'SINGLE SOCKET',
      metric: 'SFTP + PTY',
      detail: 'deploy@api-01.prod.internal'
    }
  },
  {
    id: '02-live-log-tail',
    index: '02',
    code: 'SYS.02 / TAIL -F STREAM',
    headline: 'Tail server\nlogs live.',
    accentWords: ['logs live.'],
    subline: 'Stream tail -F with severity filters, keyword highlights, and overview rail.',
    specs: ['TAIL -F', 'ERROR FILTER', 'ZERO PIPELINES'],
    source: 'sources/02-log-tail.png',
    layout16x9: 'top-stage',
    crop: {
      '16x9': { mode: 'width-fit', scale: 1, shiftY: -20 },
      '4x3': { mode: 'width-fit', scale: 1, shiftY: -10 },
      '1x1': { mode: 'width-fit', scale: 1, shiftY: -26 },
      '3x4': { mode: 'width-fit', scale: 1, shiftY: -22 }
    },
    callout: {
      kicker: 'FAULT ISOLATED',
      metric: '502 Bad Gateway',
      detail: 'POST /v2/webhooks/dispatch'
    }
  },
  {
    id: '03-server-monitor',
    index: '03',
    code: 'SYS.03 / ZERO-AGENT TELEMETRY',
    headline: 'Live server health.\nZero agents.',
    accentWords: ['Zero agents.'],
    subline: 'CPU, per-core load, memory, disk, and top processes over your SSH session.',
    specs: ['NO DAEMONS', 'PER-CORE CPU', '1S POLLING'],
    source: 'sources/03-server-monitor.png',
    layout16x9: 'top-stage',
    crop: {
      '16x9': { mode: 'width-fit', scale: 1, shiftY: -22 },
      '4x3': { mode: 'width-fit', scale: 1, shiftY: -12 },
      '1x1': { mode: 'width-fit', scale: 1, shiftY: -26 },
      '3x4': { mode: 'width-fit', scale: 1, shiftY: -22 }
    },
    callout: {
      kicker: '8-CORE LINUX',
      metric: '38.4% CPU',
      detail: 'Load 1.42 / 1.18 / 0.94'
    }
  },
  {
    id: '04-instant-migration',
    index: '04',
    code: 'SYS.04 / 1-CLICK IMPORT',
    headline: 'Switch from WinSCP\nin 30 seconds.',
    accentWords: ['in 30 seconds.'],
    subline: 'Import saved hosts, keys, and jump bastions from WinSCP, PuTTY, and ssh config.',
    specs: ['WINSCP', 'PUTTY', '~/.SSH/CONFIG'],
    source: 'sources/04-sites-import.png',
    layout16x9: 'split-hero',
    crop: {
      '16x9': { mode: 'contain', scale: 1, shiftY: 0 },
      '4x3': { mode: 'modal-focus', scale: 1.02, shiftY: -2 },
      '1x1': { mode: 'modal-focus', scale: 1.04, shiftY: -4 },
      '3x4': { mode: 'modal-focus', scale: 1.0, shiftY: -2 }
    },
    callout: {
      kicker: 'MIGRATION READY',
      metric: '5 Hosts Found',
      detail: 'WinSCP + PuTTY + SSH Config'
    }
  },
  {
    id: '05-edit-and-sync',
    index: '05',
    code: 'SYS.05 / CODEMIRROR + SYNC',
    headline: 'Edit remote configs.\nPreview every sync.',
    accentWords: ['Preview every sync.'],
    subline: 'Syntax-aware CodeMirror editing in place and one-way folder sync with dry-run diff.',
    specs: ['CODEMIRROR', 'AUTO RE-UPLOAD', 'SAFE DIFF'],
    source: 'sources/05-editor-nginx.png',
    secondarySource: 'sources/05b-sync-preview.png',
    layout16x9: 'top-stage',
    crop: {
      '16x9': { mode: 'width-fit', scale: 1, shiftY: -4 },
      '4x3': { mode: 'modal-focus', scale: 1.06, shiftY: 0 },
      '1x1': { mode: 'modal-focus', scale: 1.06, shiftY: 0 },
      '3x4': { mode: 'modal-focus', scale: 1.04, shiftY: 0 }
    },
    callout: {
      kicker: 'SYNC DRY-RUN',
      metric: '4 Files Staged',
      detail: 'nginx.conf, server.ts + 2 more'
    }
  },
  {
    id: '06-local-first-vault',
    index: '06',
    code: 'SYS.06 / WINDOWS DPAPI VAULT',
    headline: 'Local-first.\nEncrypted. Yours.',
    accentWords: ['Yours.'],
    subline: 'No cloud accounts, no telemetry, no subscription lock-in. Keys stay encrypted on Windows.',
    specs: ['WINDOWS DPAPI', 'NO ACCOUNT', 'FREE FOR WINDOWS'],
    source: 'sources/06-sessions-home.png',
    layout16x9: 'split-hero',
    crop: {
      '16x9': { mode: 'contain', scale: 1, shiftY: 0 },
      '4x3': { mode: 'modal-focus', scale: 1.04, shiftY: 0 },
      '1x1': { mode: 'modal-focus', scale: 1.04, shiftY: 0 },
      '3x4': { mode: 'modal-focus', scale: 1.02, shiftY: 0 }
    },
    callout: {
      kicker: 'ZERO CLOUD LOCK-IN',
      metric: 'DPAPI Vault',
      detail: 'Secrets never leave your PC'
    }
  }
]
