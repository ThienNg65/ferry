import { defineStore } from 'pinia'
import { INVOKE_CHANNELS, type WindowThemeSyncInput } from '@shared/contract'
import { invoke } from '../api'
import { useEditorPrefsStore } from './editorPrefs.store'
import { clearDirtyUiPrefs, isDirtyUiPref, readStored, writeStored } from '../utils/uiPref'
import { clampColumnWidth, parseColumnPrefs, type ColumnKey, type ColumnPrefs } from '../utils/columnPrefs'
import { generateAnalogousHex, generateShadeRamp, isWarmAccent } from '../utils/colorRamp'
import {
  DEFAULT_FONT_ID,
  DEFAULT_FONT_SIZE,
  DEFAULT_LINE_HEIGHT,
  DEFAULT_SCHEME_ID,
  buildFontFamily,
  clampFontSize,
  clampLineHeight,
  isFontId,
  isSchemeId,
  resolveTheme,
  type TerminalTheme
} from '../utils/terminalAppearance'

const TERM_SCHEME_KEY = 'ferry:ui:terminalScheme'
const TERM_FONT_KEY = 'ferry:ui:terminalFont'
const TERM_FONT_CUSTOM_KEY = 'ferry:ui:terminalFontCustom'
const TERM_FONT_SIZE_KEY = 'ferry:ui:terminalFontSize'
const TERM_LINE_HEIGHT_KEY = 'ferry:ui:terminalLineHeight'

export interface TerminalAppearance {
  fontFamily: string
  fontSize: number
  lineHeight: number
  theme: TerminalTheme
}

function loadScrollback(): number {
  const stored = Number(readStored(TERM_SCROLLBACK_KEY))
  return SCROLLBACK_OPTIONS.includes(stored) ? stored : 5000
}

const STORAGE_KEY = 'ferry:ui:showLocalPane'
const PERMISSIONS_DISPLAY_KEY = 'ferry:ui:permissionsDisplay'
const DENSITY_KEY = 'ferry:ui:density'
const SHORTEN_PATH_KEY = 'ferry:ui:shortenPath'
const SHOW_HIDDEN_KEY = 'ferry:ui:showHidden'
const TERM_SCROLLBACK_KEY = 'ferry:ui:terminalScrollback'
const TERM_PREDICTIVE_ECHO_KEY = 'ferry:ui:terminalPredictiveEcho'
export const SCROLLBACK_OPTIONS = [1000, 5000, 10000, 50000]
const COLUMNS_KEY = 'ferry:ui:columns'
const THEME_KEY = 'ferry:ui:theme'
const DOCK_HEIGHT_KEY = 'ferry:ui:dockHeight'
const DOCK_POSITION_KEY = 'ferry:ui:dockPosition'
const DOCK_WIDTH_KEY = 'ferry:ui:dockWidth'
const ACCENT_KEY = 'ferry:ui:accentColor'
const LOCAL_PANE_WIDTH_KEY = 'ferry:ui:localPaneWidth'
const GLASS_UI_KEY = 'ferry:ui:glassUi'
const GLASS_PROMO_DISMISSED_KEY = 'ferry:ui:glassUiPromoDismissed'
const COMPANION_LAYOUT_KEY = 'ferry:ui:companionLayoutMode'
const LAYOUT_PRESET_KEY = 'ferry:ui:layoutPreset'
const SHOW_ACTIVITY_RAIL_KEY = 'ferry:ui:showActivityRail'
const SITES_SIDEBAR_ENABLED_KEY = 'ferry:ui:sitesSidebarEnabled'
const SITES_SIDEBAR_PINNED_KEY = 'ferry:ui:sitesSidebarPinned'
const SITES_SIDEBAR_WIDTH_KEY = 'ferry:ui:sitesSidebarWidth'
const TOOL_PLACEMENT_KEY = 'ferry:ui:toolPlacement'
const LAYOUT_PICKER_SEEN_KEY = 'ferry:ui:layoutPickerSeen'
/** Matches this app's own default `--color-brand-500` (see main.css) — picking this preset is a no-op vs. today's look. */
export const DEFAULT_ACCENT_COLOR = '#0a84ff'
export const DEFAULT_LOCAL_PANE_WIDTH = 50
/** Below this pane width the file-pane header wraps to two rows; the narrower pane decides for both so the headers stay level. */
export const COMPACT_HEADER_PX = 520
const DEFAULT_CONNECT_VIEW_KEY = 'ferry:ui:defaultConnectView'

export type DefaultConnectView = 'files' | 'terminal'

