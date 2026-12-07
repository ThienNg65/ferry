# Monitor: show service names instead of `java` (design)

Date: 2026-11-27. Status: revised after real-server evidence (rules 1-4 and redaction added); needs re-approval. Size: small change.

## Intent and why
The Monitor process table shows the kernel `comm` name, so every JVM on a server reads `java`.
Developers who run several jars (or Quarkus/Spring services) on one Ubuntu host cannot tell
which row is which. This is step A of a larger goal: make Ferry one place to watch a server's
services (jar hosts and Kubernetes nodes). Later steps (per-service metrics from `/metrics`,
Prometheus) build on having a stable service identity per process.

## Evidence (Docker test, 2026-11-27)
Container `ferry-test-sftp` running `billing-service-1.0.jar` and `auth-service-2.3.jar` with
typical flags: both rows show `java`. The cmdline Ferry stores is cut at 180 chars, and
`-jar <name>` starts at char 217 / 236, so the jar name is lost even in the tooltip/secondary text
(`procParse.ts` `parseProcessCmdlines`, `MonitorManager.ts` cmdline exec `head -c 180`).

## Evidence (real server 172.22.163.181, ch-app as jars, 2026-11-27)
~30 JVMs (JDK 25), all `java` in the table. Observed launch shapes:
- Almost every service has `-DSERVICE_NAME=<name>` (upper case): `ch-ui`, `fi-bank-service`, ...
- Quarkus services run `-jar .../<name>-<ver>/quarkus-run.jar`: the jar basename is the same
  generic `quarkus-run` for ~20 services, so the basename rule alone would mislabel them all.
  The name lives in the parent directory (`fi-bank-service-1.2.26`) and in
  `-Dservice.properties=.../<name>-<ver>/service.properties`.
- Launcher: `-jar temp/ch-app-2.48.15-SNAPSHOT/ch-app-2.48.15-SNAPSHOT.jar` (relative path, no SERVICE_NAME).
- UIs/proxies: `-jar .../ch-ui-2.6.13.jar -p 40000` (no quarkus-run).
- Elasticsearch: `-m org.elasticsearch.server/org.elasticsearch.bootstrap.Elasticsearch` and a
  `-cp ... org.elasticsearch.launcher.CliToolLauncher` launcher; no SERVICE_NAME; install dir `fp-elastic-docker-1.3.7`.
- Kafka: `-cp <~10 KB of jars> kafka.Kafka`; the main class is far beyond 4096 chars.
- Cmdlines carry secrets (`-D...password=`, `...secret=`, `FP_APP_KEY`), some within the first 180 chars.
- Ports are visible in the cmdline: `-Dquarkus.http.port=30160`, `-p 40000` (useful for step B, not used here).

## Goals
- A process row shows a service name derived from its command line, e.g. `fi-bank-service`.
- Names every JVM on the real ch-app host sensibly (services, UIs, launcher, Elasticsearch, Kafka).
- All JVMs on the host get a name, not only the current top 15 by CPU+RAM.
- Secret-looking `-D` values never reach the UI (`***`), since the cmdline now travels further.

## Non-goals (later steps)
- Per-service rollups, listening ports, threads, open files.
- Reading `/metrics` or querying Prometheus.
- Kubernetes pod/container names (needs `kubectl`/`crictl`; Alpine cgroups showed `0::/`).
- Any change to the remote command beyond the cmdline read.

## Anti-goals
- No new remote dependencies (no `ss`, `curl`, `jcmd`) and no extra execs in steady state
  (cmdline cache stays: one exec per new pid).

## Approaches considered
1. **Derive the name in the main process from the full cmdline (chosen).** Read up to 16384
   chars, run a pure `deriveServiceName()` once per pid, send `service` + the existing truncated
   `cmdline` over IPC. Cheap, unit-testable, no UI logic.
2. Send the full cmdline to the renderer and derive there. Larger IPC payload every tick, logic
   harder to test beside the other parsers.
3. Use `jcmd`/`jps`. Accurate for JVMs but needs a JDK on the server; rejected.

## Design
- `contract.ts`: add `service?: string` to `MonitorProcessSample`.
- `procParse.ts`: raise the cmdline read limit (`CMDLINE_MAX_CHARS = 16384` in the exec and the
  parser; Kafka's is ~10 KB; read once per pid then cached); add pure
  `deriveServiceName(cmdline): string | null` and `redactCmdline(cmdline): string`.
  Precedence (first hit wins; version suffix = cut at first `-<digit>`):
  1. `-DSERVICE_NAME=` / `-Dquarkus.application.name=` / `-Dspring.application.name=` / `-Dservice.name=` / `-Dapp.name=`
  2. `-Dservice.properties=<dir>/<name>-<ver>/service.properties` → `<name>`
  3. `-jar <path>.jar`: basename, unless generic (`quarkus-run`, `app`, `application`, `main`,
     `server`), then the parent directory name; relative paths work.
  4. `-m <module>/<Class>` or the main class after `-cp`/`-classpath <cp>` → last `.` segment
     (`Kafka`, `Elasticsearch`); skipped when the class token is not found.
  5. null (non-Java processes keep their `comm`).
  `redactCmdline` replaces the value of any `-D<key>=<value>` whose key contains
  `password|secret|token|key|passwd` (case-insensitive) with `***`. Arguments are joined with
  spaces, so a value containing spaces cannot be told apart from the next argument: the mask runs
  from `=` to the end of the argument string. Applied before the string is cut to the 180 chars
  sent to the renderer.
- `MonitorManager.ts`: cmdline cache stores the derived `service` next to the cmdline. Enrichment
  set = top 15 (existing) ∪ every process whose `comm` is `java`, capped at 50 per tick. The
  `cmdline` sent to the renderer is still sliced to 180 chars.
- `ProcessTable.vue`: name column shows `service ?? name`; when `service` is set, `name` (`java`)
  shows as the small secondary label. Filter/search matches `service` too.

## Maintainability decisions (user requirement: reusable, no hard-coding, minimal)
- Naming rules are DATA: `DEFAULT_SERVICE_RULES` is an ordered array of `{ description, pattern }`
  in a new `serviceNames.ts`; the engine has no product names in it and accepts a `rules`
  argument (a future user-settings override is a one-line change; no settings UI now, YAGNI).
  The precedence list above is the initial table, not code branches.
- All tunables (`CMDLINE_MAX_CHARS`, `CMDLINE_UI_MAX_CHARS` replacing the literal 180,
  `CMDLINE_ENRICH_MAX`, `ENRICH_COMMS`, generic jar basenames, secret key pattern) are named
  constants beside the rules.
- Tests are table-driven so a new launch style costs one rule row + one test row.

## Tests
- `procParse.test.ts`: `deriveServiceName` for each precedence case, version stripping, paths with
  spaces, no match → null. `parseProcessCmdlines` keeps 16384 chars.
- `MonitorManager.test.ts`: a `java` process outside the top 15 gets enriched and named.

## Left to the builder
Exact version-suffix regex, the table label styling, the cap value if 50 proves wrong.
