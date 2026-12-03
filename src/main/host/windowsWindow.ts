import { existsSync } from 'fs'
import { createRequire } from 'module'
import * as path from 'path'
import type { DisplayBounds, NativeDisplayInfo } from '../../shared/contract'
import { resolveWindowsPowerShellPath } from './windowsSystemBinary'

export interface ProcessEntry {
  ppid: number
  exe: string
}

const WRAPPER_PROCESSES = new Set(['cmd.exe', 'conhost.exe'])
const MAX_ANCESTOR_HOPS = 4

/**
 * Walks up the Windows process tree from `startPid` to skip Neutralino's `cmd.exe`
 * extension wrapper and return the Neutralino host PID (`ferry-win_x64.exe` / `neutralino-win_x64.exe`).
 */
export function resolveHostPidFromProcessTable(
  startPid: number,
  table: ReadonlyMap<number, ProcessEntry>
): number {
  let current = startPid
  const visited = new Set<number>()
  for (let hop = 0; hop < MAX_ANCESTOR_HOPS; hop++) {
    if (!Number.isInteger(current) || current <= 0 || visited.has(current)) break
    visited.add(current)
    const entry = table.get(current)
    if (!entry) break
    if (!WRAPPER_PROCESSES.has(entry.exe.toLowerCase())) {
      return current
    }
    current = entry.ppid
  }
  return startPid
}

/** True when `value` is an integer Win32 COLORREF (`0x000000`–`0xffffff`). */
export function isValidColorRef(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffff
}

// Keep exported for backwards compatibility with any callers/tests that import it.
function isDisplayBounds(v: unknown): v is DisplayBounds {
  if (!v || typeof v !== 'object') return false
  const r = v as Record<string, unknown>
  return (
    typeof r.x === 'number' &&
    Number.isFinite(r.x) &&
    typeof r.y === 'number' &&
    Number.isFinite(r.y) &&
    typeof r.width === 'number' &&
    Number.isFinite(r.width) &&
    r.width > 0 &&
    typeof r.height === 'number' &&
    Number.isFinite(r.height) &&
    r.height > 0
  )
}

/** Parses JSON monitor geometry (kept for backwards compatibility with unit tests). */
export function parseDisplaysOutput(raw: string): NativeDisplayInfo[] {
  const trimmed = raw.trim()
  if (!trimmed) return []
  try {
    const parsed = JSON.parse(trimmed) as unknown
    const list = Array.isArray(parsed) ? parsed : [parsed]
    const result: NativeDisplayInfo[] = []
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Record<string, unknown>
      if (!isDisplayBounds(rec.bounds) || !isDisplayBounds(rec.workArea)) continue
      result.push({
        bounds: rec.bounds,
        workArea: rec.workArea,
        isPrimary: Boolean(rec.isPrimary),
        scaleFactor: typeof rec.scaleFactor === 'number' && rec.scaleFactor > 0 ? rec.scaleFactor : 1
      })
    }
    return result
  } catch {
    return []
  }
}

interface Win32Bindings {
  koffi: typeof import('koffi')
  CreateToolhelp32Snapshot: (dwFlags: number, th32ProcessID: number) => unknown
  Process32FirstW: (hSnapshot: unknown, lppe: Buffer) => boolean
  Process32NextW: (hSnapshot: unknown, lppe: Buffer) => boolean
  CloseHandle: (hObject: unknown) => boolean
  EnumWindows: (lpEnumFunc: unknown, lParam: number) => boolean
  EnumWindowsProcPtr: import('koffi').TypeObject
  GetWindowThreadProcessId: (hWnd: unknown, lpdwProcessId: Uint32Array) => number
  GetWindow: (hWnd: unknown, uCmd: number) => unknown
  GetWindowLongPtrW: (hWnd: unknown, nIndex: number) => number
  DwmSetWindowAttribute: (hwnd: unknown, dwAttribute: number, pvAttribute: Int32Array, cbAttribute: number) => number
  EnumDisplayMonitors: (hdc: unknown, lprcClip: unknown, lpfnEnum: unknown, dwData: number) => boolean
  MonitorEnumProcPtr: import('koffi').TypeObject
  GetMonitorInfoW: (hMonitor: unknown, lpmi: Buffer) => boolean
  GetDpiForMonitor: ((hMonitor: unknown, dpiType: number, dpiX: Uint32Array, dpiY: Uint32Array) => number) | null
}

