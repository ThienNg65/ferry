# 03: Modern Typography System (`Noto Sans` + `Noto Sans Mono`)

- Parent entrypoint: [DESIGN.md](../../DESIGN.md)
- Related docs: [01: Visual direction](./01-visual-direction.md) | [02: Styling and tokens](./02-styling-and-tokens.md) | [04: Design patterns and rollout](./04-design-patterns-and-rollout.md) | [Motion system](../motion-system.md)

---

## 1. Typeface Pairing & Rationale

Ferry bundles two offline variable typefaces in `src/renderer/src/assets/fonts/` so every platform (Windows 10/11, macOS, Linux) renders identically with zero external font requests (`PRIVACY.md` forbids third-party CDN calls):

1. **Primary UI & Display (`--font-sans`): `Noto Sans Variable` (`NotoSans-Variable.woff2`)**
   - Clean humanist proportions, generous x-height, open apertures, and complete multilingual Unicode coverage (Latin, Vietnamese, European diacritics, technical symbols) for global filenames and server paths.
   - Replaces legacy OS-dependent fonts and earlier `Plus Jakarta Sans` drafts, unifying Light, Dark, and reduced-transparency views under one voice.
2. **Technical Monospace (`--font-mono`): `Noto Sans Mono Variable` (`NotoSansMono-Variable.woff2`)**
   - Crisp `0`/`O` and `1`/`l`/`I` distinction with matched x-height alongside `Noto Sans Variable`, suited for terminal output, log streams, octal/rwx permissions, SSH host fingerprints, and raw path editing.

### Font Stack Declaration (`src/renderer/src/assets/main.css`)

```css
@font-face {
  font-family: 'Noto Sans Variable';
  font-style: normal;
  font-weight: 100 900;
  font-display: swap;
  src: url('./fonts/NotoSans-Variable.woff2') format('woff2-variations');
}

@font-face {
  font-family: 'Noto Sans Mono Variable';
  font-style: normal;
  font-weight: 100 900;
  font-display: swap;
  src: url('./fonts/NotoSansMono-Variable.woff2') format('woff2-variations');
}

@theme {
  --font-sans: 'Noto Sans Variable', 'Noto Sans', -apple-system, 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif;
  --font-mono: 'Noto Sans Mono Variable', 'Noto Sans Mono', 'Cascadia Code', 'SF Mono', Consolas, monospace;
}
```

---

## 2. Role-Based Type Scale (Breaking Flat `10-13px` Hierarchy)

Every text element must map to an explicit semantic role so primary content, panel titles, controls, and metadata separate cleanly on the squint test:

| Role | Size (`rem` / `px`) | Line Height | Token / Class | Weight | Tracking & Numerals | Consumers |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Dialog / View Title** | `1rem` (`16px`) | `1.5rem` (`24px`) | `text-base` | `600` (SemiBold) | `-0.015em`, `text-balance` | Modal titles (`SettingsDialog`, `SyncDialog`), `ConnectWorkspacePanel` view title. |
| **Panel Header Title** | `0.875rem` (`14px`) to `0.9375rem` (`15px`) | `1.25rem` (`20px`) | `text-sm` / `text-[15px]` | `600` (SemiBold) | `-0.01em` | `SitesSidebar` header, `SiteDetailsPanel` title, open Tool Panel titles, empty-state headers. |
| **Primary Row & Content** | `0.8125rem` (`13px`) | `1.125rem` (`18px`) | `--text-row` (`text-row`) | `400` / `500` (Selected) | `0em`, `tabular-nums` on numbers | `FileRow` filenames, `SiteRow` titles, form inputs, `CompanionPanel` body text. |
| **UI Controls & Sublines** | `0.75rem` (`12px`) | `1rem` (`16px`) | `--text-meta` (`text-meta` / `text-xs`) | `500` controls / `400` sublines | `0em`, `tabular-nums` | Session tabs, toolbar buttons, `PathBreadcrumb`, table headers, primary cell sublines (`text-meta text-toned`). |
| **Secondary Metadata Floor** | `0.6875rem` (`11px`) | `1rem` (`16px`) | `--text-2xs` (`text-2xs`) | `400` / `500` | `0.01em`, `tabular-nums` | Minimum readable size: host strings (`user@host:22`), transfer speeds, bottom status pills, timestamps. |
| **Micro Badges & `<kbd>` Only** | `0.625rem` (`10px`) | `0.875rem` (`14px`) | `--text-3xs` (`text-3xs`) | `600` (SemiBold) | `0.02em`, `tabular-nums` | Strictly count badges, `<kbd>` shortcut chips, and uppercase `PROD`/`STAGE`/`SFTP` pills. **Never use for prose or readable copy.** |
| **Terminal & Log Streams** | `13px` default (user-configurable) | `1.35` to `1.45` | `--font-mono` | `400` / `600` (Matches) | `tabular-nums` | `TerminalView` (`xterm.js`), `LogTailViewer`, `ChmodDialog` octal/rwx, SHA-256 fingerprints. |

