# Session Handoff — Monitor service names (process table shows `java`)

**Date:** 2026-11-27
**Branch:** `feat/monitor-service-names` (cut from `main` at `ac623e2`; HEAD `efbc6f8`; 4 commits, local only, not pushed, no PR)
**Design spec:** [2026-11-27-monitor-service-names-design.md](../../docs/superpowers/specs/2026-11-27-monitor-service-names-design.md) (untracked)
**Plan:** [2026-11-27-monitor-service-names.md](../../docs/superpowers/plans/2026-11-27-monitor-service-names.md) (untracked)

---

## 1. Goal

Make Ferry the one place a developer looks at a server's services (jar hosts on Ubuntu, later Kubernetes). The Monitor process table showed the kernel `comm` for every JVM, so ~30 services all read `java`. Step A (done): show a derived service name. Later steps (not started): per-service metrics from `/metrics`, then optionally a real Prometheus.

**Open: the user said "Looks good, but I have a different vision." The vision has NOT been captured yet.** Ask for it first; the structure below may need to change (see section 6).

---

## 2. What is on the branch

| Commit | Content |
| :--- | :--- |
| `0e809ed` | `serviceNames.ts` rule table + engine + redaction, `service?` on `MonitorProcessSample`, 16384-char cmdline read |
| `6438e60` | `MonitorManager` enriches top 15 plus every `java` process, derives the name once per pid |
| `c7e0176` | `ProcessTable.vue` shows `service ?? name`; filter and sort use it (`processLabel` in `monitorHelpers.ts`) |
| `efbc6f8` | Review fixes: redaction rewrite, per-tick fetch cap, redact once per pid |

Key design points
- Naming rules are DATA: `DEFAULT_SERVICE_RULES` in [serviceNames.ts](../../src/main/monitor/serviceNames.ts), an ordered array of `{ description, pattern, stripVersion? }`; first capture group is the name. The engine has no product names and takes a `rules` argument.
- Order: explicit name property (`SERVICE_NAME`, `quarkus.application.name`, `spring.application.name`, `service.name`, `app.name`) → `-Dservice.properties=<dir>/<name>-<ver>/service.properties` → `-jar` basename (generic basenames `quarkus-run|app|application|main|server` fall back to the parent dir) → `-m module/Class` → main class after `-cp`.
- Names from paths have the version cut at the first `-<digit>`; explicit names are kept verbatim.
- `redactCmdline`: masks the value of `-D<key>=` and `--<key>=` options when any word of the key (split on non-alphanumerics and camelCase) is in `SECRET_WORDS`. Runs before the 180-char cut; the full cmdline never leaves the main process (the cache stores the redacted 180-char string).
- Tunables are named constants in `serviceNames.ts`: `CMDLINE_MAX_CHARS` 16384, `CMDLINE_UI_MAX_CHARS` 180, `ENRICH_COMMS` `['java']`, `CMDLINE_ENRICH_MAX` 20 (per tick, applied to uncached pids).
- User constraints for this work: no comments in code, no hard-coding, maintainable and minimal, no AI attribution in commits.

---

## 3. Verification state

- `npx vitest run src/main/monitor src/renderer/src/utils`: 401 passed. `npm run typecheck`: clean.
- Full suite earlier: 1376 passed, 3 failed. The 3 failures (EditSessionManager 1, TransferQueue 2, real-SFTP integration) fail identically on `main`; not caused by this branch.
- Final whole-branch review done (fresh reviewer, strongest model); Critical and Important findings fixed with RED→GREEN tests.
- NOT done: no live check of the Monitor UI against the real server or the Docker demo.

---

## 4. Evidence gathered (so nobody has to redo it)