let cachedWin32: Win32Bindings | null = null
let cachedHostPid: number | null = null

function loadKoffi(): typeof import('koffi') {
  const localRequire = createRequire(typeof __filename === 'string' ? __filename : import.meta.url)
  // In the bundled sidecar, koffi.node is staged at <sidecarDir>/koffi/<platform>_<arch>/koffi.node.
  const proc = process as NodeJS.Process & { resourcesPath?: string }
  const prevResourcesPath = proc.resourcesPath
  const needsResourcesHint =
    !prevResourcesPath &&
    typeof __dirname === 'string' &&
    existsSync(path.join(__dirname, 'koffi'))
  if (needsResourcesHint) {
    proc.resourcesPath = __dirname
  }
  try {
    return localRequire('koffi/indirect') as typeof import('koffi')
  } finally {
    if (needsResourcesHint) {
      if (prevResourcesPath === undefined) {
        delete proc.resourcesPath
      } else {
        proc.resourcesPath = prevResourcesPath
      }
    }
  }
}

function getWin32(): Win32Bindings {
  if (cachedWin32) return cachedWin32

  const koffi = loadKoffi()
  const kernel32 = koffi.load('kernel32.dll')
  const user32 = koffi.load('user32.dll')
  const dwmapi = koffi.load('dwmapi.dll')

  const EnumWindowsProcPtr = koffi.pointer(koffi.proto('bool __stdcall EnumWindowsProc(void *hwnd, intptr_t lParam)'))
  const MonitorEnumProcPtr = koffi.pointer(
    koffi.proto('bool __stdcall MonitorEnumProc(void *hMonitor, void *hdcMonitor, void *lprcMonitor, intptr_t dwData)')
  )

  let GetDpiForMonitor: Win32Bindings['GetDpiForMonitor'] = null
  try {
    const shcore = koffi.load('shcore.dll')
    GetDpiForMonitor = shcore.func('int __stdcall GetDpiForMonitor(void *hmonitor, int dpiType, _Out_ uint32_t *dpiX, _Out_ uint32_t *dpiY)')
  } catch {
    // Older Windows builds (< 8.1) lack shcore.dll; fall back to scaleFactor = 1.
  }

  const bindings: Win32Bindings = {
    koffi,
    CreateToolhelp32Snapshot: kernel32.func('void * __stdcall CreateToolhelp32Snapshot(uint32_t dwFlags, uint32_t th32ProcessID)'),
    Process32FirstW: kernel32.func('bool __stdcall Process32FirstW(void *hSnapshot, void *lppe)'),
    Process32NextW: kernel32.func('bool __stdcall Process32NextW(void *hSnapshot, void *lppe)'),
    CloseHandle: kernel32.func('bool __stdcall CloseHandle(void *hObject)'),
    EnumWindows: user32.func('bool __stdcall EnumWindows(EnumWindowsProc *lpEnumFunc, intptr_t lParam)'),
    EnumWindowsProcPtr,
    GetWindowThreadProcessId: user32.func('uint32_t __stdcall GetWindowThreadProcessId(void *hWnd, _Out_ uint32_t *lpdwProcessId)'),
    GetWindow: user32.func('void * __stdcall GetWindow(void *hWnd, uint32_t uCmd)'),
    GetWindowLongPtrW: user32.func('intptr_t __stdcall GetWindowLongPtrW(void *hWnd, int nIndex)'),
    DwmSetWindowAttribute: dwmapi.func('int __stdcall DwmSetWindowAttribute(void *hwnd, uint32_t dwAttribute, void *pvAttribute, uint32_t cbAttribute)'),
    EnumDisplayMonitors: user32.func('bool __stdcall EnumDisplayMonitors(void *hdc, void *lprcClip, MonitorEnumProc *lpfnEnum, intptr_t dwData)'),
    MonitorEnumProcPtr,
    GetMonitorInfoW: user32.func('bool __stdcall GetMonitorInfoW(void *hMonitor, void *lpmi)'),
    GetDpiForMonitor
  }
  cachedWin32 = bindings
  return bindings
}

