import { readFileSync } from 'fs'
import { defineConfig, type Plugin } from 'vite'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version?: string }

const externalNativeAddons: Plugin = {
  name: 'external-native-addons',
  enforce: 'pre',
  resolveId(source) {
    if (source.endsWith('.node') || source === 'cpu-features') {
      return { id: source, external: true }
    }
    return null
  }
}

export default defineConfig({
  define: {
    __FERRY_APP_VERSION__: JSON.stringify(String(pkg.version || '0.0.0'))
  },
  plugins: [externalNativeAddons],
  publicDir: false,
  ssr: {
    noExternal: true,
    external: ['cpu-features']
  },
  build: {
    ssr: 'src/sidecar/index.ts',
    outDir: 'out/sidecar',
    emptyOutDir: true,
    target: 'node24',
    minify: 'esbuild',
    commonjsOptions: {
      ignore: (id) => id.endsWith('.node') || id === 'cpu-features'
    },
    rollupOptions: {
      external: ['cpu-features', /\.node$/],
      output: { format: 'cjs', entryFileNames: 'index.cjs', inlineDynamicImports: true },
      onwarn(warning, warn) {
        const msg = warning.message.replace(/\\/g, '/')
        const fromCompressCommons =
          warning.ids?.some((id) => id.replace(/\\/g, '/').includes('node_modules/compress-commons/')) ||
          msg.includes('node_modules/compress-commons/')
        if (warning.code === 'UNUSED_EXTERNAL_IMPORT' && fromCompressCommons) {
          return
        }
        warn(warning)
      }
    }
  }
})
