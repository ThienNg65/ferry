# Ferry Companion — Pricing Tiers, Gemini Integration & Next Milestone Spec

> [!NOTE]
> **Superseded by the Phase 1 monetization design (2026-12-03):** [2026-12-03-monetization-phase1-design.md](./2026-12-03-monetization-phase1-design.md) and [2026-12-04-pricing-feature-matrix.md](./2026-12-04-pricing-feature-matrix.md) are the authoritative Phase 1 tier & pricing documents. This 2026-11-21 spec is kept for historical context.

**Date:** 2026-11-21  
**Baseline:** PR #165 (`feat/ferry-companion-78`, Issue #78 — Ferry Companion Foundation)  
**Primary Competitor:** [Termius](https://termius.com/)  
**AI Provider:** Google **Gemini API** (replacing Ollama / local Llama)  
**Next Session Focus:** Implement **Free** and **Pro** tiers (**Ultra**, **Team**, and **Enterprise** remain under construction).

---

## 1. Strategic Positioning vs. Termius

- **Termius** is Terminal-first (SFTP bolted on), subscription-only (~$10/mo Pro, ~$20/seat Team), with AI command autocomplete and a cloud DevOps agent.
- **Ferry + Companion** unifies **Dual-Pane SFTP + Live Log Tail (`tail -F`) + Resource Monitor + SSH Terminal** in one workspace.
- **Core Moat:**
  1. **4-Signal Workspace Context:** Companion correlates SFTP files, live `tail -F` logs, Resource Monitor metrics, and Terminal output.
  2. **Zero-Leak Privacy:** Deterministic local secret/PII redaction (`companionPrivacy.ts`) + DPAPI key encryption (`AppSettingsStore.ts`) before any prompt leaves the device.
  3. **Intimidating Free Tier:** Beats Termius Free and steals Termius Pro's local snippet users at near-$0 server cost to Ferry.

---

## 2. Tier Breakdown

### Tier 1: Ferry Starter (Free — $0) — *Next Milestone*
*Goal: Win rapid adoption away from WinSCP/FileZilla and Termius Free at near-$0 marginal cost.*

- **Full Local-First Workspace:**
  - Dual-pane SFTP, Folder Sync, archive extract/compress, OS drag-and-drop
  - Multi-tab SSH Terminal (`xterm.js`), Resource Monitor, Live Log Tail (`tail -F`; up to 3 concurrent logs on Free, unlimited on Pro)
  - **Unlimited Local Snippets & Command History** *(undercuts Termius Pro)*
  - **Local Encrypted Vault Export/Import** (DPAPI-encrypted backup file)
- **Ferry Companion (Free):**
  - Offline deterministic engine: What's New, 4-step Guided Tour, SSH/SFTP error classifier (`diagnoseErrorText`), privacy-redacted GitHub issue drafting
  - **AI Command Autocomplete / Plain-English → Command** with risk labels (using starter Gemini Flash quota)
  - **Unlimited BYO Gemini API Key:** Users who configure their own Google AI Studio Gemini API key get full Companion Chat & Error Diagnosis at $0 cost to Ferry
  - **Starter Managed AI Quota:** Monthly free Gemini Flash trial queries so users experience zero-setup AI immediately

### Tier 2: Ferry Pro (~$7/mo or $59/yr) — *Next Milestone*
*Goal: Primary individual profit engine (undercuts Termius Pro's ~$120/yr; consider optional 1-year updates + perpetual fallback).*

- **Everything in Free**, plus:
- **Zero-Setup Managed Gemini AI:** Generous monthly Gemini Flash quota routed through a **Ferry API Proxy** (company Gemini API key never shipped in the desktop binary).
- **Full-Workspace Companion Diagnosis:**
  - **"Explain This Log"**: Highlight lines in `tail -F` → Gemini diagnoses root cause using redacted logs + server context.
  - **"Diagnose Spike"**: Click CPU/RAM/disk alerts in Resource Monitor → instant triage & remediation steps.
  - **Structured Action Cards (Gemini JSON Schema):**
    - Risk-badged **Command Cards** (`read_only` / `mutating` / `destructive`) with 1-click **"Run in Terminal"** (explicit user confirmation required).
    - **UI Action Cards**: `Open Config in Editor`, `Tail Log`, `Apply File Filter` (`FileVisibilityPopover`).
  - **Pre-Flight Safety Guardrails:** Non-blocking warnings before destructive Folder Syncs, uploading `.env`/private keys, or transferring to a >95% full disk.
- **Personal Cloud & Productivity:**
  - **Encrypted Cross-Device Vault Sync** (E2EE sync for saved sites, SSH keys, snippets, runbooks across desktop platforms)
  - **Searchable Session & Transfer History**

---

### Tier 3: Ferry Ultra (~$15/mo or $139/yr) — *Under Construction*
*Target: Power SREs, DevOps, and consultants managing many servers.*

- Everything in Pro, plus:
- **Gemini Pro / Deep-Reasoning Tier** for multi-file / multi-log correlation
- **Fleet Mode:** Run Companion diagnostics or Runbooks across tagged server groups in parallel
- **Live Watchdog & Anomaly Alerts** on background Monitor / `tail -F` streams
- **Custom Companion Personas & Per-Server Rules**
- **Multiple Isolated Vaults** (per-client / per-project separation)

### Tier 4: Ferry Team (~$18/seat/mo) & Enterprise (Custom) — *Under Construction*
*Target: B2B engineering orgs & regulated enterprises.*

- **Team:** Shared E2EE Team Vaults (RBAC), Shared Companion Runbooks & Snippets, Shared Session & Transfer Audit Logs, Centralized Billing.
- **Enterprise:** "Zero-Leak" AI Policy Locks (force corporate Vertex AI / BYO-Gemini or disable cloud AI), Visible Privacy Inspector & AI Audit Trail, SAML SSO / SCIM, air-gapped installers, priority SLA.

---

## 3. Next Session Implementation Focus (Free + Pro Foundation)

1. **Migrate `AiCompanionService.ts` to Gemini API:**
   - Replace Ollama / generic OpenAI-compatible focus with native **Gemini API** (`@google/genai` or Gemini REST) supporting:
     - **BYO Gemini API Key** (encrypted via DPAPI in `AppSettingsStore.ts`)
     - **Managed Ferry Pro Proxy** endpoint (license-gated, never embedding company API keys in `out/sidecar/index.cjs`)
2. **Structured Outputs & Action Cards:**
   - Define JSON Schema for Gemini responses (`CommandCard`, `UiActionCard`, `DiagnosticSummary`) and render interactive confirmation cards in `CompanionPanel.vue`.
3. **Free-Tier Differentiators:**
   - Local Snippets & Command History + AI Command Autocomplete + BYO Gemini key flow.
4. **Pro-Tier Workspace Hooks:**
   - **"Explain This Log"** hook from Live Log Tail
   - **"Diagnose Spike"** hook from Resource Monitor
   - **Pre-Flight Safety Guardrails** on risky transfers/syncs
   - Plan **Encrypted Vault Sync** architecture.