function loadDefaultConnectView(): DefaultConnectView {
  const stored = readStored(DEFAULT_CONNECT_VIEW_KEY)
  if (stored === 'files' || stored === 'terminal') {
    return stored
  }
  const hasExistingPrefs =
    readStored('ferry:ui:layoutPreset') !== null ||
    readStored('ferry:ui:showLocalPane') !== null ||
    readStored('ferry:ui:sitesSidebarPinned') !== null
  return hasExistingPrefs ? 'files' : 'terminal'
}
export const NARROW_TOOLBAR_PX = 360
/** Width reported for a pane that is collapsed or not yet measured, so it never forces the compact layout. */
export const UNMEASURED_PANE_WIDTH = 100_000

export type PermissionsDisplay = 'technical' | 'friendly'
export type Theme = 'light' | 'dark'
export type Density = 'compact' | 'comfortable'
export type DockPosition = 'bottom' | 'right'
export type CompanionLayoutMode = 'split' | 'overlay'
export type LayoutPreset = 'workbench' | 'classic' | 'custom'
export type ToolPlacement = 'bottom' | 'right' | 'full'
export type SitesSidebarMode = 'page' | 'auto' | 'pinned'
export type CompactSurface =
  | 'sites'
  | 'files'
  | 'terminal'
  | 'tail'
  | 'monitor'
  | 'tunnels'
  | 'transfers'
  | 'activity'
  | 'edits'

export interface LayoutSnapshot {
  layoutPreset: LayoutPreset
  showActivityRail: boolean
  sitesSidebarEnabled: boolean
  sitesSidebarPinned: boolean
  showLocalPane: boolean
  toolPlacement: ToolPlacement
  dockPosition: DockPosition
}

export const MIN_SITES_SIDEBAR_WIDTH = 220
export const DEFAULT_SITES_SIDEBAR_WIDTH = 268
export const MAX_SITES_SIDEBAR_WIDTH = 420

export function clampSitesSidebarWidth(px: number): number {
  const safe = Number.isFinite(px) && px > 0 ? px : DEFAULT_SITES_SIDEBAR_WIDTH
  return Math.min(Math.max(Math.round(safe), MIN_SITES_SIDEBAR_WIDTH), MAX_SITES_SIDEBAR_WIDTH)
}

/** The dock's pre-resize default (matches the old fixed `h-56`) — zero regression for existing users. */
export const MIN_DOCK_HEIGHT = 224
/** Cap the dock at a fraction of the window so it never feels like it's "taking over". */
export const MAX_DOCK_HEIGHT_RATIO = 0.7
/** Reserve space for site tab bar + toolbar/path bar + status bar above the dock. */
const RESERVED_CHROME_HEIGHT = 224

export const MIN_DOCK_WIDTH = 320
export const DEFAULT_DOCK_WIDTH = 460
export const MAX_DOCK_WIDTH_RATIO = 0.6

/**
 * Clamps a candidate dock height to [MIN_DOCK_HEIGHT, the smaller of 70% of
 * the window or (window − reserved chrome)] — pure so it's unit-testable and
 * reusable from both the store's init and a window-resize re-clamp.
 */
export function clampDockHeight(value: number, windowInnerHeight: number): number {
  const max = Math.max(
    MIN_DOCK_HEIGHT,
    Math.min(windowInnerHeight * MAX_DOCK_HEIGHT_RATIO, windowInnerHeight - RESERVED_CHROME_HEIGHT)
  )
  return Math.min(Math.max(value, MIN_DOCK_HEIGHT), max)
}

/** Clamps a candidate right-dock width to [MIN_DOCK_WIDTH, round(60% of window width)]. */
export function clampDockWidth(value: number, windowInnerWidth: number): number {
  const safeWindowWidth = Number.isFinite(windowInnerWidth) && windowInnerWidth > 0 ? windowInnerWidth : 1280
  const max = Math.max(MIN_DOCK_WIDTH, Math.round(safeWindowWidth * MAX_DOCK_WIDTH_RATIO))
  const safeValue = Number.isFinite(value) ? value : DEFAULT_DOCK_WIDTH
  return Math.min(Math.max(safeValue, MIN_DOCK_WIDTH), max)
}

function loadDockHeight(): number {
  const stored = Number(readStored(DOCK_HEIGHT_KEY))
  const initial = Number.isFinite(stored) && stored > 0 ? stored : MIN_DOCK_HEIGHT
  return clampDockHeight(initial, window.innerHeight)
}

function loadDockPosition(): DockPosition {
  return readStored(DOCK_POSITION_KEY) === 'right' ? 'right' : 'bottom'
}

function loadDockWidth(): number {
  const stored = Number(readStored(DOCK_WIDTH_KEY))
  const initial = Number.isFinite(stored) && stored > 0 ? stored : DEFAULT_DOCK_WIDTH
  const width = typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth : 1280
  return clampDockWidth(initial, width)
}

function loadLayoutPreset(): LayoutPreset {
  const stored = readStored(LAYOUT_PRESET_KEY)
  if (stored === 'classic' || stored === 'custom' || stored === 'workbench') return stored
  return 'workbench'
}