// PROCESSENTRY32W on 64-bit Windows:
// dwSize(0..4), cntUsage(4..8), th32ProcessID(8..12), th32DefaultHeapID(16..24),
// th32ModuleID(24..28), cntThreads(28..32), th32ParentProcessID(32..36),
// pcPriClassBase(36..40), dwFlags(40..44), szExeFile[260] wchar_t (44..564), total = 568 bytes.
const PROCESSENTRY32W_SIZE = 568
const TH32CS_SNAPPROCESS = 0x00000002

function readProcessTable(w32: Win32Bindings): Map<number, ProcessEntry> {
  const table = new Map<number, ProcessEntry>()
  const snapshot = w32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
  const addr = w32.koffi.address(snapshot)
  if (!addr || addr === 0xffffffffffffffffn || addr === 0xffffffffn) {
    return table
  }
  try {
    const buf = Buffer.alloc(PROCESSENTRY32W_SIZE)
    buf.writeUInt32LE(PROCESSENTRY32W_SIZE, 0)
    let ok = w32.Process32FirstW(snapshot, buf)
    while (ok) {
      const pid = buf.readUInt32LE(8)
      const ppid = buf.readUInt32LE(32)
      const rawExe = buf.toString('utf16le', 44, PROCESSENTRY32W_SIZE)
      const nul = rawExe.indexOf('\0')
      const exe = nul >= 0 ? rawExe.slice(0, nul) : rawExe
      table.set(pid, { ppid, exe })
      ok = w32.Process32NextW(snapshot, buf)
    }
  } finally {
    w32.CloseHandle(snapshot)
  }
  return table
}

function resolveNeutralinoHostPid(startPid: number): number {
  if (cachedHostPid !== null) return cachedHostPid
  const table = readProcessTable(getWin32())
  const resolved = resolveHostPidFromProcessTable(startPid, table)
  if (resolved !== startPid || table.has(startPid)) {
    cachedHostPid = resolved
  }
  return resolved
}

const GW_OWNER = 4
const GWL_STYLE = -16
const WS_CAPTION = 0x00c00000
const DWMWA_USE_IMMUTABLE_DARK_MODE_PRE20H1 = 19
const DWMWA_USE_IMMUTABLE_DARK_MODE = 20
const DWMWA_CAPTION_COLOR = 35

/**
 * Applies Windows 10/11 dark/light framing (`DWMWA_USE_IMMUTABLE_DARK_MODE`) and optional
 * Windows 11 caption color (`DWMWA_CAPTION_COLOR`) to the parent Neutralino host window,
 * including while `hidden: true`.
 */
