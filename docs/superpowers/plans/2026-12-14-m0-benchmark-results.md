# Ferry Milestone 0 Benchmark Results Addendum

**Date:** 2026-12-14
**Baseline Plan:** [2026-12-14-unified-terminal-log-workspace-plan.md](./2026-12-14-unified-terminal-log-workspace-plan.md)
**Branch:** `feat/unified-terminal-log-workspace`

---

## 1. Test Environment

- **OS:** Microsoft Windows 11 Home Single Language (10.0.26300 Build 26300)
- **CPU:** Intel(R) Core(TM) Ultra 5 225H
- **System RAM:** 15.2 GB
- **Node.js:** `v26.13.1`
- **Browser / WebView2 Engine:** Microsoft Edge `Edg/159.0.4402.55` (Chromium 159) automated over CDP
- **GPU Renderer:** `Google Inc. (Intel) | ANGLE (Intel, Intel(R) Graphics (0x00007DD1) Direct3D11 vs_5_0 ps_5_0, D3D11)`
- **Display Scaling Tested:** 100% (`deviceScaleFactor: 1`) and 200% (`deviceScaleFactor: 2`)

---

## 2. Suite A: Log Storage Engine, Log Renderer & Line Cap (Decision #2)

### A1. Scroll Fling (100k Realistic Java/Spring Lines + 500 lines/sec Live Ingest)

| DPI | Candidate | Wrapped | FPS P50 | FPS P5 | Max Frame (ms) | Frames > 50ms | Blank Frames | Slice RTT P50 (ms) | Slice RTT P95 (ms) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 100% | C1 (Sidecar + Overscan) | No | 120.0 | 116.3 | 67.5 (cold 1st) | 1 | 0 | 3.6 | 29.7 (cold) |
| 100% | C1 (Sidecar + Overscan) | Yes | 120.0 | 117.6 | 20.5 | 0 | 0 | 2.7 | 3.6 |
| 100% | C2A (Main + Worker) | No | 120.0 | 116.3 | 14.2 | 0 | 0 | 0.0 | 0.0 |
| 100% | C2A (Main + Worker) | Yes | 120.0 | 117.6 | 9.0 | 0 | 0 | 0.0 | 0.0 |
| 100% | C2B (Worker Windowed) | No | 120.0 | 116.3 | 16.8 | 0 | 0 | 1.6 | 2.1 |
| 100% | C2B (Worker Windowed) | Yes | 120.0 | 117.6 | 8.6 | 0 | 0 | 1.4 | 1.7 |
| 200% | C1 (Sidecar + Overscan) | No | 120.0 | 117.6 | 10.4 | 0 | 0 | 2.5 | 4.0 |
| 200% | C1 (Sidecar + Overscan) | Yes | 120.0 | 116.3 | 11.1 | 0 | 0 | 2.4 | 7.7 |
| 200% | C2A (Main + Worker) | No | 120.0 | 116.3 | 9.0 | 0 | 0 | 0.0 | 0.0 |
| 200% | C2A (Main + Worker) | Yes | 120.0 | 117.6 | 10.6 | 0 | 0 | 0.0 | 0.0 |
| 200% | C2B (Worker Windowed) | No | 120.0 | 117.6 | 8.8 | 0 | 0 | 1.4 | 1.8 |
| 200% | C2B (Worker Windowed) | Yes | 120.0 | 117.6 | 9.7 | 0 | 0 | 1.4 | 1.9 |

**Log Renderer Finding:** Lean DOM virtualizer achieved 120 fps P50 (116.3 to 117.6 fps P5) in both unwrapped and wrapped modes at 100% and 200% DPI with 0 blank frames. HTML5 `<canvas>` is not needed.

### A2. Search, Grep & Multiline Stack-Trace Grouping (100k & 500k Lines)

| Candidate | Line Count | Query P50 (ms) | Query P95 (ms) | Main-Thread Input Lag P95 (ms) | Gate (< 100ms / < 300ms, < 16ms lag) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| C1 (Sidecar) | 100,000 | 21.2 | 30.9 | 0.4 | Pass |
| C1 (Sidecar) | 500,000 | 51.8 | 121.7 | 0.2 | Pass |
| C2A (Worker) | 100,000 | 15.8 | 21.2 | 0.2 | Pass |
| C2A (Worker) | 500,000 | 53.4 | 84.6 | 0.2 | Pass |
| C2B (Worker) | 100,000 | 9.3 | 23.9 | 0.1 | Pass |
| C2B (Worker) | 500,000 | 53.7 | 95.5 | 0.2 | Pass |