function loadToolPlacement(): ToolPlacement {
  const stored = readStored(TOOL_PLACEMENT_KEY)
  if (stored === 'bottom' || stored === 'right' || stored === 'full') return stored
  return loadDockPosition()
}

function loadSitesSidebarWidth(): number {
  const stored = Number(readStored(SITES_SIDEBAR_WIDTH_KEY))
  return clampSitesSidebarWidth(stored)
}

interface UiState {
  showLocalPane: boolean
  permissionsDisplay: PermissionsDisplay
  density: Density
  shortenPath: boolean
  showHidden: boolean
  terminalScrollback: number
  terminalPredictiveEcho: boolean
  columns: ColumnPrefs
  theme: Theme
  dockHeight: number
  dockPosition: DockPosition
  dockWidth: number
  accentColor: string
  localPaneWidth: number
  glassUiEnabled: boolean
  glassUiPromoDismissed: boolean
  companionLayoutMode: CompanionLayoutMode
  terminalScheme: string
  terminalFont: string
  terminalFontCustom: string
  terminalFontSize: number
  terminalZoomDelta: number
  terminalLineHeight: number
  defaultConnectView: DefaultConnectView
  layoutPreset: LayoutPreset
  showActivityRail: boolean
  sitesSidebarEnabled: boolean
  sitesSidebarPinned: boolean
  sitesSidebarWidth: number
  toolPlacement: ToolPlacement
  layoutPickerSeen: boolean
  /** Live open state of the Left Sites Sidebar when connected (per-launch, not persisted). */
  sitesSidebarOpen: boolean
  /** Active full-screen surface in compact (< 768px) mode (per-launch, not persisted). */
  compactSurface: CompactSurface
  /** Active file pane in compact (< 768px) mode (per-launch, not persisted). */
  compactFileSide: 'local' | 'remote'
  /** Which file pane the user last interacted with — per-launch layout state, not persisted. */
  activePane: 'local' | 'remote'
  /** Measured header width of each file pane (per-launch layout state, not persisted). */
  paneWidth: Record<'local' | 'remote', number>
}

function loadPermissionsDisplay(): PermissionsDisplay {
  return readStored(PERMISSIONS_DISPLAY_KEY) === 'technical' ? 'technical' : 'friendly'
}

function loadDensity(): Density {
  return readStored(DENSITY_KEY) === 'compact' ? 'compact' : 'comfortable'
}

function systemPrefersDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
}

function loadTheme(): Theme {
  const stored = readStored(THEME_KEY)
  if (stored === 'light' || stored === 'dark') return stored
  return systemPrefersDark() ? 'dark' : 'light'
}

function resolveCssColor(token: string): string {
  const styles = getComputedStyle(document.documentElement)
  if (typeof document.documentElement.appendChild === 'function' && typeof document.createElement === 'function') {
    const probe = document.createElement('span')
    if (probe && probe.style) {
      probe.style.color = `var(${token})`
      probe.style.display = 'none'
      document.documentElement.appendChild(probe)
      const computed = getComputedStyle(probe).color?.trim()
      probe.remove?.()
      if (computed) return computed
    }
  }
  return styles.getPropertyValue(token).trim()
}

/** Converts `--ferry-caption-bg` (when `.ferry-glass` is active) or `--ui-bg-muted` into a Win32 COLORREF (`0x00BBGGRR`) so the Win11 titlebar matches `SiteTabBar`. */
function resolveCaptionColorRef(theme: Theme): number {
  const isGlass = document.documentElement.classList.contains('ferry-glass')
  const fallback = isGlass
    ? (theme === 'dark' ? 0x0d0a09 : 0xf2eeec)
    : (theme === 'dark' ? 0x0d0a09 : 0xf2eeec)
  try {
    const raw = resolveCssColor('--ferry-caption-bg') || resolveCssColor('--ui-bg-muted')
    if (!raw || (typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && !CSS.supports('color', raw))) {
      return fallback
    }
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const ctx = canvas.getContext('2d')
    if (!ctx) return fallback
    // Two-sentinel guard: Canvas 2D silently ignores unparseable fillStyle assignments, leaving the previous color.
    ctx.fillStyle = '#010203'
    ctx.fillStyle = raw
    const first = ctx.fillStyle
    ctx.fillStyle = '#fefdfc'
    ctx.fillStyle = raw
    if (ctx.fillStyle !== first) return fallback
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    if (a !== 255) return fallback
    return ((b & 0xff) << 16) | ((g & 0xff) << 8) | (r & 0xff)
  } catch {
    return fallback
  }
}

function syncDocumentFavicon(glassEnabled: boolean): void {
  if (typeof document === 'undefined') return
  const link = document.querySelector?.<HTMLLinkElement>('link[rel="icon"]')
  if (!link) return
  link.type = glassEnabled ? 'image/svg+xml' : 'image/x-icon'
  link.href = glassEnabled ? './ferry-glass.svg' : './favicon-classic.ico'
}

