import { appendFileSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const RELEASE_ASSET_CHANNELS = {
  windows: [
    { label: 'Ferry-Setup-*.exe', pattern: /^Ferry-Setup-.+\.exe$/ },
    { label: 'Ferry-Portable-*-win-x64.zip', pattern: /^Ferry-Portable-.+-win-x64\.zip$/ },
    { label: 'latest.yml', pattern: /^latest\.yml$/ },
    { label: 'latest.yml.sig', pattern: /^latest\.yml\.sig$/ }
  ],
  'linux-x64': [
    { label: 'Ferry-*-linux-x64.tar.gz', pattern: /^Ferry-.+-linux-x64\.tar\.gz$/ },
    { label: 'ferry_*_amd64.deb', pattern: /^ferry_.+_amd64\.deb$/ },
    { label: 'ferry-*-1.x86_64.rpm', pattern: /^ferry-.+-1\.x86_64\.rpm$/ },
    { label: 'SHA256SUMS-linux-x64.txt', pattern: /^SHA256SUMS-linux-x64\.txt$/ },
    { label: 'latest-linux-x64.yml', pattern: /^latest-linux-x64\.yml$/ },
    { label: 'latest-linux-x64.yml.sig', pattern: /^latest-linux-x64\.yml\.sig$/ }
  ],
  'linux-arm64': [
    { label: 'Ferry-*-linux-arm64.tar.gz', pattern: /^Ferry-.+-linux-arm64\.tar\.gz$/ },
    { label: 'ferry_*_arm64.deb', pattern: /^ferry_.+_arm64\.deb$/ },
    { label: 'ferry-*-1.aarch64.rpm', pattern: /^ferry-.+-1\.aarch64\.rpm$/ },
    { label: 'SHA256SUMS-linux-arm64.txt', pattern: /^SHA256SUMS-linux-arm64\.txt$/ },
    { label: 'latest-linux-arm64.yml', pattern: /^latest-linux-arm64\.yml$/ },
    { label: 'latest-linux-arm64.yml.sig', pattern: /^latest-linux-arm64\.yml\.sig$/ }
  ],
  'macos-direct': [
    { label: 'Ferry-*-arm64.dmg', pattern: /^Ferry-.+-arm64\.dmg$/ },
    { label: 'Ferry-*-x86_64.dmg', pattern: /^Ferry-.+-x86_64\.dmg$/ },
    { label: 'SHA256SUMS-macos.txt', pattern: /^SHA256SUMS-macos\.txt$/ },
    { label: 'latest-mac-arm64.yml', pattern: /^latest-mac-arm64\.yml$/ },
    { label: 'latest-mac-arm64.yml.sig', pattern: /^latest-mac-arm64\.yml\.sig$/ },
    { label: 'latest-mac-x86_64.yml', pattern: /^latest-mac-x86_64\.yml$/ },
    { label: 'latest-mac-x86_64.yml.sig', pattern: /^latest-mac-x86_64\.yml\.sig$/ }
  ]
}

export const REQUIRED_RELEASE_ASSETS = RELEASE_ASSET_CHANNELS.windows.map((asset) => asset.label)

export function classifyPublishedAssets(names, channel = 'windows') {
  if (!Object.hasOwn(RELEASE_ASSET_CHANNELS, channel)) {
    throw new Error(`Unknown release asset channel: ${channel}`)
  }
  const required = RELEASE_ASSET_CHANNELS[channel]
  const missing = required.filter((asset) => !names.some((name) => asset.pattern.test(name))).map((asset) => asset.label)
  if (missing.length === required.length) return { state: 'none', missing }
  return { state: missing.length === 0 ? 'complete' : 'partial', missing }
}

function main(argv = process.argv.slice(2)) {
  const outputFlag = argv.indexOf('--github-output')
  const outputFile = outputFlag === -1 ? undefined : argv[outputFlag + 1]
  const channelFlag = argv.indexOf('--channel')
  const channel = channelFlag === -1 ? 'windows' : argv[channelFlag + 1]
  const release = JSON.parse(readFileSync(0, 'utf8'))
  const { state, missing } = classifyPublishedAssets((release.assets ?? []).map((asset) => asset.name), channel)
  if (state === 'partial') {
    console.log(
      `::error::The release is only partly published (missing: ${missing.join(', ')}). Rebuilding would replace assets users may already have downloaded, so delete the incomplete release by hand and re-run.`
    )
    process.exit(1)
  }
  const line = `published=${state === 'complete'}\n`
  if (outputFile) appendFileSync(outputFile, line)
  else process.stdout.write(line)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