### A3. Background Burst Isolation (5 x 2,000 lines/sec Hidden + 500 lines/sec Active)

| Candidate | Echo P50 (ms) | Echo P95 (ms) | Echo Max (ms) | Gate (< 16ms added latency) |
| :--- | :--- | :--- | :--- | :--- |
| C1 (Sidecar Coalesced) | 0.9 | 1.9 | 2.0 | Pass |
| C2A (WS Push + Main) | 1.1 | 2.2 | 3.3 | Pass |
| C2B (WS Push + Worker) | 1.0 | 2.2 | 5.2 | Pass |

### A4. Memory & Cleanup (20 Streams x 50,000 Lines = 1,000,000 Lines)

| Candidate | Peak Node Heap (MB) | Peak Node RSS (MB) | Post-Close Node Heap (MB) | Peak Browser JS Heap (MB) | Post-Close JS Heap (MB) | Retained % |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| C1 (Sidecar) | 197.0 | 269.4 | 138.2 | 0.7 | 0.65 | 0% |
| C2A (Main + Worker) | 325.2 | 435.7 | 138.1 | 203.6 | 0.65 | 0% |
| C2B (Worker) | 329.5 | 432.7 | 138.1 | 4.2 (main) | 0.65 | 0% |

### A5. Single 2 MB Minified JSON Line (`BoundedLineBuffer` Cap Comparison)

| Cap Size | Ingestion + Truncate (ms) | Regex Search (ms) | Render Frame (ms) | Gate (< 16ms) |
| :--- | :--- | :--- | :--- | :--- |
| 64 KiB (`65,536` bytes) | 1.67 | 0.02 | 0.4 | Pass |
| 256 KiB (`262,144` bytes) | 0.81 | 0.03 | 7.0 | Pass |

---

## 3. Suite B: WebGL Strategy & 50 to 100 Terminal Memory (Decision #3)

### B1 & B2. Rapid Switching (50 Terminals, 3 Full Sweeps + 50 `Ctrl+Tab` Bounces) & GPU Working Set

| DPI | Pool Size `K` | `webglcontextlost` | Flashes | Cold P50 / P95 (ms) | Warm `Ctrl+Tab` P50 / P95 (ms) | GPU Working Set Total / Delta vs Base (MB) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 100% | `K = 1` | 0 | 0 | 27.4 / 46.2 | 27.9 / 43.7 (Fail > 16ms) | 187.0 / +39.6 |
| 100% | `K = 3` | 0 | 0 | 21.4 / 30.4 | 8.3 / 18.2 | 213.7 / +66.3 |
| 100% | `K = 4` | 0 | 0 | 25.1 / 34.8 | 8.3 / 11.6 (Pass < 16ms) | 248.2 / +100.8 (+61.2 vs K=1) |
| 200% | `K = 1` | 0 | 0 | 30.9 / 56.5 | 29.5 / 44.9 (Fail > 16ms) | 277.7 / +130.3 |
| 200% | `K = 3` | 0 | 0 | 27.6 / 45.9 | 8.4 / 11.5 (Pass < 16ms) | 327.9 / +180.5 (+50.2 vs K=1) |
| 200% | `K = 4` | 0 | 0 | 28.9 / 42.3 | 8.4 / 12.6 (Pass < 16ms) | 349.9 / +202.5 (+72.2 vs K=1) |

Baseline Edge GPU process Working Set before attaching `WebglAddon`: `147.4 MB` (renderer `406.7 MB`, total `777.9 MB`).

### B2 Zoom Cost (50 Open Terminals)

| DPI | Naive O(N) `applyAppearance()` P50 / P95 (ms) | Lazy Active-Only `appearanceVersion` P50 / P95 (ms) |
| :--- | :--- | :--- |
| 100% | 78.3 / 111.9 | 8.3 / 13.5 |
| 200% | 78.4 / 103.9 | 8.3 / 12.8 |

### B3. 50 & 100 Filled `xterm.js` Instances (10k vs 50k Scrollback)