function applyGlassUiClass(enabled: boolean): void {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('ferry-glass', enabled)
    syncDocumentFavicon(enabled)
  }
}

let accentThemeSyncTimer: ReturnType<typeof setTimeout> | null = null

function clearAccentThemeSyncTimer(): void {
  if (accentThemeSyncTimer !== null) {
    clearTimeout(accentThemeSyncTimer)
    accentThemeSyncTimer = null
  }
}

async function applyTheme(theme: Theme): Promise<void> {
  document.documentElement.classList.toggle('dark', theme === 'dark')
  document.documentElement.style.colorScheme = theme
  if (typeof window !== 'undefined' && window.api) {
    try {
      const payload: WindowThemeSyncInput = { theme, captionColor: resolveCaptionColorRef(theme) }
      await invoke<void>(INVOKE_CHANNELS.windowSyncTheme, payload)
    } catch {
      // Non-fatal in test/non-Windows environments.
    }
  }
}

const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i

function loadAccentColor(): string {
  const stored = readStored(ACCENT_KEY)
  return stored && HEX_COLOR_RE.test(stored) ? stored : DEFAULT_ACCENT_COLOR
}

/** Overrides `--ui-color-primary-*` directly (not `--color-brand-*`) — every Nuxt UI component's compiled styling resolves its `primary` semantic color through that variable at paint time (see main.css's own `--ui-primary: var(--ui-color-primary-600)`), so this is the one runtime-live override point regardless of which Tailwind build-time color the app shipped with. */
function applyAccentColor(hex: string): void {
  const ramp = generateShadeRamp(hex)
  for (const [shade, value] of Object.entries(ramp)) {
    document.documentElement.style.setProperty(`--ui-color-primary-${shade}`, value)
  }
  const warm = isWarmAccent(hex)
  // The Companion orb follows the accent unless it is warm enough to read as production/failure.
  document.documentElement.style.setProperty(
    '--ferry-companion-accent',
    warm ? '#3a7ce8' : 'var(--ui-color-primary-500)'
  )
  document.documentElement.style.setProperty('--ferry-ambient-strength', warm ? '0.68' : '1')
  document.documentElement.style.setProperty('--ferry-accent-analog', generateAnalogousHex(hex))
}

function loadLocalPaneWidth(): number {
  const stored = Number(readStored(LOCAL_PANE_WIDTH_KEY))
  return Number.isFinite(stored) && stored >= 10 && stored <= 90 ? stored : DEFAULT_LOCAL_PANE_WIDTH
}

function loadGlassUiEnabled(): boolean {
  return readStored(GLASS_UI_KEY) !== 'false'
}

function loadGlassUiPromoDismissed(): boolean {
  return readStored(GLASS_PROMO_DISMISSED_KEY) === 'true'
}

function loadTerminalScheme(): string {
  const stored = readStored(TERM_SCHEME_KEY)
  return stored && isSchemeId(stored) ? stored : DEFAULT_SCHEME_ID
}

function loadTerminalFont(): string {
  const stored = readStored(TERM_FONT_KEY)
  if (stored === 'jetbrains-mono') {
    writeStored(TERM_FONT_KEY, 'noto-sans-mono')
    return 'noto-sans-mono'
  }
  return stored && isFontId(stored) ? stored : DEFAULT_FONT_ID
}

function loadTerminalNumber(key: string, fallback: number, clamp: (n: number) => number): number {
  const raw = readStored(key)
  return raw === null || raw.trim() === '' ? fallback : clamp(Number(raw))
}

function loadTerminalPredictiveEcho(): boolean {
  return readStored(TERM_PREDICTIVE_ECHO_KEY) !== 'false'
}

