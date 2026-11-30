const STYLE_ELEMENT_ID = 'ferry-editor-user-css'

/**
 * Strips `@import` rules and external `http:`/`https:`/`//` `url(...)` references
 * so user CSS stays strictly offline per PRIVACY.md.
 */
export function sanitizeEditorCustomCss(rawCss: string): string {
  return rawCss
    .replace(/@import\s+[^;]+;?/gi, '/* @import blocked for offline privacy */')
    .replace(/url\(\s*(['"]?)\s*(?:https?:|\/\/)[^)]*\1\s*\)/gi, 'none')
}

export function applyEditorCustomCss(rawCss: string | null): void {
  if (typeof document === 'undefined') return
  let el = document.getElementById(STYLE_ELEMENT_ID) as HTMLStyleElement | null
  if (!rawCss || !rawCss.trim()) {
    el?.remove()
    return
  }
  const safeCss = sanitizeEditorCustomCss(rawCss)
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
