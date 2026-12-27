# Add/Edit site dialog with side navigation: design

Date: 2026-12-26 · Status: draft, awaiting approval

Prototype: [Add site dialog redesign](https://claude.ai/artifact/E95XnUanaThKt1FVha5VEC), column B
(private to its owner). Where the prototype and this document differ, this document wins.

## Intent and why

The Add site dialog feels packed. `SiteFormDialog.vue` has grown to hold every per-site setting in
one 512px scrolling column:

- Name, Group and Environment come before Host, the first required field.
- "Optional" is printed on seven fields, although required fields already carry a `*`.
- Group suggestions are chips that add rows as the number of groups grows.
- "Advanced connection options" is described as "Jump host and proxy settings", but also holds agent
  forwarding and terminal highlighting.
- `shouldExpandAdvanced()` ignores `forwardAgent`, so a site whose only advanced setting is agent
  forwarding opens with that security-sensitive setting hidden.

## Goals

- A new password site can be filled in without scrolling at the default 1280×800 window.
- Editing a site shows at a glance which sections have non-default settings.
- An invalid field is never hidden without a visible marker.

## Non-goals

- No new per-site settings, and none removed.
- No change to `SiteInput`, IPC, storage, or the secrets boundary.
- No change to Quick Connect, `SiteDetailsPanel`, or the inside of `JumpHostHopEditor` and
  `GenerateKeyDialog`.
- No change to the footer actions or which one is primary.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| A | Essentials on top, five collapsible rows that show their current value | Fastest for adding; opening a row makes the dialog scroll |
| **B** | **Side navigation with five sections** | **Matches `SettingsDialog` and leaves room to grow; wider dialog** |
| C | Current width, four top tabs | Smallest change; tab row is nearly full at 380px |

**Picked: B**, by the user, from the prototype.

## Design

### Shell

- `UModal` content: `max-w-3xl` (768px), height `37.25rem` (596px), capped at
  `calc(100dvh - 32px)`. The height stays the same across sections. It is 36px taller than Settings
  so that Connection fits without scrolling.
- Header: title only ("Add site" or "Edit site"). The description line goes away.
- Left: a 208px navigation column (`w-52`), styled like `SettingsDialog`, including the traveling
  indicator. No icons.
- Right: the section content, `24px` padding, scrolling on its own. Header, navigation and footer
  stay in place.
- Footer: Cancel, Save & Connect, Add site (or Save), unchanged.
- Generate key keeps its current behavior: it replaces the navigation and the section, with its own
  title and description, and hides the footer. Closing it returns to Connection with all values kept.

### Sections and fields

| Section | id | Fields, in order |
|---|---|---|
| Connection | `connection` | Host + Port, Username, Authentication and its fields, divider, Name + Group, Environment |
| Folders and web links | `files` | Remote start path + Local start path (Browse), Base web URL + Web root path |
| Jump host and proxy | `network` | Jump host switch, hops, Add hop, Proxy mode and its custom fields |
| Terminal and agent | `terminal` | Terminal syntax highlighting, Allow SSH agent forwarding |
| Tunnels | `tunnels` | Same content as today's Tunnels tab |

Everything conditional today stays conditional: the fields for each authentication method, hops,
custom proxy fields, Pro badges and license guards, the exposed-port warning, and the "Leave blank
to keep current password" placeholders.

### Field changes

- **Optional hints:** removed. `*` marks required fields.
- **Group:** `UInputMenu` with `mode="autocomplete"` and `sites.groupNames` as items. Free text still
  works. Opening the list shows every group; typing filters it. The chips go away. Placeholder:
  "Choose or type a new one".
- **Environment:** a segmented control with None, Production, Staging and Development. The last three
  have a dot using `ENVIRONMENT_DOT`. Its help tooltip stays; "Optional. Colors the tab" goes away.
- **Proxy mode:** the same segmented control, in place of radio buttons. Labels: App default, No
  proxy, Custom. The Pro badge moves next to the Proxy label.
- **Agent forwarding text:** "Only for servers you trust. Root users there can use your agent."
- **Host, Port, start paths, web URL and web root** use the mono font.

`.ferry-segmented-track` and `.ferry-segmented-indicator` hardcode three columns. They take the
column count from a CSS variable that defaults to 3, so Quick Connect does not change. The pill keeps
its existing motion.

### Navigation badges

Each navigation item shows at most one badge, and an error replaces any other badge:

| Section | Badge |
|---|---|
| Any section with an invalid field, after a save attempt | `!` in the error color, labelled "Needs attention" |
| Jump host and proxy | "On" when a jump host is used or proxy mode is not App default |
| Terminal and agent | "On" when agent forwarding is on or highlighting is not the app default |
| Tunnels | number of tunnels |

Connection and Folders and web links show no badge, because their values are ordinary site details.
Badges follow the form as it is edited, not only the saved site.

### Validation and saving

- The rules for a valid form do not change.
- A failed save opens the first section with an error, in navigation order, and focuses its first
  invalid field. Today an incomplete jump host wins over a missing Host; that order changes.
- If the section already open has an error, save stays there and focuses its first invalid field.
- Error markers clear as fields become valid.
- A server-side save error shows above the footer, visible from every section.

### Opening the dialog

- It opens on Connection, or on Tunnels when `initialTab="tunnels"` (used by `TunnelsPanel`). The
  `initialTab` type becomes `'connection' | 'tunnels'`; no caller passes `'general'`.
- A new site focuses Host. Editing keeps the modal's default focus.
- Discard confirmation, Escape handling and dirty tracking do not change.

### Narrow windows (below 640px)

- The same `(min-width: 640px)` query as `SettingsDialog` decides the layout.
- The navigation becomes one full-width select above the content. Five labels do not fit in a row,
  and a scrolling strip could hide an error marker.
- Its options carry the badge as text: "Tunnels (2)", "Jump host and proxy (needs attention)".
- Two-column rows stack, except Host + Port. Environment drops its dots below 768px so the four labels fit.
- The dialog uses the full available height, and controls keep the existing 44px touch size.

### Accessibility and motion

- Wide layout: `role="tablist"` with `aria-orientation="vertical"`, roving `tabindex`, and
  `role="tabpanel"` linked by `aria-controls` and `aria-labelledby`. Arrow keys, Home and End go
  through `onTablistKeydown`.
- Each badge is part of its item's accessible name.
- Section content swaps in one frame. Height and width are never animated.

## What the change touches

- `SiteFormDialog.vue`: template, section state, error-to-section mapping.
- `assets/main.css`: segmented control column variable.
- `utils/advancedSiteOptions.ts` and its test: deleted, since nothing collapses any more.
- `TunnelsAdd.test.ts`: drop the `Collapsible.vue` mock.
- `.claude/PROJECT_MAP.md`: note the dialog's sections and where a new per-site setting goes.

Uncommitted import work is in this checkout and also edits `SitesListPanel.vue` and
`PROJECT_MAP.md`. It should land first.

## Acceptance checks

There is no dedicated test for this dialog today, so the work starts by adding
`SiteFormDialog.test.ts`:

1. Saving an untouched edited site sends the same `SiteInput` as before the redesign, for a site that
   uses every field.
2. A failed save opens the right section and marks it, for each of Connection, Jump host and proxy,
   and Tunnels; with several errors, the first in navigation order opens.
3. A site whose only non-default setting is `forwardAgent` shows "On" for Terminal and agent.
4. `initialTab="tunnels"` opens Tunnels.
5. Group accepts both a suggestion and a new name.

By eye, in light, dark and reduced transparency, at 1280×800 and 380×600: no clipped labels, no
sideways scrolling, and Connection with password login does not scroll at 1280×800. Private key login
may scroll. Quick Connect's authentication control looks the same as before.

## Left to the builder

- Whether sections use `v-if` or `v-show`, as long as focus and values hold up.
- Whether the sections stay in one file or are split into components.
- Exact class names and test structure.