/** UI-layout preferences that persist across restarts (not session/domain state). */
export const useUiStore = defineStore('ui', {
  state: (): UiState => ({
    showLocalPane: readStored(STORAGE_KEY) !== 'false',
    permissionsDisplay: loadPermissionsDisplay(),
    density: loadDensity(),
    shortenPath: readStored(SHORTEN_PATH_KEY) === 'true',
    showHidden: readStored(SHOW_HIDDEN_KEY) !== 'false',
    terminalScrollback: loadScrollback(),
    terminalPredictiveEcho: loadTerminalPredictiveEcho(),
    columns: parseColumnPrefs(readStored(COLUMNS_KEY)),
    theme: loadTheme(),
    dockHeight: loadDockHeight(),
    dockPosition: loadDockPosition(),
    dockWidth: loadDockWidth(),
    accentColor: loadAccentColor(),
    localPaneWidth: loadLocalPaneWidth(),
    glassUiEnabled: loadGlassUiEnabled(),
    glassUiPromoDismissed: loadGlassUiPromoDismissed(),
    companionLayoutMode: readStored(COMPANION_LAYOUT_KEY) === 'overlay' ? 'overlay' : 'split',
    terminalScheme: loadTerminalScheme(),
    terminalFont: loadTerminalFont(),
    terminalFontCustom: (readStored(TERM_FONT_CUSTOM_KEY) ?? '').slice(0, 60),
    terminalFontSize: loadTerminalNumber(TERM_FONT_SIZE_KEY, DEFAULT_FONT_SIZE, clampFontSize),
    terminalZoomDelta: 0,
    terminalLineHeight: loadTerminalNumber(TERM_LINE_HEIGHT_KEY, DEFAULT_LINE_HEIGHT, clampLineHeight),
    defaultConnectView: loadDefaultConnectView(),
    layoutPreset: loadLayoutPreset(),
    showActivityRail: readStored(SHOW_ACTIVITY_RAIL_KEY) !== 'false',
    sitesSidebarEnabled: readStored(SITES_SIDEBAR_ENABLED_KEY) !== 'false',
    sitesSidebarPinned: readStored(SITES_SIDEBAR_PINNED_KEY) === 'true',
    sitesSidebarWidth: loadSitesSidebarWidth(),
    toolPlacement: loadToolPlacement(),
    layoutPickerSeen: readStored(LAYOUT_PICKER_SEEN_KEY) === 'true',
    sitesSidebarOpen: readStored(SITES_SIDEBAR_PINNED_KEY) === 'true',
    compactSurface: 'sites',
    compactFileSide: 'remote',
    activePane: 'remote',
    paneWidth: { local: UNMEASURED_PANE_WIDTH, remote: UNMEASURED_PANE_WIDTH }
  }),

  getters: {
    compactHeader: (state): boolean =>
      (state.showLocalPane
        ? Math.min(state.paneWidth.local, state.paneWidth.remote)
        : state.paneWidth.remote) < COMPACT_HEADER_PX,
    sitesSidebarMode: (state): SitesSidebarMode =>
      !state.sitesSidebarEnabled ? 'page' : state.sitesSidebarPinned ? 'pinned' : 'auto',
    baseTerminalFontSize: (state): number => state.terminalFontSize,
    effectiveTerminalFontSize: (state): number =>
      clampFontSize(state.terminalFontSize + state.terminalZoomDelta),
    isTerminalZoomed: (state): boolean =>
      clampFontSize(state.terminalFontSize + state.terminalZoomDelta) !== state.terminalFontSize,
    terminalAppearance: (state): TerminalAppearance => ({
      fontFamily: buildFontFamily(state.terminalFont, state.terminalFontCustom),
      fontSize: clampFontSize(state.terminalFontSize + state.terminalZoomDelta),
      lineHeight: state.terminalLineHeight,
      theme: resolveTheme(state.terminalScheme, state.theme, state.glassUiEnabled)
    })
  },

  actions: {
    setTerminalScheme(id: string): void {
      this.terminalScheme = isSchemeId(id) ? id : DEFAULT_SCHEME_ID
      writeStored(TERM_SCHEME_KEY, this.terminalScheme)
    },

    setTerminalFont(id: string): void {
      this.terminalFont = isFontId(id) ? id : DEFAULT_FONT_ID
      writeStored(TERM_FONT_KEY, this.terminalFont)
    },

    setTerminalFontCustom(name: string): void {
      this.terminalFontCustom = name.slice(0, 60)
      writeStored(TERM_FONT_CUSTOM_KEY, this.terminalFontCustom)
    },

    setTerminalFontSize(size: number): void {
      this.terminalFontSize = clampFontSize(size)
      this.terminalZoomDelta = 0
      writeStored(TERM_FONT_SIZE_KEY, String(this.terminalFontSize))
    },

    zoomTerminalIn(): void {
      const current = clampFontSize(this.terminalFontSize + this.terminalZoomDelta)
      const next = clampFontSize(current + 1)
      this.terminalZoomDelta = next - this.terminalFontSize
    },

    zoomTerminalOut(): void {
      const current = clampFontSize(this.terminalFontSize + this.terminalZoomDelta)
      const next = clampFontSize(current - 1)
      this.terminalZoomDelta = next - this.terminalFontSize
    },

    resetTerminalZoom(): void {
      this.terminalZoomDelta = 0
    },

    setTerminalLineHeight(height: number): void {
      this.terminalLineHeight = clampLineHeight(height)
      writeStored(TERM_LINE_HEIGHT_KEY, String(this.terminalLineHeight))
    },

    resetTerminalAppearance(): void {
      this.setTerminalScheme(DEFAULT_SCHEME_ID)
      this.setTerminalFont(DEFAULT_FONT_ID)
      this.setTerminalFontCustom('')
      this.setTerminalFontSize(DEFAULT_FONT_SIZE)
      this.setTerminalLineHeight(DEFAULT_LINE_HEIGHT)
    },

    setDefaultConnectView(view: DefaultConnectView): void {
      this.defaultConnectView = view
      writeStored(DEFAULT_CONNECT_VIEW_KEY, view)
    },

    toggleLocalPane(): void {
      this.showLocalPane = !this.showLocalPane
      // A hidden pane can't be active: the window keydown fallback only serves the active pane.
      if (!this.showLocalPane && this.activePane === 'local') this.activePane = 'remote'
      writeStored(STORAGE_KEY, String(this.showLocalPane))
    },

    togglePermissionsDisplay(): void {
      this.permissionsDisplay = this.permissionsDisplay === 'friendly' ? 'technical' : 'friendly'
      writeStored(PERMISSIONS_DISPLAY_KEY, this.permissionsDisplay)
    },

    setColumnVisible(key: ColumnKey, visible: boolean): void {
      const hidden = this.columns.hidden.filter((k) => k !== key)
      this.columns = { ...this.columns, hidden: visible ? hidden : [...hidden, key] }
      this.persistColumns()
    },

    setColumnWidth(key: ColumnKey, px: number): void {
      this.columns = { ...this.columns, widths: { ...this.columns.widths, [key]: clampColumnWidth(px) } }
    },

    persistColumns(): void {
      try {
        writeStored(COLUMNS_KEY, JSON.stringify(this.columns))
      } catch {
        return
      }
    },

    setTerminalScrollback(lines: number): void {
      this.terminalScrollback = SCROLLBACK_OPTIONS.includes(lines) ? lines : 5000
      writeStored(TERM_SCROLLBACK_KEY, String(this.terminalScrollback))
    },

    setTerminalPredictiveEcho(enabled: boolean): void {
      this.terminalPredictiveEcho = enabled
      writeStored(TERM_PREDICTIVE_ECHO_KEY, String(enabled))
    },

    toggleShowHidden(): void {
      this.showHidden = !this.showHidden
      writeStored(SHOW_HIDDEN_KEY, String(this.showHidden))
    },

    /** Records a pane header's width; 0 (a hidden tab) is ignored so it cannot force the compact layout. */
    setPaneWidth(side: 'local' | 'remote', width: number): void {
      if (width > 0) this.paneWidth[side] = width
    },

    setDensity(density: Density): void {
      this.density = density
      writeStored(DENSITY_KEY, density)
    },

    setShortenPath(shorten: boolean): void {
      this.shortenPath = shorten
      writeStored(SHORTEN_PATH_KEY, String(shorten))
    },

    /** Applies the persisted theme to the document and OS window frame — call once on app start. */
    initTheme(): Promise<void> {
      return applyTheme(this.theme)
    },

    toggleTheme(): void {
      clearAccentThemeSyncTimer()
      this.theme = this.theme === 'dark' ? 'light' : 'dark'
      writeStored(THEME_KEY, this.theme)
      void applyTheme(this.theme)
    },

    initGlassUi(): void {
      applyGlassUiClass(this.glassUiEnabled)
    },

    setGlassUiEnabled(enabled: boolean): void {
      clearAccentThemeSyncTimer()
      this.glassUiEnabled = enabled
      writeStored(GLASS_UI_KEY, String(enabled))
      applyGlassUiClass(enabled)
      void applyTheme(this.theme)
    },

    dismissGlassUiPromo(): void {
      this.glassUiPromoDismissed = true
      writeStored(GLASS_PROMO_DISMISSED_KEY, 'true')
    },

    /** Resets Glass UI state and root class after `localStorage.clear()` without re-writing storage keys. */
    resetGlassUi(): void {
      clearAccentThemeSyncTimer()
      clearDirtyUiPrefs()
      this.glassUiEnabled = false
      this.glassUiPromoDismissed = false
      this.accentColor = DEFAULT_ACCENT_COLOR
      applyAccentColor(DEFAULT_ACCENT_COLOR)
      applyGlassUiClass(false)
      void applyTheme(this.theme)
    },

    /** Hydrates UI preferences from sidecar `app-settings.json` (survives Neutralino ephemeral ports). */
    hydrateFromPrefs(prefs: Record<string, string>): void {
      const entries = Object.entries(prefs).filter(
        ([key, value]) => key.startsWith('ferry:ui:') && typeof value === 'string' && !isDirtyUiPref(key)
      )
      if (entries.length === 0) return

      for (const [key, value] of entries) {
        try {
          localStorage.setItem(key, value)
        } catch {
          // Ignore storage quota / restricted context errors.
        }
      }

      this.showLocalPane = readStored(STORAGE_KEY) !== 'false'
      this.permissionsDisplay = loadPermissionsDisplay()
      this.density = loadDensity()
      this.shortenPath = readStored(SHORTEN_PATH_KEY) === 'true'
      this.showHidden = readStored(SHOW_HIDDEN_KEY) !== 'false'
      this.terminalScrollback = loadScrollback()
      this.terminalPredictiveEcho = loadTerminalPredictiveEcho()
      this.columns = parseColumnPrefs(readStored(COLUMNS_KEY))
      this.theme = loadTheme()
      this.dockHeight = loadDockHeight()
      this.dockPosition = loadDockPosition()
      this.dockWidth = loadDockWidth()
      this.accentColor = loadAccentColor()
      this.localPaneWidth = loadLocalPaneWidth()
      this.glassUiEnabled = loadGlassUiEnabled()
      this.glassUiPromoDismissed = loadGlassUiPromoDismissed()
      this.companionLayoutMode = readStored(COMPANION_LAYOUT_KEY) === 'overlay' ? 'overlay' : 'split'
      this.terminalScheme = loadTerminalScheme()
      this.terminalFont = loadTerminalFont()
      this.terminalFontCustom = (readStored(TERM_FONT_CUSTOM_KEY) ?? '').slice(0, 60)
      this.terminalFontSize = loadTerminalNumber(TERM_FONT_SIZE_KEY, DEFAULT_FONT_SIZE, clampFontSize)
      this.terminalLineHeight = loadTerminalNumber(TERM_LINE_HEIGHT_KEY, DEFAULT_LINE_HEIGHT, clampLineHeight)
      this.layoutPreset = loadLayoutPreset()
      this.showActivityRail = readStored(SHOW_ACTIVITY_RAIL_KEY) !== 'false'
      this.sitesSidebarEnabled = readStored(SITES_SIDEBAR_ENABLED_KEY) !== 'false'
      this.sitesSidebarPinned = readStored(SITES_SIDEBAR_PINNED_KEY) === 'true'
      this.sitesSidebarWidth = loadSitesSidebarWidth()
      this.toolPlacement = loadToolPlacement()
      this.layoutPickerSeen = readStored(LAYOUT_PICKER_SEEN_KEY) === 'true'

      applyGlassUiClass(this.glassUiEnabled)
      applyAccentColor(this.accentColor)
      void applyTheme(this.theme)
      useEditorPrefsStore().hydrateFromPrefs(prefs)
    },

    /** Applies the persisted accent color to the document — call once on app start, alongside initTheme(). */
    initAccentColor(): void {
      applyAccentColor(this.accentColor)
    },

    setAccentColor(hex: string): void {
      this.accentColor = hex
      writeStored(ACCENT_KEY, hex)
      applyAccentColor(hex)
      clearAccentThemeSyncTimer()
      accentThemeSyncTimer = setTimeout(() => {
        accentThemeSyncTimer = null
        void applyTheme(this.theme)
      }, 250)
    },

    /** Clamps + persists a new dock height — call once at drag-end, and again on window resize to re-clamp against the new viewport. */
    setDockHeight(px: number): void {
      this.dockHeight = clampDockHeight(px, window.innerHeight)
      writeStored(DOCK_HEIGHT_KEY, String(this.dockHeight))
    },

    toggleDockPosition(): void {
      this.dockPosition = this.dockPosition === 'bottom' ? 'right' : 'bottom'
      writeStored(DOCK_POSITION_KEY, this.dockPosition)
      this.toolPlacement = this.dockPosition
      writeStored(TOOL_PLACEMENT_KEY, this.toolPlacement)
    },

    applyLayoutPreset(preset: 'workbench' | 'classic'): void {
      const isWorkbench = preset === 'workbench'
      this.layoutPreset = preset
      this.showActivityRail = isWorkbench
      this.sitesSidebarEnabled = isWorkbench
      this.sitesSidebarPinned = false
      this.sitesSidebarOpen = false
      this.showLocalPane = true
      this.toolPlacement = 'bottom'
      this.dockPosition = 'bottom'
      writeStored(LAYOUT_PRESET_KEY, preset)
      writeStored(SHOW_ACTIVITY_RAIL_KEY, String(this.showActivityRail))
      writeStored(SITES_SIDEBAR_ENABLED_KEY, String(this.sitesSidebarEnabled))
      writeStored(SITES_SIDEBAR_PINNED_KEY, 'false')
      writeStored(STORAGE_KEY, 'true')
      writeStored(TOOL_PLACEMENT_KEY, 'bottom')
      writeStored(DOCK_POSITION_KEY, 'bottom')
    },

    setShowActivityRail(enabled: boolean, markCustom = false): void {
      this.showActivityRail = enabled
      writeStored(SHOW_ACTIVITY_RAIL_KEY, String(enabled))
      if (markCustom) {
        this.layoutPreset = 'custom'
        writeStored(LAYOUT_PRESET_KEY, 'custom')
      }
    },

    setSitesSidebarMode(mode: SitesSidebarMode, markCustom = false): void {
      this.sitesSidebarEnabled = mode !== 'page'
      this.sitesSidebarPinned = mode === 'pinned'
      this.sitesSidebarOpen = mode === 'pinned'
      writeStored(SITES_SIDEBAR_ENABLED_KEY, String(this.sitesSidebarEnabled))
      writeStored(SITES_SIDEBAR_PINNED_KEY, String(this.sitesSidebarPinned))
      if (markCustom) {
        this.layoutPreset = 'custom'
        writeStored(LAYOUT_PRESET_KEY, 'custom')
      }
    },

    setShowLocalPane(show: boolean, markCustom = false): void {
      this.showLocalPane = show
      if (!show && this.activePane === 'local') this.activePane = 'remote'
      writeStored(STORAGE_KEY, String(show))
      if (markCustom) {
        this.layoutPreset = 'custom'
        writeStored(LAYOUT_PRESET_KEY, 'custom')
      }
    },

    setToolPlacement(placement: ToolPlacement, markCustom = false): void {
      this.toolPlacement = placement
      writeStored(TOOL_PLACEMENT_KEY, placement)
      if (placement === 'bottom' || placement === 'right') {
        this.dockPosition = placement
        writeStored(DOCK_POSITION_KEY, placement)
      }
      if (markCustom) {
        this.layoutPreset = 'custom'
        writeStored(LAYOUT_PRESET_KEY, 'custom')
      }
    },

    setSitesSidebarOpen(open: boolean): void {
      this.sitesSidebarOpen = open
    },

    toggleSitesSidebar(): void {
      this.sitesSidebarOpen = !this.sitesSidebarOpen
    },

    setSitesSidebarWidth(px: number): void {
      this.sitesSidebarWidth = clampSitesSidebarWidth(px)
      writeStored(SITES_SIDEBAR_WIDTH_KEY, String(this.sitesSidebarWidth))
    },

    setLayoutPickerSeen(seen: boolean): void {
      this.layoutPickerSeen = seen
      writeStored(LAYOUT_PICKER_SEEN_KEY, String(seen))
    },

    setCompactSurface(surface: CompactSurface): void {
      this.compactSurface = surface
    },

    setCompactFileSide(side: 'local' | 'remote'): void {
      this.compactFileSide = side
      this.activePane = side
    },

    snapshotLayout(): LayoutSnapshot {
      return {
        layoutPreset: this.layoutPreset,
        showActivityRail: this.showActivityRail,
        sitesSidebarEnabled: this.sitesSidebarEnabled,
        sitesSidebarPinned: this.sitesSidebarPinned,
        showLocalPane: this.showLocalPane,
        toolPlacement: this.toolPlacement,
        dockPosition: this.dockPosition
      }
    },

    restoreLayoutSnapshot(snap: LayoutSnapshot): void {
      this.layoutPreset = snap.layoutPreset
      this.showActivityRail = snap.showActivityRail
      this.sitesSidebarEnabled = snap.sitesSidebarEnabled
      this.sitesSidebarPinned = snap.sitesSidebarPinned
      this.sitesSidebarOpen = snap.sitesSidebarPinned
      this.showLocalPane = snap.showLocalPane
      if (!snap.showLocalPane && this.activePane === 'local') this.activePane = 'remote'
      this.toolPlacement = snap.toolPlacement
      this.dockPosition = snap.dockPosition
      writeStored(LAYOUT_PRESET_KEY, snap.layoutPreset)
      writeStored(SHOW_ACTIVITY_RAIL_KEY, String(snap.showActivityRail))
      writeStored(SITES_SIDEBAR_ENABLED_KEY, String(snap.sitesSidebarEnabled))
      writeStored(SITES_SIDEBAR_PINNED_KEY, String(snap.sitesSidebarPinned))
      writeStored(STORAGE_KEY, String(snap.showLocalPane))
      writeStored(TOOL_PLACEMENT_KEY, snap.toolPlacement)
      writeStored(DOCK_POSITION_KEY, snap.dockPosition)
    },

    /** Clamps + persists a new right-dock width. */
    setDockWidth(px: number): void {
      const width = typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth : 1280
      this.dockWidth = clampDockWidth(px, width)
      writeStored(DOCK_WIDTH_KEY, String(this.dockWidth))
    },

    setLocalPaneWidth(percent: number): void {
      this.localPaneWidth = Math.max(10, Math.min(percent, 90))
    },

    saveLocalPaneWidth(): void {
      writeStored(LOCAL_PANE_WIDTH_KEY, String(this.localPaneWidth))
    },

    setCompanionLayoutMode(mode: CompanionLayoutMode): void {
      this.companionLayoutMode = mode
      writeStored(COMPANION_LAYOUT_KEY, mode)
    },

    toggleCompanionLayoutMode(): void {
      this.setCompanionLayoutMode(this.companionLayoutMode === 'split' ? 'overlay' : 'split')
    }
  }
})
