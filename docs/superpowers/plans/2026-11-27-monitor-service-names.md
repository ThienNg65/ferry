# Monitor Service Names Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (native, chosen) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show a derived service name (e.g. `fi-bank-service`) in the Monitor process table instead of `java`, with naming rules kept as data, not code.

**Architecture:** One new pure module, `serviceNames.ts`, holds (a) `DEFAULT_SERVICE_RULES`, an ordered table of regexes (data), (b) a ~15-line generic engine `deriveServiceName(cmdline, rules = DEFAULT_SERVICE_RULES)`, (c) `redactCmdline`. `MonitorManager` calls it once per pid inside its existing cmdline cache. The renderer only displays and filters `service`. Adding support for a new launch style = adding one table row + one test row.

**Tech Stack:** TypeScript, Vitest (`it.each` tables), Vue 3.

**Spec:** `docs/superpowers/specs/2026-11-27-monitor-service-names-design.md`

## Global Constraints

- No naming logic outside the rule table; no per-product strings in the engine. Tunables are named exported constants in one place: `CMDLINE_MAX_CHARS = 16384` (read limit; Kafka's cmdline is ~10 KB), `CMDLINE_UI_MAX_CHARS = 180` (replaces both literal `180`s), `CMDLINE_ENRICH_MAX = 50`, `ENRICH_COMMS = ['java']`, existing `CMDLINE_ENRICH_TOP_N = 15`.
- The `cmdline` sent to the renderer is `redactCmdline(full).slice(0, CMDLINE_UI_MAX_CHARS)` (redact BEFORE slicing). Full cmdline never leaves the main process.
- No new remote dependencies (`ss`, `curl`, `jcmd`); steady state = one cmdline exec per new pid.
- Version suffix rule (data, one regex): cut a derived name at the first `-<digit>`.
- Commit messages: Conventional Commits, no AI attribution (project rule).

## Review Focus

- Jar path with spaces (cmdline is space-joined from NUL): no garbage name; `null` is acceptable.
- Empty value (`-DSERVICE_NAME=`) or `-jar` as last token: fall through to the next rule, never return `''`.
- Generic jar basename (`quarkus-run.jar`) must give the parent directory name, not `quarkus-run`.
- 10 KB cmdline (Kafka): main class found; renderer gets <=180 chars with secrets redacted; a secret straddling the cut shows no partial value.
- A `java` pid that exits before the cmdline read: no `service`, row keeps `java`, no throw. Non-Java process: no service.

---

### Task 1: Rule table, engine and redaction (`serviceNames.ts`)

**Files:**
- Create: `src/main/monitor/serviceNames.ts`
- Test: `src/main/monitor/serviceNames.test.ts`
- Modify: `src/shared/contract.ts:903-912` (add `service?: string` to `MonitorProcessSample`)
- Modify: `src/main/monitor/procParse.ts:250-269` (use `CMDLINE_MAX_CHARS`; export `CMDLINE_UI_MAX_CHARS`)

**Interfaces:**
- Produces: `export interface ServiceRule { description: string; pattern: RegExp }` (first capture group = name candidate); `export const DEFAULT_SERVICE_RULES: readonly ServiceRule[]`; `export function deriveServiceName(cmdline: string, rules?: readonly ServiceRule[]): string | null`; `export function redactCmdline(cmdline: string): string`; `export const SERVICE_NAME_VERSION_CUT: RegExp`.

- [ ] **Step 1: Write failing tests** (`it.each` table of `[description, cmdline, expected]`, placeholder values only, never real secrets):
  - `-DSERVICE_NAME=ch-ui ... -jar /opt/x/ch-ui-2.6.13.jar -p 40000` → `ch-ui`; empty `-DSERVICE_NAME= -jar /x/y-1.jar` → `y`.
  - `-Dquarkus.application.name=` / `-Dspring.application.name=` / `-Dservice.name=` / `-Dapp.name=` each beat `-jar /opt/apps/x-1.0.jar`.
  - Quarkus: `-Dservice.properties=/opt/x/fi-bank-service-1.2.26/service.properties ... -jar /opt/x/fi-bank-service-1.2.26/quarkus-run.jar` → `fi-bank-service`; same without `service.properties` → `fi-bank-service` (generic jar → parent dir).
  - `-jar temp/ch-app-2.48.15-SNAPSHOT/ch-app-2.48.15-SNAPSHOT.jar --external-resources` → `ch-app`; `-jar /opt/apps/app.jar` as the only hint → parent dir name.
  - Main class: `-cp /lib/a.jar:/lib/b.jar com.acme.orders.OrderMain arg` → `OrderMain`; `-cp` + `'/libs/x.jar:'.repeat(1000)` + ` kafka.Kafka /etc/server.properties` → `Kafka`; `-m org.elasticsearch.server/org.elasticsearch.bootstrap.Elasticsearch` → `Elasticsearch`.
  - `nginx: master process /usr/sbin/nginx` → `null`; `java -jar` → `null`.
  - Custom rules: `deriveServiceName('java -Dfoo=bar', [{ description: 't', pattern: /-Dfoo=(\S+)/ }])` → `bar` (proves the engine has no built-in names).
  - `redactCmdline('java -Dfoo.password=abc -Dclient.secret=x -DFP_APP_KEY=zzz -Dquarkus.http.port=80')` → values of the first three become `***`, port untouched; redaction table is data (`SECRET_KEY_PATTERN` constant).
  - `parseProcessCmdlines('@C@5\t' + 'a'.repeat(20000))` keeps exactly `CMDLINE_MAX_CHARS` chars.
- [ ] **Step 2: Run** `npx vitest run src/main/monitor/serviceNames.test.ts src/main/monitor/procParse.test.ts` — expect FAIL.
- [ ] **Step 3: Implement.** Engine: return `null` unless the first token's basename is `java` (`JAVA_COMMAND` pattern constant); iterate rules, take `match[1]`, apply `SERVICE_NAME_VERSION_CUT`, return the first non-empty result. Table rows (order = precedence): explicit-name `-D` properties (`SERVICE_NAME|quarkus.application.name|spring.application.name|service.name|app.name`); `service.properties` parent dir; `-jar` with a negative lookahead on a `GENERIC_JAR_BASENAMES` list (`quarkus-run|app|application|main|server`); `-jar` generic jar → parent dir; `-m module/Class`; `-cp|-classpath <cp> Class`. Build the generic-basename alternation from the exported array, not a literal in the regex. Add `service?: string` to the contract; replace `180` / `.slice(0, 180)` in `procParse.ts` with the constants.
- [ ] **Step 4: Run** the same command + `npm run typecheck` — expect PASS.
- [ ] **Step 5: Commit** `feat(monitor): data-driven service name rules and cmdline redaction`.

### Task 2: Enrich all `java` processes in `MonitorManager`

**Files:**
- Modify: `src/main/monitor/MonitorManager.ts:34-36, 64-65, 196-226`
- Test: `src/main/monitor/MonitorManager.test.ts` (inside `describe('MonitorManager')`, mock style as existing tests)

**Interfaces:**
- Consumes: `deriveServiceName`, `redactCmdline`, `CMDLINE_MAX_CHARS`, `CMDLINE_UI_MAX_CHARS`, `ENRICH_COMMS`, `CMDLINE_ENRICH_MAX`.
- Produces: broadcast samples whose `processes[i].service` is set for named processes.

- [ ] **Step 1: Write failing tests:** (a) `'names a java process outside the top 15 by score'` (20 processes, the java pid lowest score, second exec returns one `@C@` line; assert `service` set and `cmdline.length <= 180`); (b) `'leaves service undefined when the cmdline exec returns nothing'`; (c) a 10 KB `kafka.Kafka` cmdline gives `service === 'Kafka'` and a redacted, <=180-char `cmdline`.
- [ ] **Step 2: Run** `npx vitest run src/main/monitor/MonitorManager.test.ts` — expect FAIL.
- [ ] **Step 3: Implement.** Cache value becomes `{ comm; cmdline; service: string | null }`; enrichment set = top-15 ∪ processes whose `comm` is in `ENRICH_COMMS`, capped at `CMDLINE_ENRICH_MAX` after excluding pids already in the cache; the exec's `head -c` uses `CMDLINE_MAX_CHARS`; `service` derived once when the cache entry is created; sent `cmdline` = `redactCmdline(full).slice(0, CMDLINE_UI_MAX_CHARS)`.
- [ ] **Step 4: Run** the same command — expect PASS (existing tests included).
- [ ] **Step 5: Commit** `feat(monitor): enrich all java processes with service names`.

### Task 3: Show and search service names in the UI

**Files:**
- Modify: `src/renderer/src/utils/monitorHelpers.ts:103-117` (`filterAndSortProcesses`)
- Modify: `src/renderer/src/components/monitor/ProcessTable.vue:196-205` (name cell)
- Test: `src/renderer/src/utils/monitorHelpers.test.ts` (create if absent)

**Interfaces:**
- Consumes: `MonitorProcessSample.service`.

- [ ] **Step 1: Write failing test** `'matches the query against service'` (two `java` rows with different services; query `billing` returns one). If the displayed label differs from `name`, add a sort test on `service ?? name`.
- [ ] **Step 2: Run** `npx vitest run src/renderer/src/utils/monitorHelpers.test.ts` — expect FAIL.
- [ ] **Step 3: Implement** the filter clause; in `ProcessTable.vue` show `service ?? name` as the label and `name` as secondary text when `service` is set; keep the tooltip `cmdline || name`.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`; then `npm run dev`, connect to `172.22.163.181` (or the Docker demo on `127.0.0.1:2299`) and confirm service names appear.
- [ ] **Step 5: Commit** `feat(monitor): show service name in process table`.
