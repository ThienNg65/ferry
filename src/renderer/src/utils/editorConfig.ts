import {
  DEFAULT_FONT_ID,
  DEFAULT_SCHEME_ID,
  isFontId,
  isSchemeId,
  sanitizeFontName
} from './terminalAppearance'

export type EditorKeymap = 'default' | 'vim'
export type EditorIndentMode = 'spaces' | 'tabs'

export interface EditorLayoutConfig {
  showTabBar: boolean
  showToolbar: boolean
  showStatusBar: boolean
  showLineNumbers: boolean
  showFoldGutter: boolean
  showWhitespace: boolean
  highlightActiveLine: boolean
  defaultFullscreen: boolean
  modalWidth: number | null
  modalHeight: number | null
}

export interface EditorConfig {
  theme: string
  font: string
  fontCustom: string
  fontSize: number
  lineHeight: number
  tabSize: number
  indentMode: EditorIndentMode
  wordWrap: boolean
  autoCloseBrackets: boolean
  lintOnType: boolean
  formatOnSave: boolean
  trimTrailingWhitespaceOnSave: boolean
  keymap: EditorKeymap
  enableUserMacros: boolean
  layout: EditorLayoutConfig
}

export interface EditorSnippet {
  prefix: string
  label?: string
  description?: string
  body: string | string[]
  scope?: string[]
}

export const EDITOR_CONFIG_KEY = 'ferry:ui:editorConfig'
export const EDITOR_CSS_KEY = 'ferry:ui:editorCustomCss'
export const EDITOR_SNIPPETS_KEY = 'ferry:ui:editorSnippets'
export const EDITOR_MACROS_KEY = 'ferry:ui:editorMacros'

export const MIN_EDITOR_FONT_SIZE = 8
export const MAX_EDITOR_FONT_SIZE = 48
export const DEFAULT_EDITOR_FONT_SIZE = 14
export const MIN_EDITOR_LINE_HEIGHT = 1.1
export const MAX_EDITOR_LINE_HEIGHT = 2.0
export const DEFAULT_EDITOR_LINE_HEIGHT = 1.5
export const TAB_SIZE_OPTIONS = [2, 4, 8] as const

export const MIN_MODAL_WIDTH = 520
export const MIN_MODAL_HEIGHT = 360

export const DEFAULT_EDITOR_CONFIG: EditorConfig = {
  theme: DEFAULT_SCHEME_ID,
  font: DEFAULT_FONT_ID,
  fontCustom: '',
  fontSize: DEFAULT_EDITOR_FONT_SIZE,
  lineHeight: DEFAULT_EDITOR_LINE_HEIGHT,
  tabSize: 2,
  indentMode: 'spaces',
  wordWrap: true,
  autoCloseBrackets: true,
  lintOnType: true,
  formatOnSave: false,
  trimTrailingWhitespaceOnSave: false,
  keymap: 'default',
  enableUserMacros: false,
  layout: {
    showTabBar: true,
    showToolbar: true,
    showStatusBar: true,
    showLineNumbers: true,
    showFoldGutter: true,
    showWhitespace: false,
    highlightActiveLine: true,
    defaultFullscreen: false,
    modalWidth: null,
    modalHeight: null
  }
}

export const DEFAULT_EDITOR_CUSTOM_CSS = `/* Scoped automatically to #ferry-editor-surface.
 * External @import and http(s) url(...) are stripped for offline privacy.
 * Example:
 * .cm-gutters { min-width: 44px; }
 * .cm-activeLine { background-color: color-mix(in oklab, var(--ui-primary) 10%, transparent); }
 */
`

export const DEFAULT_EDITOR_SNIPPETS_JSON = JSON.stringify(
  [
    {
      prefix: 'nginx-proxy',
      label: 'Nginx reverse proxy server block',
      description: 'Production HTTP reverse proxy with WebSocket headers',
      scope: ['nginx', 'conf'],
      body: [
        'server {',
        '  listen 80;',
        '  server_name ${1:example.com};',
        '',
        '  location / {',
        '    proxy_pass http://127.0.0.1:${2:3000};',
        '    proxy_http_version 1.1;',
        '    proxy_set_header Host $host;',
        '    proxy_set_header X-Real-IP $remote_addr;',
        '    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;',
        '    proxy_set_header Upgrade $http_upgrade;',
        '    proxy_set_header Connection "upgrade";',
        '  }',
        '}'
      ]
    },
    {
      prefix: 'systemd-service',
      label: 'Systemd unit service',
      description: 'Restart-always service template',
      scope: ['ini', 'conf'],
      body: [
        '[Unit]',
        'Description=${1:My App Service}',
        'After=network.target',
        '',
        '[Service]',
        'Type=simple',
        'User=${2:www-data}',
        'WorkingDirectory=${3:/opt/app}',
        'ExecStart=${4:/usr/bin/node server.js}',
        'Restart=always',
        'RestartSec=3',
        '',
        '[Install]',
        'WantedBy=multi-user.target'
      ]
    }
  ] satisfies EditorSnippet[],
  null,
  2
)

