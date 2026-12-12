import { readFileSync } from 'fs'
import { defineConfig, loadEnv, type Plugin } from 'vite'
// @ts-expect-error plain .mjs helper shared with its vitest test
import { parseEd25519PublicKey, parseLicensePublicKey } from './scripts/lib/licensePublicKey.mjs'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version?: string }
const env = loadEnv('', __dirname, 'FERRY_')

const licensePublicKey = process.env.FERRY_LICENSE_PUBLIC_KEY || env.FERRY_LICENSE_PUBLIC_KEY || ''
if (process.env.FERRY_RELEASE_BUILD === '1' && !licensePublicKey) {
  throw new Error('FERRY_RELEASE_BUILD=1 requires FERRY_LICENSE_PUBLIC_KEY (Ed25519 SPKI PEM) to be set')
}
const licensePublicKeyPem = licensePublicKey
  ? (parseLicensePublicKey(licensePublicKey) as string)
  : ''
const updatePublicKey = process.env.FERRY_UPDATE_PUBLIC_KEY || env.FERRY_UPDATE_PUBLIC_KEY || ''
if (process.env.FERRY_RELEASE_BUILD === '1' && !updatePublicKey) {
  throw new Error('FERRY_RELEASE_BUILD=1 requires FERRY_UPDATE_PUBLIC_KEY (Ed25519 SPKI PEM) to be set')
}
const updatePublicKeyPem = updatePublicKey
  ? (parseEd25519PublicKey(updatePublicKey, 'FERRY_UPDATE_PUBLIC_KEY') as string)
  : ''
const licenseApiUrl = process.env.FERRY_LICENSE_API_URL || env.FERRY_LICENSE_API_URL || 'https://www.ferryssh.com/api'
const builtinGeminiKey = (process.env.FERRY_BUILTIN_GEMINI_KEY || env.FERRY_BUILTIN_GEMINI_KEY || '').trim()
if (process.env.FERRY_RELEASE_BUILD === '1' && new URL(licenseApiUrl).protocol !== 'https:') {
  throw new Error('FERRY_RELEASE_BUILD=1 requires FERRY_LICENSE_API_URL to use https')
}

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
    __FERRY_APP_VERSION__: JSON.stringify(String(pkg.version || '0.0.0')),
    __FERRY_ALLOW_TEST_OVERRIDE__: 'false',
    __FERRY_LICENSE_PUBLIC_KEY__: JSON.stringify(licensePublicKeyPem),
    __FERRY_UPDATE_PUBLIC_KEY__: JSON.stringify(updatePublicKeyPem),
    __FERRY_LICENSE_API_URL__: JSON.stringify(licenseApiUrl),
    __FERRY_BUILTIN_GEMINI_KEY__: JSON.stringify(builtinGeminiKey),
    __FERRY_MAS_BUILD__: JSON.stringify(process.env.FERRY_MAS_BUILD === '1')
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