export async function syncWindowsWindowTheme(
  theme: 'light' | 'dark',
  hostPid?: number,
  platform: NodeJS.Platform = process.platform,
  captionColor?: number
): Promise<void> {
  if (platform !== 'win32') return
  const explicitPid = hostPid !== undefined
  const rawPid = explicitPid ? hostPid : process.ppid
  if (!Number.isInteger(rawPid) || rawPid <= 0) return

  try {
    const w32 = getWin32()
    const targetPid = explicitPid ? rawPid : resolveNeutralinoHostPid(rawPid)
    const darkVal = new Int32Array([theme === 'dark' ? 1 : 0])
    const capVal = isValidColorRef(captionColor) ? new Int32Array([captionColor]) : null
    const pidOut = new Uint32Array(1)

    const cb = w32.koffi.register((hwnd: unknown) => {
      w32.GetWindowThreadProcessId(hwnd, pidOut)
      if (pidOut[0] !== targetPid) return true
      if (w32.koffi.address(w32.GetWindow(hwnd, GW_OWNER)) !== 0n) return true
      const style = w32.GetWindowLongPtrW(hwnd, GWL_STYLE)
      if ((style & WS_CAPTION) === 0) return true

      if (w32.DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMUTABLE_DARK_MODE, darkVal, 4) !== 0) {
        w32.DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMUTABLE_DARK_MODE_PRE20H1, darkVal, 4)
      }
      if (capVal) {
        w32.DwmSetWindowAttribute(hwnd, DWMWA_CAPTION_COLOR, capVal, 4)
      }
      return true
    }, w32.EnumWindowsProcPtr)

    try {
      w32.EnumWindows(cb, 0)
    } finally {
      w32.koffi.unregister(cb)
    }
  } catch {
    // Non-fatal: older Windows builds or non-host test environments may not expose DWM.
  }
}

// MONITORINFOEXW: cbSize(4) + rcMonitor(16) + rcWork(16) + dwFlags(4) + szDevice[32] wchar_t(64) = 104 bytes.
const MONITORINFOEXW_SIZE = 104
const MONITORINFOF_PRIMARY = 1
const MDT_EFFECTIVE_DPI = 0

/** Queries all connected displays and their taskbar-adjusted work areas on Windows. */
export async function getNativeDisplays(platform: NodeJS.Platform = process.platform): Promise<NativeDisplayInfo[]> {
  if (platform !== 'win32') return []
  try {
    const w32 = getWin32()
    const displays: NativeDisplayInfo[] = []
    const infoBuf = Buffer.alloc(MONITORINFOEXW_SIZE)
    const dpiX = new Uint32Array(1)
    const dpiY = new Uint32Array(1)

    const cb = w32.koffi.register((hMonitor: unknown) => {
      infoBuf.fill(0)
      infoBuf.writeUInt32LE(MONITORINFOEXW_SIZE, 0)
      if (!w32.GetMonitorInfoW(hMonitor, infoBuf)) return true

      const mLeft = infoBuf.readInt32LE(4)
      const mTop = infoBuf.readInt32LE(8)
      const mRight = infoBuf.readInt32LE(12)
      const mBottom = infoBuf.readInt32LE(16)

      const wLeft = infoBuf.readInt32LE(20)
      const wTop = infoBuf.readInt32LE(24)
      const wRight = infoBuf.readInt32LE(28)
      const wBottom = infoBuf.readInt32LE(32)

      const flags = infoBuf.readUInt32LE(36)
      const bounds: DisplayBounds = {
        x: mLeft,
        y: mTop,
        width: mRight - mLeft,
        height: mBottom - mTop
      }
      const workArea: DisplayBounds = {
        x: wLeft,
        y: wTop,
        width: wRight - wLeft,
        height: wBottom - wTop
      }
      if (!isDisplayBounds(bounds) || !isDisplayBounds(workArea)) return true

      let scaleFactor = 1
      if (w32.GetDpiForMonitor && w32.GetDpiForMonitor(hMonitor, MDT_EFFECTIVE_DPI, dpiX, dpiY) === 0 && dpiX[0] > 0) {
        scaleFactor = dpiX[0] / 96
      }

      displays.push({
        bounds,
        workArea,
        isPrimary: (flags & MONITORINFOF_PRIMARY) !== 0,
        scaleFactor
      })
      return true
    }, w32.MonitorEnumProcPtr)

    try {
      w32.EnumDisplayMonitors(null, null, cb, 0)
    } finally {
      w32.koffi.unregister(cb)
    }
    return displays
  } catch {
    return []
  }
}
