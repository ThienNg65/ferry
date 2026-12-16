import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { resolveTheme, type AppTheme } from './terminalAppearance'

const LIGHT_SCHEMES = new Set(['solarized-light', 'github-light'])

function isSchemeDark(schemeId: string, appTheme: AppTheme): boolean {
  if (schemeId === 'ferry') return appTheme === 'dark'
  return !LIGHT_SCHEMES.has(schemeId)
}

export function buildEditorTheme(
  schemeId: string,
  appTheme: AppTheme,
  glassUiEnabled: boolean,
  fontFamily: string,
  fontSize: number,
  lineHeight: number
): Extension {
  const palette = resolveTheme(schemeId, appTheme, glassUiEnabled)
  const dark = isSchemeDark(schemeId, appTheme)

  const editorTheme = EditorView.theme(
    {
      '&': {
        color: palette.foreground,
        backgroundColor: palette.background,
        fontSize: `${fontSize}px`,
        fontFamily
      },
      '.cm-scroller': {
        fontFamily,
        lineHeight: String(lineHeight),
        overflow: 'auto'
      },
      '.cm-content': {
        caretColor: palette.cursor,
        paddingBlock: '8px'
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: palette.cursor,
        borderLeftWidth: '2px'
      },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
        backgroundColor: `${palette.selectionBackground} !important`
      },
      '.cm-gutters': {
        backgroundColor: palette.background,
        color: dark ? 'rgba(148, 163, 184, 0.55)' : 'rgba(71, 85, 105, 0.6)',
        borderRight: `1px solid ${dark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.08)'}`,
        fontVariantNumeric: 'tabular-nums'
      },
      '.cm-activeLineGutter': {
        backgroundColor: dark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(15, 23, 42, 0.05)',
        color: palette.foreground
      },
      '.cm-activeLine': {
        backgroundColor: dark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(15, 23, 42, 0.035)'
      },
      '.cm-panels': {
        backgroundColor: 'var(--ui-bg-muted)',
        color: 'var(--ui-text)',
        borderColor: 'var(--ui-border)'
      },
      '.cm-panels.cm-panels-top': {
        borderBottom: '1px solid var(--ui-border)'
      },
      '.cm-search': {
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '6px',
        padding: '6px 10px',
        fontSize: '12px'
      },
      '.cm-search input, .cm-search button': {
        borderRadius: '6px',
        border: '1px solid var(--ui-border)',
        backgroundColor: 'var(--ui-bg)',
        color: 'var(--ui-text)',
        padding: '2px 8px',
        fontSize: '12px'
      },
      '.cm-search button:hover': {
        backgroundColor: 'var(--ui-bg-elevated)'
      },
      '.cm-searchMatch': {
        backgroundColor: `${palette.yellow}33`,
        outline: `1px solid ${palette.yellow}88`
      },
      '.cm-searchMatch.cm-searchMatch-selected': {
        backgroundColor: `${palette.cyan}44`
      },
      '.cm-tooltip': {
        border: '1px solid var(--ui-border)',
        backgroundColor: 'var(--ui-bg-elevated)',
        color: 'var(--ui-text)',
        borderRadius: '8px'
      }
    },
    { dark }
  )

  const highlight = HighlightStyle.define([
    { tag: [t.comment, t.lineComment, t.blockComment], color: palette.brightBlack, fontStyle: 'italic' },
    { tag: [t.keyword, t.operatorKeyword, t.controlKeyword, t.definitionKeyword], color: palette.magenta },
    { tag: [t.string, t.special(t.string)], color: palette.green },
    { tag: [t.number, t.integer, t.float, t.bool, t.atom], color: palette.yellow },
    { tag: [t.propertyName, t.attributeName, t.variableName], color: palette.cyan },
    { tag: [t.function(t.variableName), t.function(t.propertyName), t.tagName], color: palette.blue },
    { tag: [t.typeName, t.className], color: palette.brightYellow },
    { tag: [t.operator, t.punctuation], color: palette.foreground },
    { tag: [t.invalid], color: palette.red, textDecoration: 'underline wavy' }
  ])

  return [editorTheme, syntaxHighlighting(highlight)]
}