Real ch-app host (user's jar environment, `172.22.163.181`, JDK 25, ~30 JVMs). Launch shapes seen:
- `-DSERVICE_NAME=<name>` on nearly every service.
- Quarkus services: `-jar .../<name>-<ver>/quarkus-run.jar` plus `-Dservice.properties=.../<name>-<ver>/service.properties` and `-Dquarkus.http.port=NNNNN`.
- UIs and proxies: `-jar .../<name>-<ver>.jar -p NNNNN`.
- Launcher: relative `-jar temp/ch-app-2.48.15-SNAPSHOT/...jar`.
- Elasticsearch: `-m org.elasticsearch.server/...Elasticsearch` and a `-cp` launcher; Kafka: `-cp <~10 KB> kafka.Kafka`.
- Command lines contain real secrets (passwords, client secrets, `FP_APP_KEY`); they were pasted into the chat once. Rotate if that host is not a throwaway. Never copy real values into tests or docs.
- Ports are visible in the cmdline (`-Dquarkus.http.port`, `-p N`), which makes step B (scrape `/metrics`) simpler than reading `/proc/net/tcp`.

Research notes (search results only, pages not opened): process-exporter names process groups with cmdline regexes plus a name template (same idea as the rule table); Quarkus recommends Micrometer, Prometheus text at `/q/metrics` (the user's `ch-app-servicemonitor.yaml` scrapes `/api/q/metrics`, so the path is configuration); Grafana's newer JVM dashboards go through Alloy and OTLP. Nothing found on Prometheus text parsing, node_exporter or per-service Kubernetes layout.

CH app references live under `C:\toys\k8s-ch-app\` (k8s packages, `ch-app-servicemonitor.yaml`, kustomize configs).

---

## 5. Environment and gotchas

- Docker test server: container `ferry-test-sftp` (Alpine, `127.0.0.1:2299`, credentials in the header of `src/main/ssh/RemoteShell.integration.test.ts`). I installed `openjdk17-jre-headless` in it and put two demo jars in `/opt/apps` (`billing-service-1.0.jar` :8080, `auth-service-2.3.jar` :8081, busy loops, serve `/metrics`). The JVMs are stopped; restart command shape: `docker exec -d ferry-test-sftp sh -c "java <flags> -jar /opt/apps/billing-service-1.0.jar"`. The demo source/jar are in the session scratchpad and may be gone.
- Git Bash mangles `/opt/...` paths passed to `docker`; export `MSYS_NO_PATHCONV=1`.
- `src/renderer/components.d.ts` shows as modified after `npm run dev`; it is generated, never stage it.
- The environment blocked SSH to the user's server and opening its HTTPS page from the agent. Real command lines came from the user pasting output. Do not use Ferry's saved credentials.
- `.superpowers/` and several docs are untracked in the repo; the spec, plan and this handoff are untracked too.
- Spec drift to reconcile: spec still says per-tick cap 50 (code: 20) and some text references 4096 (code: 16384).

---

## 6. Deferred / open

Deferred minors from the review (all data or small fixes):
- `app-1.0.jar` gives `app` (generic check runs before the version cut).
- Parent-dir fallback returns generic dirs (`deployments`, `quarkus-app`).
- A `-D` option between the `-cp` value and the main class gives `null`; program args after `-jar` can win; a truncated main class gives a partial name; JDK path with spaces or `@argfile` gives `null`.
- `tr '\0' ' '` leaves newlines, so a process on the server can fake another pid's cmdline and service name (pre-existing; fix `tr '\0\n' '  '`).
- Passwords inside URL values are not masked.

Decisions left unmade
- User's "different vision" (see Goal).
- Settings UI or file for user-defined rules (engine already accepts `rules`).
- Step B: read `/metrics` over SSH per service (port from cmdline), parse Prometheus text, show RED + JVM sparklines.
- Step C: query a real Prometheus (PromQL via SSH tunnel). Kubernetes pod/container names need `kubectl` or `crictl` on the node; Alpine cgroups showed `0::/`, test on the local `kiri-k8s` k3s cluster instead.
- Open the PR (user said "not yet").

## 7. Suggested next steps

1. Ask the user to describe their vision; compare with the rule-table design and the A→B→C path.
2. Live-check: restart the demo JVMs or use the real host, open Monitor, confirm names.
3. Decide on the deferred minors, then push and open a PR (Conventional Commits, no AI trailers).