export const DEFAULT_EDITOR_MACROS_SCRIPT = `// User JS Macros run in an isolated Web Worker (1s timeout, no network/IPC).
// Export named functions on globalThis.macros (or return a string / { replaceSelection, replaceAll }).
// Enable "Allow User JS Macros" in Customize to run them from Quick Open (>) or Transforms.

globalThis.macros = {
  /** Wrap selected lines in double quotes and join with commas */
  quoteCsv(ctx) {
    const source = ctx.selection || ctx.text;
    const lines = source.split(/\\r?\\n/).map((l) => l.trim()).filter(Boolean);
    const out = lines.map((l) => JSON.stringify(l)).join(', ');
    return ctx.selection ? { replaceSelection: out } : { replaceAll: out };
  }
};
`

export function clampEditorFontSize(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_EDITOR_FONT_SIZE
  return Math.min(MAX_EDITOR_FONT_SIZE, Math.max(MIN_EDITOR_FONT_SIZE, Math.round(value)))
}

export function clampEditorLineHeight(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_EDITOR_LINE_HEIGHT
  return Math.min(MAX_EDITOR_LINE_HEIGHT, Math.max(MIN_EDITOR_LINE_HEIGHT, Math.round(value * 20) / 20))
}

export function clampTabSize(value: number): number {
  return TAB_SIZE_OPTIONS.includes(value as (typeof TAB_SIZE_OPTIONS)[number]) ? value : 2
}

export function clampModalDimension(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
  return Math.round(Math.min(Math.max(value, min), Math.max(min, max)))
}

export function sanitizeEditorConfig(raw: unknown): EditorConfig {
  const input = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Partial<EditorConfig>
  const rawLayout = (
    input.layout && typeof input.layout === 'object' && !Array.isArray(input.layout) ? input.layout : {}
  ) as Partial<EditorLayoutConfig>

  const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)

  return {
    theme: typeof input.theme === 'string' && isSchemeId(input.theme) ? input.theme : DEFAULT_EDITOR_CONFIG.theme,
    font: typeof input.font === 'string' && isFontId(input.font) ? input.font : DEFAULT_EDITOR_CONFIG.font,
    fontCustom: typeof input.fontCustom === 'string' ? sanitizeFontName(input.fontCustom) : '',
    fontSize: clampEditorFontSize(Number(input.fontSize)),
    lineHeight: clampEditorLineHeight(Number(input.lineHeight)),
    tabSize: clampTabSize(Number(input.tabSize)),
    indentMode: input.indentMode === 'tabs' ? 'tabs' : 'spaces',
    wordWrap: bool(input.wordWrap, DEFAULT_EDITOR_CONFIG.wordWrap),
    autoCloseBrackets: bool(input.autoCloseBrackets, DEFAULT_EDITOR_CONFIG.autoCloseBrackets),
    lintOnType: bool(input.lintOnType, DEFAULT_EDITOR_CONFIG.lintOnType),
    formatOnSave: bool(input.formatOnSave, DEFAULT_EDITOR_CONFIG.formatOnSave),
    trimTrailingWhitespaceOnSave: bool(
      input.trimTrailingWhitespaceOnSave,
      DEFAULT_EDITOR_CONFIG.trimTrailingWhitespaceOnSave
    ),
    keymap: input.keymap === 'vim' ? 'vim' : 'default',
    enableUserMacros: bool(input.enableUserMacros, DEFAULT_EDITOR_CONFIG.enableUserMacros),
    layout: {
      showTabBar: bool(rawLayout.showTabBar, DEFAULT_EDITOR_CONFIG.layout.showTabBar),
      showToolbar: bool(rawLayout.showToolbar, DEFAULT_EDITOR_CONFIG.layout.showToolbar),
      showStatusBar: bool(rawLayout.showStatusBar, DEFAULT_EDITOR_CONFIG.layout.showStatusBar),
      showLineNumbers: bool(rawLayout.showLineNumbers, DEFAULT_EDITOR_CONFIG.layout.showLineNumbers),
      showFoldGutter: bool(rawLayout.showFoldGutter, DEFAULT_EDITOR_CONFIG.layout.showFoldGutter),
      showWhitespace: bool(rawLayout.showWhitespace, DEFAULT_EDITOR_CONFIG.layout.showWhitespace),
      highlightActiveLine: bool(rawLayout.highlightActiveLine, DEFAULT_EDITOR_CONFIG.layout.highlightActiveLine),
      defaultFullscreen: bool(rawLayout.defaultFullscreen, DEFAULT_EDITOR_CONFIG.layout.defaultFullscreen),
      modalWidth:
        typeof rawLayout.modalWidth === 'number' && Number.isFinite(rawLayout.modalWidth) && rawLayout.modalWidth >= MIN_MODAL_WIDTH
          ? Math.round(rawLayout.modalWidth)
          : null,
      modalHeight:
        typeof rawLayout.modalHeight === 'number' && Number.isFinite(rawLayout.modalHeight) && rawLayout.modalHeight >= MIN_MODAL_HEIGHT
          ? Math.round(rawLayout.modalHeight)
          : null
    }
  }
}

