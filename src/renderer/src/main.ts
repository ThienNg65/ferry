const rendererStartTime = performance.now()
const rendererTimeOrigin = performance.timeOrigin
if (typeof window !== 'undefined') {
  ;(window as unknown as { __FERRY_RENDERER_TIME__?: { start: number; timeOrigin: number } }).__FERRY_RENDERER_TIME__ = {
    start: rendererStartTime,
    timeOrigin: rendererTimeOrigin
  }
}

import './assets/main.css'
import './assets/micro-interactions.css'
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { addCollection, setCustomIconLoader, type IconifyJSON } from '@iconify/vue'
import ui from '@nuxt/ui/vue-plugin'
import App from './App.vue'
import { installNeutralinoApi } from './bridge/neutralinoApi'
import { startupIcons } from './startupIcons'

// Pre-register essential startup icons to prevent setCustomIconLoader from
// intercepting and triggering heavy icons.json import during initial Vue mount.
addCollection(startupIcons)


// Full Lucide set (554KB/6135 icons) is registered AFTER first paint via a
// dynamic import, not a static one — a static `import ... from '...json'`
// would still be hoisted and parsed before `mount()` below runs, blocking
// cold-start regardless of where the import statement sits in this file.
// Memoized so both the idle-scheduled call below AND the custom loader (see
// setCustomIconLoader call) share the exact same in-flight/settled promise
// rather than importing the JSON twice.
let lucideLoad: Promise<void> | null = null
function ensureLucideLoaded(): Promise<void> {
  if (!lucideLoad) {
    lucideLoad = import('@iconify-json/lucide/icons.json?url')
      .then((mod) => fetch(mod.default))
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load Lucide icons (${res.status})`)
        return res.json() as Promise<IconifyJSON>
      })
      .then((data) => {
        addCollection(data)
      })
  }
  return lucideLoad
}

// Icons requested before the load above resolves (e.g. the title bar/tab
// bar/sites list rendered in the very first frame) must NOT fall back to
// Iconify's default behavior of fetching from api.iconify.design/
// api.unisvg.com/api.simplesvg.com — blocked by our CSP (`default-src
// 'self'`) and previously surfaced as console errors. Registering this
// custom loader for the `lucide` prefix intercepts that fallback: instead of
// hitting the network, it awaits the SAME `ensureLucideLoaded()` promise,
// so once the deferred load finishes, Iconify's own storage/callback system
// re-checks and wakes up every icon that was waiting — not just new ones.
// (A loader that never resolves would instead strand those icons blank
// forever, since Iconify only re-notifies waiting instances when a load
// attempt actually settles.) `@nuxt/ui`'s own icon component imports the
// same `@iconify/vue` module, so this covers its internal default icons too.
setCustomIconLoader(async () => {
  await ensureLucideLoaded()
  return null
}, 'lucide')

// Install the Neutralino WS/sidecar bridge synchronously before Vue stores initialize.
installNeutralinoApi()

// Benign Chromium ResizeObserver notification raised by virtualized tables
// during rapid splitter drags — never reflects an actual error.
window.addEventListener('error', (event) => {
  if (event.message?.includes('ResizeObserver loop')) {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
})

window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason
  console.error('[renderer] unhandledrejection:', reason instanceof Error ? reason.message : String(reason))
})

const app = createApp(App)
app.config.errorHandler = (err, _instance, info) => {
  console.error(`[renderer] Vue error (${info}):`, err instanceof Error ? err.message : String(err))
}
app.use(createPinia()).use(ui).mount('#app')

// The installed MSIX smoke test requests a renderer-to-sidecar round trip at launch.
const neutralinoArgs = (window as Window & { NL_ARGS?: string[] }).NL_ARGS
if (neutralinoArgs?.includes('--ferry-msix-smoke')) {
  void import('./msixStartupSmoke')
    .then(({ reportMsixStartup }) => reportMsixStartup())
    .catch((error) => console.error('Could not report MSIX startup result', error))
}

function scheduleIdle(cb: () => void): void {
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(() => cb())
  } else {
    window.setTimeout(cb, 0)
  }
}

scheduleIdle(ensureLucideLoaded)
