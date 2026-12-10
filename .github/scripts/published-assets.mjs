import { appendFileSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const REQUIRED = [
  { label: 'Ferry-Setup-*.exe', pattern: /^Ferry-Setup-.+\.exe$/ },
  { label: 'Ferry-Portable-*-win-x64.zip', pattern: /^Ferry-Portable-.+-win-x64\.zip$/ },
  { label: 'latest.yml', pattern: /^latest\.yml$/ },
  { label: 'latest.yml.sig', pattern: /^latest\.yml\.sig$/ }
]

export const REQUIRED_RELEASE_ASSETS = REQUIRED.map((asset) => asset.label)

export function classifyPublishedAssets(names) {
  const missing = REQUIRED.filter((asset) => !names.some((name) => asset.pattern.test(name))).map((asset) => asset.label)
  if (missing.length === REQUIRED.length) return { state: 'none', missing }
  return { state: missing.length === 0 ? 'complete' : 'partial', missing }
}

function main(argv = process.argv.slice(2)) {
  const outputFlag = argv.indexOf('--github-output')
  const outputFile = outputFlag === -1 ? undefined : argv[outputFlag + 1]
  const release = JSON.parse(readFileSync(0, 'utf8'))
  const { state, missing } = classifyPublishedAssets((release.assets ?? []).map((asset) => asset.name))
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
