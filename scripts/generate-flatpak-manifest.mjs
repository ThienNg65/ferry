import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const APP_ID = 'com.ferryssh.Ferry'
const RELEASE_URL = 'https://github.com/ThienNg65/ferry-release/releases/download'
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_OUTPUT = resolve(REPO_ROOT, 'dist', 'flatpak', `${APP_ID}.yml`)

function assertSha256(value, label) {
  if (!/^[a-f0-9]{64}$/i.test(value ?? '')) {
    throw new Error(`Expected a 64-character SHA-256 hash for ${label}`)
  }
  return value.toLowerCase()
}

export function renderFlatpakManifest({ version, x64Sha256, arm64Sha256 }) {
  if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(version ?? '')) {
    throw new Error('Version must be a stable numeric release, e.g. 1.13.0')
  }
  const x64Hash = assertSha256(x64Sha256, 'x64')
  const arm64Hash = assertSha256(arm64Sha256, 'arm64')

  return [
    `id: ${APP_ID}`,
    'runtime: org.gnome.Platform',
    "runtime-version: '47'",
    'sdk: org.gnome.Sdk',
    'command: ferry',
    'finish-args:',
    '  - --share=network',
    '  - --share=ipc',
    '  - --socket=fallback-x11',
    '  - --socket=wayland',
    '  - --device=dri',
    '  - --socket=ssh-auth',
    '  - --talk-name=org.freedesktop.secrets',
    '  - --filesystem=~/.ssh:ro',
    '',
    'modules:',
    '  - name: ferry',
    '    buildsystem: simple',
    '    build-commands:',
    '      - install -Dm755 ferry /app/bin/ferry',
    '      - mkdir -p /app/lib/ferry',
    '      - cp -a lib/ferry/. /app/lib/ferry/',
    "      - printf 'flatpak\\n' > /app/lib/ferry/.packaged",
    `      - install -Dm644 ${APP_ID}.desktop /app/share/applications/${APP_ID}.desktop`,
    `      - install -Dm644 ${APP_ID}.metainfo.xml /app/share/metainfo/${APP_ID}.metainfo.xml`,
    `      - install -Dm644 ${APP_ID}.png /app/share/icons/hicolor/512x512/apps/${APP_ID}.png`,
    '    sources:',
    '      - type: archive',
    '        only-arches:',
    '          - x86_64',
    `        url: ${RELEASE_URL}/ferry-v${version}/Ferry-${version}-linux-x64.tar.gz`,
    `        sha256: ${x64Hash}`,
    '        strip-components: 1',
    '      - type: archive',
    '        only-arches:',
    '          - aarch64',
    `        url: ${RELEASE_URL}/ferry-v${version}/Ferry-${version}-linux-arm64.tar.gz`,
    `        sha256: ${arm64Hash}`,
    '        strip-components: 1',
    '      - type: file',
    `        path: ${APP_ID}.desktop`,
    '      - type: file',
    `        path: ${APP_ID}.metainfo.xml`,
    '      - type: file',
    `        path: ${APP_ID}.png`,
    ''
  ].join('\n')
}

export async function generateFlatpakManifest({
  version,
  x64Sha256,
  arm64Sha256,
  outputPath = DEFAULT_OUTPUT
}) {
  const manifest = renderFlatpakManifest({ version, x64Sha256, arm64Sha256 })
  const target = resolve(outputPath)
  const outDir = dirname(target)
  await mkdir(outDir, { recursive: true })
  await writeFile(target, manifest, 'utf8')
  await Promise.all([
    copyFile(resolve(REPO_ROOT, 'build', 'linux', `${APP_ID}.desktop`), resolve(outDir, `${APP_ID}.desktop`)),
    copyFile(resolve(REPO_ROOT, 'build', 'linux', `${APP_ID}.metainfo.xml`), resolve(outDir, `${APP_ID}.metainfo.xml`)),
    copyFile(resolve(REPO_ROOT, 'resources', 'ferry.png'), resolve(outDir, `${APP_ID}.png`))
  ])
  return target
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const options = {}
  for (let i = 0; i < args.length; i += 2) {
    if (!['--version', '--x64-sha256', '--arm64-sha256', '--output'].includes(args[i]) || !args[i + 1]) {
      console.error('Usage: node scripts/generate-flatpak-manifest.mjs --version X.Y.Z --x64-sha256 <hash> --arm64-sha256 <hash> [--output <file>]')
      process.exitCode = 1
      break
    }
    options[args[i]] = args[i + 1]
  }
  if (!process.exitCode) {
    generateFlatpakManifest({
      version: options['--version'],
      x64Sha256: options['--x64-sha256'],
      arm64Sha256: options['--arm64-sha256'],
      outputPath: options['--output']
    }).then((target) => {
      console.log(`Flatpak manifest created: ${target}`)
    }).catch((error) => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    })
  }
}
