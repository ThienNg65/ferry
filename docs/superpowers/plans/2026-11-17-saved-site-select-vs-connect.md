# Saved sites: click selects, double-click / Enter connects

## Context
Feedback [ferry-release#2](https://github.com/ThienNg65/ferry-release/issues/2): clicking a saved site in the Sites list connects right away (`SessionManagerView.vue:603` → `onConnectSite`), so users from WinSCP open connections by accident. They want WinSCP-style master-detail behaviour: a click selects the site and shows its details, and a double-click connects.

**Design read** (frontend-v2 skill, applied only where it fits, since §13 puts product UI out of its scope): a desktop product screen for SFTP power users, in Ferry's existing minimal Nuxt UI language. No new design system, accent, radius or motion. Density stays as it is.

**Layout decision: the right column becomes the detail view for the current selection.** This follows the standard master-detail pattern (WinSCP, Finder, Explorer):
- No site selected (the default, and the screen as it looks today): the right column shows the **Quick Connect** card, unchanged.
- Site selected: the right column shows a **Site details** card in the same slot, at the same width and with the same `UCard` shape.
- To get back to Quick Connect: press **Esc** in the list, or use the ghost "Quick Connect" button in the details header.

Stacking a second card above Quick Connect was rejected. It pushes the form below the fold, and it adds a second card with no real difference in hierarchy (§4.4).

## Changes

### 1. New `src/renderer/src/components/sessions/SiteRow.vue` (extracted from `SessionManagerView.vue:585-645`)
- Renders the `<li>` content exactly as today: icon or checkbox, name, env dot, Jump badge, Connected badge, `UDropdownMenu`. `ContextMenu` stays in the parent and wraps it.
- Props: `site`, `selected`, `selectMode`, `checked`, `connected`, `connecting`, `busy` (duplicate spinner). Emits: `select`, `connect`, `toggle`, plus the existing menu items passed as a prop.
- Main `<button data-site-row>`:
  - `@click`: `selectMode ? toggle : select`. It never connects.
  - `@dblclick`: emits `connect` only when not in `selectMode`. Clicks only select, so a double-click gives exactly one connect.
  - `@keydown.enter.prevent`: emits `connect` when not in `selectMode`. In `selectMode` Enter does nothing (it is prevented); Space still triggers the native click, which selects or toggles.
  - `aria-current="true"` when selected, and `aria-describedby` pointing to an sr-only hint: "Press Enter or double-click to connect".
- Visual states:
  - Hover stays as today.
  - Selected uses `bg-primary/10 ring-1 ring-primary/40`. It is stronger than the existing active-tab treatment (`bg-primary/5 ring-primary/20`), which stays.
  - Focus keeps the existing `focus-visible` outline.
  - A new "Connecting…" badge (spinner icon, neutral) sits next to the existing "Connected" badge.
- Remove the hover-reveal `i-lucide-arrow-right` icon. It tells users that a click connects, which is no longer true.

### 2. New `src/renderer/src/components/sessions/SiteDetailsPanel.vue`
- `UCard`. Header: site name with its environment dot, and a ghost "Quick Connect" button that emits `close`.
- Body: a 2-column `<dl>` grid with Host (mono `user@host:port`), Auth method, Group, Environment, Jump hosts (count plus chain), and Proxy if set. Only fields that already exist on `Site` are shown; empty fields are omitted.
- Footer:
  - Primary `Connect` button (`i-lucide-play`, `:loading="connecting"`, disabled while `sessions.connecting`). The label reads "Switch to tab" when the site is already connected, because `connectToSite` switches to the existing tab in that case.
  - Outline `Edit` button, which emits `edit` and reuses `openEditDialog`.
- Presentational only. Emits `connect`, `edit` and `close`.

### 3. `SessionManagerView.vue` and `SitesListPanel.vue`
- `const selectedSiteId = ref<string | null>(null)`, with `selectedSite = computed(() => sites.sites.find(...) ?? null)`. If the selected site is deleted, the right column falls back to Quick Connect on its own.
- Swap the right column with `<SiteDetailsPanel v-if="selectedSite" …/>` and `<UCard v-else>` (the Quick Connect card, unchanged).
- On the list wrappers in `SitesListPanel.vue` (not `SessionManagerView.vue`):
  - `@keydown="onTablistKeydown($event, true, true, '[data-site-row]')"` handles Up/Down: always moves focus, and also selects the row when not in select mode (`activate = !selectMode`); in select mode arrow keys only move focus.
  - `@keydown.esc="selectedSiteId = null"`.
- `onConnectSite`: add the guard `if (sessions.connecting) return` before the store call.
- Add `isSiteConnecting(id)`, next to `isSiteOpenInTab` (line 228): `tabs.some(t => t.siteId === id && t.connecting)`.
- `toggleSelectMode` also clears `selectedSiteId`.

### 4. `src/renderer/src/utils/tablistKeys.ts`
- Add an optional 4th parameter, `selector = '[role="tab"]'`. Existing callers are unchanged.

### 5. `src/renderer/src/stores/sessions.store.ts` `connectToSite` (line 504)
- Add the guard as an `else if (this.activeTab.connecting) return` after the new-tab branch (`newTabIfBusy` / `forceNewTab`), so a forced new tab is never blocked. This stops a second request that would otherwise redirect the in-flight picker tab. The Command Palette and `reconnectAll` paths keep working, because their target tab is not connecting.

### 6. Test tooling (dev dependencies only)
- `npm i -D @vue/test-utils happy-dom --registry=https://registry.npmjs.org`
- `vitest.config.ts`: add `plugins: [vue()]` from `@vitejs/plugin-vue` (already installed) so `.vue` files compile. The DOM environment is set per file with `// @vitest-environment happy-dom`, so node-side suites are not affected.

### 7. Docs
- `.claude/PROJECT_MAP.md`: one convention line: "Sites list: click selects, dblclick/Enter connects; the right column is selection detail, with Quick Connect when nothing is selected."

## Tests
- **New `components/sessions/__tests__/SiteRow.test.ts`** (happy-dom, Nuxt UI components stubbed):
  - One click emits `select` and no `connect`.
  - Two rapid clicks emit `select` twice and no `connect`.
  - A double-click (click, click, dblclick) emits `connect` exactly once.
  - Enter emits `connect` once; Space selects without connecting.
  - In `selectMode`, click emits `toggle`, and dblclick and Enter emit nothing.
  - The selected row has `aria-current="true"`.
- **New `components/sessions/__tests__/SiteDetailsPanel.test.ts`**:
  - Renders host, auth and group for a site.
  - The Connect button is labelled and emits `connect` once.
  - The label shows "Switch to tab" when connected; the button is disabled while connecting.
- **`utils/tablistKeys` test**: ArrowDown with the custom selector moves focus and clicks the next row.
- **`stores/__tests__/sessions.store.test.ts`**: calling `connectToSite(A)` and then `connectToSite(B)` while A is still pending sends a single `sessionOpen` with A's siteId.

## Verification
1. `npm run typecheck`, then `npm test`. All suites must pass, including the existing ones.
2. `npm run dev`, then check by hand with two saved sites:
   - Click A, then B: the details panel switches and no connecting modal appears.
   - Double-click B: one tab opens to B.
   - Keyboard: Tab into the list, use Up/Down to select, Enter to connect, Esc to return to Quick Connect.
   - Right-click menu Edit, Duplicate and Delete still work, and so does Select mode.
   - Check both light and dark themes.
3. `npm run package` and try the same flow in the packaged app (Definition of done).
4. After the change ships: ask the user before commenting on ferry-release#2. That comment is outward-facing, so it is not posted automatically.
