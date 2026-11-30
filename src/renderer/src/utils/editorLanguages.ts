import type { Extension } from '@codemirror/state'

export interface EditorLanguageEntry {
  id: string
  label: string
  load: () => Promise<Extension>
}

async function legacy(loader: () => Promise<{ [key: string]: unknown }>, exportName: string): Promise<Extension> {
  const [{ StreamLanguage }, mod] = await Promise.all([import('@codemirror/language'), loader()])
  const parser = mod[exportName]
  return StreamLanguage.define(parser as Parameters<typeof StreamLanguage.define>[0])
}

export const EDITOR_LANGUAGES: EditorLanguageEntry[] = [
  { id: 'plaintext', label: 'Plain Text', load: async () => [] },
  {
    id: 'json',
    label: 'JSON',
    load: async () => (await import('@codemirror/lang-json')).json()
  },
  {
    id: 'yaml',
    label: 'YAML',
    load: async () => (await import('@codemirror/lang-yaml')).yaml()
  },
  {
    id: 'shell',
    label: 'Shell / Bash',
    load: () => legacy(() => import('@codemirror/legacy-modes/mode/shell'), 'shell')
  },
  {
    id: 'nginx',
    label: 'Nginx',
    load: () => legacy(() => import('@codemirror/legacy-modes/mode/nginx'), 'nginx')
  },
  {
    id: 'dockerfile',
    label: 'Dockerfile',
    load: () => legacy(() => import('@codemirror/legacy-modes/mode/dockerfile'), 'dockerFile')
  },
  {
    id: 'ini',
    label: 'INI / Conf / Env',
    load: () => legacy(() => import('@codemirror/legacy-modes/mode/properties'), 'properties')
  },
  {
    id: 'toml',
    label: 'TOML',
    load: () => legacy(() => import('@codemirror/legacy-modes/mode/toml'), 'toml')
  },
  {
    id: 'javascript',
    label: 'JavaScript',
    load: async () => (await import('@codemirror/lang-javascript')).javascript({ jsx: true })
  },
  {
    id: 'typescript',
    label: 'TypeScript',
    load: async () => (await import('@codemirror/lang-javascript')).javascript({ jsx: true, typescript: true })
  },
  {
    id: 'html',
    label: 'HTML / Vue',
    load: async () => (await import('@codemirror/lang-html')).html()
  },
  {
    id: 'css',
    label: 'CSS / SCSS',
    load: async () => (await import('@codemirror/lang-css')).css()
  },
  {
    id: 'markdown',
    label: 'Markdown',
    load: async () => (await import('@codemirror/lang-markdown')).markdown()
  },
  {
    id: 'python',
    label: 'Python',
    load: async () => (await import('@codemirror/lang-python')).python()
  },
  {
    id: 'sql',
    label: 'SQL',
    load: async () => (await import('@codemirror/lang-sql')).sql()
  },
  {
    id: 'xml',
    label: 'XML / SVG',
    load: async () => (await import('@codemirror/lang-xml')).xml()
  },
  {
    id: 'powershell',
    label: 'PowerShell',
    load: () => legacy(() => import('@codemirror/legacy-modes/mode/powershell'), 'powerShell')
  }
]

const BY_ID = new Map(EDITOR_LANGUAGES.map((entry) => [entry.id, entry]))

const EXT_TO_LANG: Record<string, string> = {
  json: 'json',
  jsonc: 'json',
  yml: 'yaml',
  yaml: 'yaml',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  fish: 'shell',
  conf: 'nginx',
  cfg: 'ini',
  ini: 'ini',
  env: 'ini',
  properties: 'ini',
  service: 'ini',
  timer: 'ini',
  socket: 'ini',
  toml: 'toml',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescript',
  html: 'html',
  htm: 'html',
  vue: 'html',
  svelte: 'html',
  css: 'css',
  scss: 'css',
  less: 'css',
  md: 'markdown',
  markdown: 'markdown',
  py: 'python',
  sql: 'sql',
  xml: 'xml',
  svg: 'xml',
  plist: 'xml',
  ps1: 'powershell',
  psm1: 'powershell'
}

export function detectLanguageId(filePath: string | null | undefined): string {
  if (!filePath) return 'plaintext'
  const base = (filePath.split(/[\\/]/).pop() || filePath).toLowerCase()
  if (base === 'dockerfile' || base.startsWith('dockerfile.')) return 'dockerfile'
  if (base === 'nginx.conf' || base.endsWith('.nginx') || filePath.toLowerCase().includes('/nginx/')) return 'nginx'
  if (base === '.env' || base.startsWith('.env.')) return 'ini'
  if (base === '.bashrc' || base === '.zshrc' || base === '.profile' || base === '.bash_profile') return 'shell'
  if (base === '.prettierrc' || base === '.eslintrc' || base === '.babelrc') return 'json'
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return 'plaintext'
  const ext = base.slice(dot + 1)
  return EXT_TO_LANG[ext] ?? 'plaintext'
}

export function getEditorLanguage(id: string): EditorLanguageEntry {
  return BY_ID.get(id) ?? EDITOR_LANGUAGES[0]
}
