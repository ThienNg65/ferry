import { describe, expect, it } from 'vitest'
import {
  extractMacroNames,
  getMediumModalSize,
  parseEditorConfigJson,
  parseEditorSnippetsJson,
  sanitizeEditorConfig
} from '../editorConfig'
import { sanitizeEditorCustomCss } from '../editorCustomCss'
import { lintDocumentText } from '../editorDiagnostics'
import { detectLanguageId } from '../editorLanguages'
import {
  convertLineEndings,
  decodeBase64Utf8,
  dedupeLines,
  encodeBase64Utf8,
  formatJsonText,
  minifyJsonText,
  sortLines,
  trimTrailingWhitespace
} from '../editorTransforms'

describe('editorConfig', () => {
  it('clamps out-of-range values and falls back on invalid keys', () => {
    const cfg = sanitizeEditorConfig({
      theme: 'nonexistent',
      fontSize: 999,
      lineHeight: 0.2,
      tabSize: 7,
      indentMode: 'tabs',
      keymap: 'vim',
      layout: { showToolbar: false, modalWidth: 200 }
    })
    expect(cfg.theme).toBe('ferry')
    expect(cfg.fontSize).toBe(48)
    expect(cfg.lineHeight).toBe(1.1)
    expect(cfg.tabSize).toBe(2)
    expect(cfg.indentMode).toBe('tabs')
    expect(cfg.keymap).toBe('vim')
    expect(cfg.layout.showToolbar).toBe(false)
    expect(cfg.layout.modalWidth).toBeNull()
  })

  it('rejects non-object JSON configs cleanly', () => {
    expect(parseEditorConfigJson('[1, 2]').ok).toBe(false)
    expect(parseEditorConfigJson('{bad').ok).toBe(false)
    const ok = parseEditorConfigJson('{"tabSize":4,"wordWrap":false}')
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.config.tabSize).toBe(4)
      expect(ok.config.wordWrap).toBe(false)
    }
  })

  it('parses snippets and extracts macro names', () => {
    const snips = parseEditorSnippetsJson('[{"prefix":"p1","body":["a","b"],"scope":["yaml"]}]')
    expect(snips.ok).toBe(true)
    if (snips.ok) expect(snips.snippets).toHaveLength(1)

    const names = extractMacroNames('globalThis.macros = {\n  upper(ctx) { return ctx.text },\n  slug: (ctx) => ctx.text\n}\nmacros.extra = () => ""')
    expect(names.sort()).toEqual(['extra', 'slug', 'upper'])
  })

  it('computes bounded medium modal dimensions', () => {
    const med = getMediumModalSize(1440, 900)
    expect(med.width).toBeGreaterThanOrEqual(560)
    expect(med.width).toBeLessThanOrEqual(960)
    expect(med.height).toBeGreaterThanOrEqual(420)
    expect(med.height).toBeLessThanOrEqual(660)
  })
})

describe('editorLanguages', () => {
  it('detects DevOps and web languages from paths', () => {
    expect(detectLanguageId('/etc/nginx/nginx.conf')).toBe('nginx')
    expect(detectLanguageId('/app/Dockerfile.prod')).toBe('dockerfile')
    expect(detectLanguageId('/app/.env.production')).toBe('ini')
    expect(detectLanguageId('/app/docker-compose.yml')).toBe('yaml')
    expect(detectLanguageId('/usr/local/bin/deploy.sh')).toBe('shell')
    expect(detectLanguageId('src/main.ts')).toBe('typescript')
    expect(detectLanguageId('query.sql')).toBe('sql')
  })
})

describe('editorDiagnostics', () => {
  it('detects JSON errors, YAML tabs, Nginx brace mismatches, and INI duplicates without false positives', () => {
    expect(lintDocumentText('{"a": 1}', 'json')).toHaveLength(0)
    expect(lintDocumentText('{"a": }', 'json')).toHaveLength(1)

    expect(lintDocumentText('key: |\n  line1\n  line2\n  helm: {{ .Values.x }}', 'yaml')).toHaveLength(0)
    expect(lintDocumentText('root:\n\tchild: 1', 'yaml')).toHaveLength(1)

    expect(lintDocumentText('server {\n  listen 80;\n}', 'nginx')).toHaveLength(0)
    expect(lintDocumentText('server {\n  listen 80;', 'nginx')).toHaveLength(1)

    expect(lintDocumentText('PORT=3000\nPORT=4000', 'ini')).toHaveLength(1)
  })
})

describe('editorTransforms & customCss', () => {
  it('formats, minifies, sorts, dedupes, and encodes UTF-8 Base64', () => {
    const fmt = formatJsonText('{"a":1}', 2)
    expect(fmt).toEqual({ ok: true, text: '{\n  "a": 1\n}\n' })
    expect(minifyJsonText('{\n  "a": 1\n}')).toEqual({ ok: true, text: '{"a":1}' })
    expect(sortLines('b\na\nc')).toBe('a\nb\nc')
    expect(dedupeLines('a\na\nb')).toBe('a\nb')
    expect(trimTrailingWhitespace('hello   \nworld\t')).toBe('hello\nworld')
    expect(convertLineEndings('a\nb', 'CRLF')).toBe('a\r\nb')
    expect(decodeBase64Utf8(encodeBase64Utf8('Ferry 🚀'))).toBe('Ferry 🚀')
  })

  it('strips @import and external http(s) url() from custom CSS', () => {
    const safe = sanitizeEditorCustomCss('@import url("https://evil.test/x.css"); .cm-editor { background: url(https://evil.test/bg.png); color: red; }')
    expect(safe).not.toContain('https://')
    expect(safe).toContain('color: red;')
  })
})