---

## 3. Optical & Readability Rules

1. **Weight Floor & Halation Cap (`400` / `500` / `600`):**
   - Never use weights below `400` (`font-light`, `font-thin`). Thin strokes wash out over subtle translucent dark surfaces.
   - Avoid `700+` (`font-bold`) inside dense dark workspace views (`Obsidian Ambient`) to prevent character bloom/halation. Use `400` for body/rows, `500` for active tabs/buttons/selected rows, and `600` strictly for headers and `10px` badges.
2. **Tabular Numerals & Streaming Stability (`tabular-nums`):**
   - Apply `.tabular-nums` (`font-variant-numeric: tabular-nums`) to every file size, modified date, transfer speed/ETA, port number, CPU/RAM/disk percentage, and log line number.
   - Pair live counters (`TransferQueue`, `MonitorPanel`, `BottomStatusBar`) with fixed minimum widths (`min-w-[...]`) so live updates never jitter adjacent buttons.
   - Format large counts (`LogTailViewer` line/level counts) with `formatCount()` (`1.2K`, `1.5M`) in `utils/format.ts` and expose the exact `toLocaleString()` count in `title`.
   - Use one fixed-width date format in file listings (`utils/format.ts`) with the full timestamp in `title` so columns never look ragged.
3. **Subline Convention:**
   - Secondary lines directly under a primary list item (`TransferItem`, `ActivityItem`, `HistoryDialog`, `SiteRow`, `ImportSessionsDialog`) use `text-meta text-toned` (`12px`, `1rem` line height) so they remain crisp without changing `@tanstack/vue-virtual` row height estimates.
4. **Sentence Case & Text Wrapping:**
   - Use sentence case for all headings, labels, tabs, buttons, menus, and empty states. Reserve uppercase strictly for `10px` environment/protocol pills (`PROD`, `STAGE`, `DEV`, `SFTP`).
   - Apply `text-wrap: balance` to dialog/empty-state headings and `text-wrap: pretty` to confirmation and helper copy.
   - Constrain prose/dialog descriptions to `max-w-prose` (`45-65ch`) so lines remain comfortable to scan.
5. **Terminal Typographic Rhythm (`TerminalView.vue` & `terminalAppearance.ts`):**
   - Match the default terminal font size (`13px`) and line height (`1.35-1.4`) to the surrounding File Pane so switching focus between files and terminal feels cohesive rather than jarring.
   - Always pair `xterm.js` with `12px-16px` internal viewport padding inside its Layer 1 panel so the command prompt never collides with the rounded border.

---

## 4. Offline Bundling & SIL OFL-1.1 Compliance

- Local variable font assets live at `src/renderer/src/assets/fonts/NotoSans-Variable.woff2` and `src/renderer/src/assets/fonts/NotoSansMono-Variable.woff2`.
- Keep total bundled font payload compact (WOFF2 variable fonts only; never ship redundant static weights alongside variable files).
- Register SIL OFL-1.1 copyright and license notices in [`scripts/generate-third-party-licenses.mjs`](../../scripts/generate-third-party-licenses.mjs) so `THIRD_PARTY_LICENSES.txt` and `Settings -> Privacy & Legal -> Licenses` remain compliant.
