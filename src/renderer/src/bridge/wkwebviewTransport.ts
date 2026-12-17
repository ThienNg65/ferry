import type { NeutralinoTransport } from './neutralinoApi'

declare const __FERRY_APP_VERSION__: string | undefined

interface NativeBridge {
  postMessage: (message: unknown) => void
}

interface DropFile {
  name: string
  path: string
  size: number
  mtime: number
  isDir: boolean
}

export interface DirectEndpoint {
  port: number
  token: string
}

export interface NativeBatchItem {
  event: string
  detail: unknown
}

interface NativeHook {
  emit: (event: string, detail: unknown) => void
  emitBatch?: (items: NativeBatchItem[]) => void
  reply: (id: number, result: unknown, error?: string) => void
  setDropFiles: (files: DropFile[]) => void
}

export function createDirectEndpointLatch() {
  let resolved: DirectEndpoint | null = null
  const waiters: Array<(endpoint: DirectEndpoint | null) => void> = []

  const resolve = (endpoint: DirectEndpoint): void => {
    resolved = endpoint
    while (waiters.length > 0) {
      waiters.shift()?.(endpoint)
    }
  }

  const waitForDirectEndpoint = (timeoutMs = 5_000): Promise<DirectEndpoint | null> => {
    if (resolved) {
      return Promise.resolve(resolved)
    }
    return new Promise((done) => {
      const onEndpoint = (endpoint: DirectEndpoint | null): void => {
        clearTimeout(timer)
        done(endpoint)
      }
      const timer = setTimeout(() => {
        const idx = waiters.indexOf(onEndpoint)
        if (idx >= 0) {
          waiters.splice(idx, 1)
        }
        done(null)
      }, timeoutMs)
      waiters.push(onEndpoint)
    })
  }

  return { resolve, waitForDirectEndpoint }
}

export function dispatchNativeBatch(
  emit: (event: string, detail: unknown) => void,
  items: NativeBatchItem[]
): void {
  if (!Array.isArray(items)) {
    return
  }
  for (const item of items) {
    if (item && typeof item.event === 'string') {
      emit(item.event, item.detail)
    }
  }
}

declare global {
  interface Window {
    webkit?: { messageHandlers?: { ferry?: NativeBridge } }
    __ferryNative?: NativeHook
  }
}

export function isNativeWebKitHost(): boolean {
  return typeof window !== 'undefined' && !!window.webkit?.messageHandlers?.ferry
}

export const isWKWebViewHost = isNativeWebKitHost

export function createNativeWebKitTransport(bridge?: NativeBridge): NeutralinoTransport {
  const native = bridge ?? window.webkit?.messageHandlers?.ferry
  if (!native) {
    throw new Error('Native WebKit bridge is unavailable')
  }
  const listeners = new Map<string, Set<(detail: unknown) => void>>()
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  let nextId = 1
  let dropFiles: DropFile[] = []
  const directEndpointLatch = createDirectEndpointLatch()

  const hook: NativeHook = {
    setDropFiles: (files) => {
      dropFiles = Array.isArray(files) ? files : []
    },
    emit: (event, detail) => {
      if (event === 'rpc_event' && detail && typeof detail === 'object') {
        const record = detail as { channel?: unknown; payload?: unknown }
        if (record.channel === 'sidecar:directEndpoint' && record.payload && typeof record.payload === 'object') {
          const ep = record.payload as { port?: unknown; token?: unknown }
          if (
            typeof ep.port === 'number' &&
            Number.isInteger(ep.port) &&
            ep.port > 0 &&
            ep.port <= 65535 &&
            typeof ep.token === 'string' &&
            ep.token.length > 0
          ) {
            directEndpointLatch.resolve({ port: ep.port, token: ep.token })
            return
          }
        }
      }
      for (const handler of [...(listeners.get(event) ?? [])]) {
        handler(detail)
      }
    },
    emitBatch: (items) => {
      dispatchNativeBatch(hook.emit, items)
    },
    reply: (id, result, error) => {
      const entry = pending.get(id)
      if (!entry) {
        return
      }
      pending.delete(id)
      if (error) {
        entry.reject(new Error(error))
      } else {
        entry.resolve(result)
      }
    }
  }

  const call = <T>(op: string, args?: unknown): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
      try {
        native.postMessage({ id, op, args })
      } catch (e) {
        pending.delete(id)
        reject(e instanceof Error ? e : new Error(String(e)))
      }
    })

  const fire = (op: string, args?: unknown): Promise<void> => call<void>(op, args).then(() => undefined)

  return {
    pathForFile: (file) => {
      const sameName = dropFiles.filter((f) => f.name === file.name)
      const exact = sameName.find((f) => f.size === file.size && f.mtime === file.lastModified)
      return (exact ?? (sameName.length === 1 ? sameName[0] : undefined))?.path ?? ''
    },
    init: () => {
      window.__ferryNative = hook
      void call('init').catch(() => undefined)
    },
    onEvent: (event, handler) => {
      let set = listeners.get(event)
      if (!set) {
        set = new Set()
        listeners.set(event, set)
      }
      set.add(handler)
      return () => {
        set.delete(handler)
      }
    },
    dispatchExtension: (_extensionId, event, data) => fire('sidecar', { event, data }),
    getExtensionStats: () => call('stats'),
    minimizeWindow: () => fire('window.minimize'),
    isWindowMinimized: () => call('window.isMinimized'),
    maximizeWindow: () => fire('window.maximize'),
    unmaximizeWindow: () => fire('window.unmaximize'),
    isWindowMaximized: () => call('window.isMaximized'),
    setFullScreen: () => fire('window.setFullScreen'),
    exitFullScreen: () => fire('window.exitFullScreen'),
    isWindowFullScreen: () => call('window.isFullScreen'),
    showWindow: () => fire('window.show'),
    setWindowTitle: (title) => fire('window.setTitle', { title }),
    getWindowPosition: () => call('window.getPosition'),
    getWindowSize: () => call('window.getSize'),
    setWindowSize: (options) => fire('window.setSize', options),
    moveWindow: (x, y) => fire('window.move', { x, y }),
    exitApp: () => fire('app.exit'),
    openExternal: (url) => fire('openExternal', { url }),
    showOpenDialog: (title, options) => call('dialog.open', { title, ...options }),
    showFolderDialog: (title, options) => call('dialog.folder', { title, ...options }),
    showSaveDialog: (title, options) => call('dialog.save', { title, ...options }),
    readClipboardText: () => call('clipboard.readText'),
    getKnownPath: (name) => call('path.get', { name }),
    logDebug: (message) => fire('log', { message }),
    waitForDirectEndpoint: (timeoutMs) => directEndpointLatch.waitForDirectEndpoint(timeoutMs),
    getAppVersion: () => (typeof __FERRY_APP_VERSION__ === 'string' && __FERRY_APP_VERSION__ ? __FERRY_APP_VERSION__ : '0.0.0')
  }
}

export const createWKWebViewTransport = createNativeWebKitTransport
