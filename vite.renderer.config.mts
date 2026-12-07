import { readFileSync } from 'fs'
import { resolve } from 'path'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import ui from '@nuxt/ui/vite'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version?: string }

export default defineConfig({
  define: {
    __FERRY_APP_VERSION__: JSON.stringify(String(pkg.version || '0.0.0'))
  },
  root: resolve(__dirname, 'src/renderer'),
  base: './',
  plugins: [
    vue(),
    ui({
      router: false,
      ui: {
        colors: { primary: 'brand', neutral: 'slate' },
        checkbox: { slots: { base: 'rounded-[3px]' } },
        // Overlay layer scale. Nuxt UI sets no z-index, so portals stack by DOM order and anything
        // opened from inside a z-indexed ancestor lands behind it. Scale: Companion panel and
        // notice 40 < modal 50 < globally mounted dialogs 55 (Upgrade, TailLimit, Connection, Legal) < popover/menu/select 60 < tooltip 70 < toast 100 (Nuxt UI default).
        // A dialog mounted at App root must use 55: its portal precedes later-mounted modals in body, so at equal z it would render behind them.
        modal: { slots: { overlay: 'z-[50]', content: 'z-[50]' } },
        slideover: { slots: { overlay: 'z-[50]', content: 'z-[50]' } },
        drawer: { slots: { overlay: 'z-[50]', content: 'z-[50]' } },
        popover: { slots: { content: 'z-[60]' } },
        dropdownMenu: { slots: { content: 'z-[60]' } },
        contextMenu: { slots: { content: 'z-[60]' } },
        select: { slots: { content: 'z-[60]' } },
        selectMenu: { slots: { content: 'z-[60]' } },
        inputMenu: { slots: { content: 'z-[60]' } },
        tooltip: { slots: { content: 'z-[70]' } }
      }
    })
  ],
  resolve: {
    alias: {
      '@renderer': resolve(__dirname, 'src/renderer/src'),
      '@': resolve(__dirname, 'src/renderer/src'),
      '@shared': resolve(__dirname, 'src/shared')
    }
  },
  build: {
    outDir: resolve(__dirname, 'out/renderer'),
    emptyOutDir: true,
    rollupOptions: {
      onwarn(warning, warn) {
        const id = (warning.id ?? '').replace(/\\/g, '/')
        const msg = warning.message.replace(/\\/g, '/')
        if (warning.code === 'INVALID_ANNOTATION' && (id.includes('node_modules/@vueuse/') || msg.includes('node_modules/@vueuse/'))) {
          return
        }
        warn(warning)
      },
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/')
          if (
            norm.includes('/src/renderer/src/utils/companion') ||
            norm.endsWith('/CHANGELOG.md') ||
            norm.includes('/CHANGELOG.md?raw')
          ) {
            return 'companion-engine'
          }

          if (!norm.includes('/node_modules/')) return

          if (
            norm.includes('/node_modules/vue/') ||
            norm.includes('/node_modules/@vue/') ||
            norm.includes('/node_modules/pinia/') ||
            norm.includes('/node_modules/@vueuse/')
          ) {
            return 'vendor-vue'
          }

          if (
            norm.includes('/node_modules/reka-ui/') ||
            norm.includes('/node_modules/@floating-ui/') ||
            norm.includes('/node_modules/@internationalized/') ||
            norm.includes('/node_modules/aria-hidden/') ||
            norm.includes('/node_modules/vaul-vue/') ||
            norm.includes('/node_modules/defu/') ||
            norm.includes('/node_modules/ohash/')
          ) {
            return 'vendor-reka'
          }

          if (
            norm.includes('/node_modules/@nuxt/ui/') ||
            norm.includes('/node_modules/tailwind-variants/') ||
            norm.includes('/node_modules/tailwind-merge/') ||
            norm.includes('/node_modules/@iconify/vue/')
          ) {
            return 'vendor-ui'
          }

          if (norm.includes('/node_modules/@neutralinojs/')) {
            return 'vendor-neutralino'
          }

          if (norm.includes('/node_modules/@tanstack/')) {
            return 'vendor-tanstack'
          }

          if (
            norm.includes('/node_modules/@codemirror/view/') ||
            norm.includes('/node_modules/@codemirror/state/') ||
            norm.includes('/node_modules/@codemirror/language/') ||
            norm.includes('/node_modules/@lezer/common/') ||
            norm.includes('/node_modules/@lezer/highlight/') ||
            norm.includes('/node_modules/@lezer/lr/')
          ) {
            return 'vendor-codemirror-core'
          }

          if (
            norm.includes('/node_modules/codemirror/') ||
            norm.includes('/node_modules/vue-codemirror/') ||
            norm.includes('/node_modules/@replit/codemirror-vim/') ||
            norm.includes('/node_modules/@codemirror/commands/') ||
            norm.includes('/node_modules/@codemirror/autocomplete/') ||
            norm.includes('/node_modules/@codemirror/lint/') ||
            norm.includes('/node_modules/@codemirror/search/') ||
            norm.includes('/node_modules/@codemirror/theme-one-dark/')
          ) {
            return 'vendor-codemirror-ext'
          }
        }
      }
    }
  }
})
