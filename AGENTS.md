# AGENTS.md

Shared instructions for AI coding agents working in the Ferry repository.

## Mandatory Reading Order

1. **General engineering, commands & architecture:** Read [`CLAUDE.md`](CLAUDE.md) first. For deep directory layout, IPC/SSH conventions, and historical gotchas, read [`.claude/PROJECT_MAP.md`](.claude/PROJECT_MAP.md).
2. **UI design, layout, styling, typography & motion:** Before designing or editing anything under `src/renderer/src/` or `DESIGN.md`, read [`DESIGN.md`](DESIGN.md) FIRST. It is the single authoritative entrypoint for Ferry's **Ambient Inset Workbench** design system and indexes:
   - [`docs/design-system/01-visual-direction.md`](docs/design-system/01-visual-direction.md) (Visual direction, Obsidian/Porcelain Ambient physics, 3-layer hierarchy)
   - [`docs/design-system/02-styling-and-tokens.md`](docs/design-system/02-styling-and-tokens.md) (Surface/spacing/radius tokens, button/state/icon conventions, GPU-safe blur rules, contrast)
   - [`docs/design-system/03-typography-system.md`](docs/design-system/03-typography-system.md) (Offline Noto Sans / Noto Sans Mono, role-based type scale, tabular numerals)
   - [`docs/design-system/04-design-patterns-and-rollout.md`](docs/design-system/04-design-patterns-and-rollout.md) (Component shell anatomy, container queries, resize gutters, v2 rollout spec)
   - [`docs/design-system/05-app-icon.md`](docs/design-system/05-app-icon.md) (App icon geometry and exports)
   - [`docs/motion-system.md`](docs/motion-system.md) (Arc UI motion physics, `bounce: 0`, Golden Rule #14 "One Thing Travels")

## Key Repository Guardrails

- **Design-system compliance:** Follow all 15 Golden Rules in [`DESIGN.md`](DESIGN.md) for any UI change. Keep Layer 1 workspace panels free of `backdrop-filter`, keep `TerminalView` (`xterm.js`) permanently mounted via `v-show`, follow the `4px/8px` spacing and 3-step concentric radius scales, and never animate layout properties (`width`, `height`) on panels with virtualizers or terminals.
- **Code comments:** Do not add comments when implementing code (no inline, block, JSDoc, or explanatory comments). Leave existing comments untouched unless removing the code they describe.
- **Verification before finishing code changes:** Run `npm run typecheck`, `npm test`, and `npm run build` (and `npm install --registry=https://registry.npmjs.org` whenever installing packages on this machine).
- **Zero unverified assumptions:** Never leave CSS cascade, component slot, or state interactions unverified in a plan or implementation. Inspect actual template classes, Nuxt UI slot selectors, and media-query specificity before finalizing. When presenting UI layout or visual alternatives (Option A vs Option B), offer a compact interactive HTML/UI artifact for visual comparison before implementing.
- **No skipped UI test cases:** For UI changes, verify the production bundle (`out/renderer`) across Light/Dark themes, warm/cool accent presets, `Reduce transparency` ON/OFF, connected workspace views, and nested overlays (see `.agents/skills/ferry-ui-verification/SKILL.md`).
- **Git commits:** Use Conventional Commits (`feat:`, `fix:`, `perf:`, `chore:`, `docs:`, `refactor:`, `test:`) with zero AI attribution (`Co-Authored-By`, `Generated with`, or AI trailers are strictly forbidden).