export function parseEditorConfigJson(
  rawJson: string | null | undefined
): { ok: true; config: EditorConfig } | { ok: false; error: string } {
  if (!rawJson || !rawJson.trim()) {
    return { ok: true, config: sanitizeEditorConfig({}) }
  }
  try {
    const parsed = JSON.parse(rawJson) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Editor config must be a JSON object.' }
    }
    return { ok: true, config: sanitizeEditorConfig(parsed) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Invalid JSON syntax.' }
  }
}

export function parseEditorSnippetsJson(
  rawJson: string | null | undefined
): { ok: true; snippets: EditorSnippet[] } | { ok: false; error: string } {
  if (!rawJson || !rawJson.trim()) {
    return { ok: true, snippets: [] }
  }
  try {
    const parsed = JSON.parse(rawJson) as unknown
    if (!Array.isArray(parsed)) {
      return { ok: false, error: 'Snippets must be a JSON array.' }
    }
    const snippets: EditorSnippet[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const candidate = item as Partial<EditorSnippet>
      if (typeof candidate.prefix !== 'string' || !candidate.prefix.trim()) continue
      const bodyValid =
        typeof candidate.body === 'string' ||
        (Array.isArray(candidate.body) && candidate.body.every((line) => typeof line === 'string'))
      if (!bodyValid) continue
      snippets.push({
        prefix: candidate.prefix.trim(),
        label: typeof candidate.label === 'string' ? candidate.label : undefined,
        description: typeof candidate.description === 'string' ? candidate.description : undefined,
        body: candidate.body!,
        scope: Array.isArray(candidate.scope)
          ? candidate.scope.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          : undefined
      })
    }
    return { ok: true, snippets }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Invalid snippets JSON.' }
  }
}

/** Extracts exported macro function names from user macro script via safe regex scan for UI listing. */
export function extractMacroNames(script: string): string[] {
  const names = new Set<string>()
  // Match `macros.foo = ...` or object keys inside `macros = { foo(...) { ... }, bar: (...) => ... }`
  const assignRe = /(?:globalThis\.)?macros\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=/g
  for (const match of script.matchAll(assignRe)) {
    if (match[1]) names.add(match[1])
  }
  const blockMatch = script.match(/(?:globalThis\.)?macros\s*=\s*\{([\s\S]*?)\n\}/)
  if (blockMatch?.[1]) {
    const propRe = /(?:^|\n)\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:\([^)]*\)\s*\{|:\s*(?:function|\([^)]*\)\s*=>|[A-Za-z_$]))/g
    for (const m of blockMatch[1].matchAll(propRe)) {
      if (m[1]) names.add(m[1])
    }
  }
  return [...names]
}

export function getMediumModalSize(viewportWidth = 1280, viewportHeight = 800): { width: number; height: number } {
  const safeW = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1280
  const safeH = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800
  const width = Math.round(Math.min(Math.max(safeW * 0.68, 560), 960, Math.max(MIN_MODAL_WIDTH, safeW - 32)))
  const height = Math.round(Math.min(Math.max(safeH * 0.72, 420), 660, Math.max(MIN_MODAL_HEIGHT, safeH - 32)))
  return { width, height }
}
