import { defineStore } from 'pinia'
import { isDirtyUiPref, readStored, writeStored } from '../utils/uiPref'
import {
  DEFAULT_EDITOR_CONFIG,
  DEFAULT_EDITOR_CUSTOM_CSS,
  DEFAULT_EDITOR_MACROS_SCRIPT,
  DEFAULT_EDITOR_SNIPPETS_JSON,
  EDITOR_CONFIG_KEY,
  EDITOR_CSS_KEY,
  EDITOR_MACROS_KEY,
  EDITOR_SNIPPETS_KEY,
  extractMacroNames,
  parseEditorConfigJson,
  parseEditorSnippetsJson,
  sanitizeEditorConfig,
  type EditorConfig,
  type EditorLayoutConfig,
  type EditorSnippet
} from '../utils/editorConfig'

interface EditorPrefsState {
  config: EditorConfig
  customCss: string
  snippetsRaw: string
  macrosScript: string
}

function loadConfig(): EditorConfig {
  const parsed = parseEditorConfigJson(readStored(EDITOR_CONFIG_KEY))
  return parsed.ok ? parsed.config : sanitizeEditorConfig({})
}

function loadCustomCss(): string {
  return readStored(EDITOR_CSS_KEY) ?? DEFAULT_EDITOR_CUSTOM_CSS
}

function loadSnippetsRaw(): string {
  return readStored(EDITOR_SNIPPETS_KEY) ?? DEFAULT_EDITOR_SNIPPETS_JSON
}

function loadMacrosScript(): string {
  return readStored(EDITOR_MACROS_KEY) ?? DEFAULT_EDITOR_MACROS_SCRIPT
}

export const useEditorPrefsStore = defineStore('editorPrefs', {
  state: (): EditorPrefsState => ({
    config: loadConfig(),
    customCss: loadCustomCss(),
    snippetsRaw: loadSnippetsRaw(),
    macrosScript: loadMacrosScript()
  }),

  getters: {
    configJson: (state): string => JSON.stringify(state.config, null, 2),
    snippets: (state): EditorSnippet[] => {
      const parsed = parseEditorSnippetsJson(state.snippetsRaw)
      return parsed.ok ? parsed.snippets : []
    },
    macroNames: (state): string[] => extractMacroNames(state.macrosScript)
  },

  actions: {
    persistConfig(): void {
      writeStored(EDITOR_CONFIG_KEY, JSON.stringify(this.config, null, 2))
    },

    updateConfig(patch: Partial<EditorConfig>): void {
      this.config = sanitizeEditorConfig({
        ...this.config,
        ...patch,
        layout: {
          ...this.config.layout,
          ...(patch.layout ?? {})
        }
      })
      this.persistConfig()
    },

    updateLayout(patch: Partial<EditorLayoutConfig>): void {
      this.config = sanitizeEditorConfig({
        ...this.config,
        layout: {
          ...this.config.layout,
          ...patch
        }
      })
      this.persistConfig()
    },

    applyJsonConfig(rawJson: string): { ok: true } | { ok: false; error: string } {
      const parsed = parseEditorConfigJson(rawJson)
      if (!parsed.ok) return parsed
      this.config = parsed.config
      this.persistConfig()
      return { ok: true }
    },

    applyCustomCss(css: string): void {
      this.customCss = css
      writeStored(EDITOR_CSS_KEY, css)
    },

    applySnippetsJson(rawJson: string): { ok: true } | { ok: false; error: string } {
      const parsed = parseEditorSnippetsJson(rawJson)
      if (!parsed.ok) return parsed
      this.snippetsRaw = rawJson
      writeStored(EDITOR_SNIPPETS_KEY, rawJson)
      return { ok: true }
    },

    applyMacrosScript(script: string): void {
      this.macrosScript = script
      writeStored(EDITOR_MACROS_KEY, script)
    },

    resetAll(): void {
      this.config = sanitizeEditorConfig(DEFAULT_EDITOR_CONFIG)
      this.customCss = DEFAULT_EDITOR_CUSTOM_CSS
      this.snippetsRaw = DEFAULT_EDITOR_SNIPPETS_JSON
      this.macrosScript = DEFAULT_EDITOR_MACROS_SCRIPT
      this.persistConfig()
      writeStored(EDITOR_CSS_KEY, this.customCss)
      writeStored(EDITOR_SNIPPETS_KEY, this.snippetsRaw)
      writeStored(EDITOR_MACROS_KEY, this.macrosScript)
    },

    hydrateFromPrefs(prefs: Record<string, string>): void {
      if (typeof prefs[EDITOR_CONFIG_KEY] === 'string' && !isDirtyUiPref(EDITOR_CONFIG_KEY)) {
        const parsed = parseEditorConfigJson(prefs[EDITOR_CONFIG_KEY])
        if (parsed.ok) this.config = parsed.config
      }
      if (typeof prefs[EDITOR_CSS_KEY] === 'string' && !isDirtyUiPref(EDITOR_CSS_KEY)) {
        this.customCss = prefs[EDITOR_CSS_KEY]
      }
      if (typeof prefs[EDITOR_SNIPPETS_KEY] === 'string' && !isDirtyUiPref(EDITOR_SNIPPETS_KEY)) {
        this.snippetsRaw = prefs[EDITOR_SNIPPETS_KEY]
      }
      if (typeof prefs[EDITOR_MACROS_KEY] === 'string' && !isDirtyUiPref(EDITOR_MACROS_KEY)) {
        this.macrosScript = prefs[EDITOR_MACROS_KEY]
      }
    }
  }
})
