const STYLE_ELEMENT_ID = 'ferry-editor-user-css'

/**
 * Keeps custom CSS inside the editor's generated @scope block.
 * Rejects CSS escapes and malformed block structure rather than attempting
 * to normalize syntax that could escape the wrapper.
 */
export function sanitizeEditorCustomCss(rawCss: string): string {
  if (rawCss.includes('\\')) return ''
  if (/@(?:-moz-)?import\b|\b(?:url|image-set)\s*\(/i.test(rawCss)) {
    rawCss = rawCss
      .replace(/@import\s+[^;]+;?/gi, '/* @import blocked for offline privacy */')
      .replace(/\b(?:url|image-set)\s*\([^)]*\)/gi, 'none')
  }

  let depth = 0
  let quote: '"' | "'" | null = null
  let inComment = false

  for (let i = 0; i < rawCss.length; i++) {
    const char = rawCss[i]
    const next = rawCss[i + 1]

    if (inComment) {
      if (char === '*' && next === '/') {
        inComment = false
        i++
      }
      continue
    }
    if (quote) {
      if (char === quote) quote = null
      continue
    }
    if (char === '/' && next === '*') {
      inComment = true
      i++
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '{') depth++
    if (char === '}' && --depth < 0) return ''
  }

  if (quote || inComment || depth !== 0) return ''
  return rawCss
}

export function applyEditorCustomCss(rawCss: string | null): void {
  if (typeof document === 'undefined') return
  let el = document.getElementById(STYLE_ELEMENT_ID) as HTMLStyleElement | null
  if (!rawCss || !rawCss.trim()) {
    el?.remove()
    return
  }
  const safeCss = sanitizeEditorCustomCss(rawCss)
  if (!safeCss) {
    el?.remove()
    return
  }
  if (!el) {
    el = document.createElement('style')
    el.id = STYLE_ELEMENT_ID
    document.head.appendChild(el)
  }
  el.textContent = `@scope (#ferry-editor-surface) {\n${safeCss}\n}`
}

export function removeEditorCustomCss(): void {
  if (typeof document === 'undefined') return
  document.getElementById(STYLE_ELEMENT_ID)?.remove()
}