| Terminals | Scrollback Lines | Setup / Parse (ms) | Peak JS Heap (MB) | Renderer Working Set (MB) | Total Edge Working Set (MB) | Post-Dispose JS Heap (MB) | Retained % |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 50 | 10,000 | 1,627.9 | 108.5 | 1,349.9 | 1,988.9 | 2.7 | 0.18% |
| 50 | 50,000 | 7,247.4 | 509.4 | 4,070.0 | 4,560.0 | 2.8 | 0.01% |
| 100 | 10,000 | 3,083.5 | 216.0 | 1,939.1 | 2,430.4 | 2.8 | 0.04% |
| 100 | 50,000 | 14,587.1 | 1,020.9 | 7,531.9 | 8,011.0 | 2.9 | 0.00% |

### B4. Background Terminal Flood (5 Hidden Terminals Flooding Continuously)

- Active terminal key-to-echo: P50 = `2.3 ms`, P95 = `649.8 ms`, Max = `1,163.4 ms`.
- Confirms that unthrottled hidden `xterm.js` writes contend on the renderer main thread and require coalescing / background quiescence.

---

## 4. Verification C: OpenSSH `MaxSessions 4` Error Shape

Tested against `linuxserver/openssh-server` with `MaxSessions 4` (`sshd.pam -T` confirmed `maxsessions 4`). Opened 1 SFTP + 1 exec (`sleep 60`) + 2 shell channels, then attempted channel #5 on `shell()` and `exec()`:

```json
{
  "name": "Error",
  "message": "(SSH) Channel open failure: open failed",
  "reason": 2,
  "keys": ["reason"]
}
```

Both `client.shell()` and `client.exec()` returned the identical error shape. `isChannelLimitError(e)` is implemented and unit-tested in `src/main/ssh/errors.ts` and `src/main/ssh/errors.test.ts`.

---

## 5. Locked Milestone 0 Decisions

1. **Decision #2 (Log Storage Engine & Renderer): Locked to Candidate 1 (Sidecar-backed chunked ring + ~800-line renderer overscan cache) + Lean DOM virtualizer.**
   - *Basis:* Candidate 1 passed A1 (`120 fps` P50, `0` blank frames, `2.4 to 3.6 ms` slice RTT P50), passed A2 (`30.9 ms` P95 at 100k, `121.7 ms` P95 at 500k, `<= 0.4 ms` input lag), passed A3 (`1.9 ms` echo P95), and beat Candidate 2A/2B on A4 memory (`0.7 MB` browser JS heap and `197 MB` Node heap vs `203.6 MB` browser JS heap + `325 MB` Node heap in C2A). Lean DOM passed A1 in both unwrapped and wrapped modes at 100% and 200% DPI.
2. **Decision #3 (WebGL Strategy): Locked to Warm LRU Pool (`K = 4`, configurable down to `K = 3`).**
   - *Basis:* `K = 1` failed the `< 16 ms` warm `Ctrl+Tab` gate (`43.7 ms` P95 at 100% DPI, `44.9 ms` at 200% DPI). `K = 4` passed `< 16 ms` at both DPIs (`11.6 ms` at 100%, `12.6 ms` at 200%) with `0` `webglcontextlost`, `0` flashes, and `+72.2 MB` incremental GPU Working Set over `K = 1` at 200% DPI (`< 100 MB`).
3. **M3 Background Scrollback Compaction Trigger: Marked REQUIRED.**
   - *Basis:* 100 `xterm.js` instances at 50k scrollback reached `7,531.9 MB` renderer Working Set (`1,020.9 MB` JS heap), exceeding the `1.5 GB` trigger threshold.
4. **Sidecar Per-Line Cap: Keep `64 KiB` (`MAX_BUFFERED_LINE_BYTES = 64 * 1024`).**
   - *Basis:* Both `64 KiB` and `256 KiB` passed `< 16 ms` in A5, while `64 KiB` rendered in `0.4 ms` vs `7.0 ms` and bounds per-line memory 4x tighter across 100k-line streams.
5. **O(N) Zoom Fix: Confirmed Required in M1.**
   - *Basis:* Naive O(N) `applyAppearance()` took `111.9 ms` P95 across 50 terminals vs `13.5 ms` P95 for lazy active-only `appearanceVersion` updates.
