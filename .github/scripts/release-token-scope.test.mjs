import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const workflowUrl = new URL('../workflows/release.yml', import.meta.url)
const workflow = await readFile(workflowUrl, 'utf8')
const lines = workflow.split(/\r?\n/)
const macosWorkflow = await readFile(new URL('../workflows/macos-direct.yml', import.meta.url), 'utf8')
const macosLines = macosWorkflow.split(/\r?\n/)

function indentation(line) {
  return line.match(/^ */)?.[0].length ?? 0
}

function blockAfter(sourceLines, startIndex, parentIndent) {
  let end = sourceLines.length
  for (let index = startIndex + 1; index < sourceLines.length; index += 1) {
    const line = sourceLines[index]
    if (!line.trim() || line.trimStart().startsWith('#')) continue
    if (indentation(line) <= parentIndent) {
      end = index
      break
    }
  }
  return sourceLines.slice(startIndex + 1, end)
}

function findBlock(sourceLines, header, indent) {
  const expected = `${' '.repeat(indent)}${header}:`
  const start = sourceLines.findIndex(line => line === expected)
  if (start === -1) return []
  return blockAfter(sourceLines, start, indent)
}

function job(name, sourceLines = lines) {
  const start = sourceLines.findIndex(line => line === `  ${name}:`)
  assert.notEqual(start, -1, `Missing release job: ${name}`)
  return [sourceLines[start], ...blockAfter(sourceLines, start, 2)]
}

function step(jobLines, name) {
  const start = jobLines.findIndex(line => line === `      - name: ${name}`)
  assert.notEqual(start, -1, `Missing workflow step: ${name}`)
  return [jobLines[start], ...blockAfter(jobLines, start, 6)]
}

function stepUsing(jobLines, action) {
  const [name, ref] = action.split('@')
  const pinned = ref
    ? new RegExp(`^      - uses: ${name}@[0-9a-f]{40} # ${ref}$`)
    : new RegExp(`^      - uses: ${name}@[0-9a-f]{40}(?: # .+)?$`)
  const start = jobLines.findIndex(line => line === `      - uses: ${action}` || pinned.test(line))
  assert.notEqual(start, -1, `Missing workflow action: ${action}`)
  return [jobLines[start], ...blockAfter(jobLines, start, 6)]
}

function stepEnv(stepLines) {
  return findBlock(stepLines, 'env', 8)
}

function assertNoReleaseCredentials(envLines, context) {
  assert.doesNotMatch(
    envLines.join('\n'),
    /^\s*(?:GH_TOKEN|PUBLIC_RELEASE_TOKEN|SOURCE_RELEASE_TOKEN|SIGNPATH_API_TOKEN|LEGACY_TOKEN|RELEASE_SYNC_TOKEN|WINGET_PR_TOKEN):/m,
    `${context} must not inherit release credentials`
  )
}

test('release jobs do not expose publishing credentials at job scope', () => {
  for (const name of ['release-please', 'sync-public-readme', 'publish-assets', 'publish-linux-x64', 'publish-linux-arm64']) {
    const env = findBlock(job(name), 'env', 4)
    assertNoReleaseCredentials(env, `${name} job environment`)
  }
  for (const name of ['preflight', 'build-direct', 'publish-and-update-cask']) {
    const env = findBlock(job(name, macosLines), 'env', 4)
    assertNoReleaseCredentials(env, `macos-direct.${name} job environment`)
  }
})

test('release PR VERSION sync receives token only in its dedicated step', () => {
  const releasePleaseJob = job('release-please')
  for (const action of ['actions/checkout', 'actions/setup-node']) {
    assertNoReleaseCredentials(stepUsing(releasePleaseJob, action), `${action} in release-please`)
  }

  const sync = step(releasePleaseJob, 'Sync VERSION file on release PR')
  assert.match(
    stepEnv(sync).join('\n'),
    /^\s+RELEASE_SYNC_TOKEN: \$\{\{ secrets\.RELEASE_TOKEN \|\| secrets\.GITHUB_TOKEN \}\}$/m
  )
  assert.doesNotMatch(stepEnv(sync).join('\n'), /^\s+PUBLIC_RELEASE_TOKEN:/m)
})

test('public repository visibility checks use an unauthenticated read', () => {
  for (const name of ['sync-public-readme', 'publish-assets', 'publish-linux-x64', 'publish-linux-arm64']) {
    const verify = step(job(name), 'Verify public publishing access')
    assertNoReleaseCredentials(stepEnv(verify), `${name} visibility check`)
    assert.match(verify.join('\n'), /curl --fail --silent --show-error/)
    assert.match(verify.join('\n'), /https:\/\/api\.github\.com\/repos\//)
    assert.match(verify.join('\n'), /visibility/)
    assert.doesNotMatch(verify.join('\n'), /gh api/)
  }
  for (const name of ['preflight', 'publish-and-update-cask']) {
    const verify = step(job(name, macosLines), 'Verify public publishing access')
    assertNoReleaseCredentials(stepEnv(verify), `macos-direct.${name} visibility check`)
    assert.match(verify.join('\n'), /curl --fail --silent --show-error/)
  }
})

test('README sync receives the public token only in its publishing step', () => {
  const readmeJob = job('sync-public-readme')
  for (const action of ['actions/checkout', 'actions/setup-node']) {
    assertNoReleaseCredentials(stepUsing(readmeJob, action), `${action} in sync-public-readme`)
  }

  const sync = step(readmeJob, 'Sync public README template')
  assert.match(stepEnv(sync).join('\n'), /^\s+PUBLIC_RELEASE_TOKEN: \$\{\{ secrets\.PUBLIC_RELEASE_TOKEN \}\}$/m)
  assert.doesNotMatch(stepEnv(sync).join('\n'), /^\s+GH_TOKEN:/m)
})

test('release build and tests do not receive the public token', () => {
  const publishJob = job('publish-assets')
  const untrustedSteps = [
    'Resolve release target',
    'Verify checked-out release tag commit',
    'Verify public publishing access',
    'Verify package version matches release tag',
    'Typecheck release commit',
    'Run release regression tests',
    'Test release automation scripts',
    'Install and verify NSIS compiler',
    'Build and Package Neutralino',
    'Smoke test Neutralino package',
    'Upload unsigned installer for signing',
    'Submit signing request to SignPath',
    'Regenerate update metadata for signed binary',
    'Verify complete installer and update metadata',
    'Generate WinGet manifests',
    'Upload WinGet manifests',
    'Trigger website rebuild'
  ]

  for (const name of untrustedSteps) {
    const current = step(publishJob, name)
    assertNoReleaseCredentials(stepEnv(current), `${name} step`)
  }

  assertNoReleaseCredentials(
    stepUsing(publishJob, 'actions/checkout'),
    'release checkout'
  )
  assertNoReleaseCredentials(
    stepUsing(publishJob, './.github/actions/setup-node-deps'),
    'dependency installation'
  )
})

test('public changelog commit receives the API token only in its dedicated step', () => {
  const publishJob = job('publish-assets')
  const createCommit = step(publishJob, 'Create verified public changelog commit')
  const env = stepEnv(createCommit).join('\n')
  assert.match(env, /^\s+PUBLIC_RELEASE_TOKEN: \$\{\{ secrets\.PUBLIC_RELEASE_TOKEN \}\}$/m)
  assert.match(env, /^\s+SOURCE_RELEASE_TOKEN: \$\{\{ secrets\.RELEASE_TOKEN \|\| secrets\.GITHUB_TOKEN \}\}$/m)
  assert.doesNotMatch(env, /^\s+GH_TOKEN:/m)
})

test('GitHub CLI publishing and legacy bridge credentials remain step-scoped', () => {
  const publishJob = job('publish-assets')
  const release = step(publishJob, 'Publish signed-commit-backed public GitHub Release')
  assert.match(stepEnv(release).join('\n'), /^\s+GH_TOKEN: \$\{\{ secrets\.PUBLIC_RELEASE_TOKEN \}\}$/m)

  const legacy = step(publishJob, 'Publish legacy bridge release')
  assert.match(stepEnv(legacy).join('\n'), /^\s+LEGACY_TOKEN: \$\{\{ secrets\.RELEASE_TOKEN \|\| secrets\.GITHUB_TOKEN \}\}$/m)
  assert.match(legacy.join('\n'), /GH_TOKEN="\$LEGACY_TOKEN" gh release upload/)
  assert.doesNotMatch(stepEnv(legacy).join('\n'), /^\s+GH_TOKEN:/m)

  const wingetPr = step(publishJob, 'Publish WinGet package PR')
  assert.match(stepEnv(wingetPr).join('\n'), /^\s+WINGET_PR_TOKEN: \$\{\{ secrets\.WINGET_PR_TOKEN \}\}$/m)
  assert.doesNotMatch(stepEnv(wingetPr).join('\n'), /^\s+(?:GH_TOKEN|PUBLIC_RELEASE_TOKEN|SOURCE_RELEASE_TOKEN):/m)
})

test('publish-linux-x64 build steps receive no publishing credentials and upload stays step-scoped', () => {
  const linuxJob = job('publish-linux-x64')
  const untrustedSteps = [
    'Resolve release target',
    'Verify checked-out release tag commit',
    'Verify public publishing access',
    'Verify package version matches release tag',
    'Install Linux build and packaging dependencies',
    'Run Rust clippy and unit tests for Linux shell',
    'Build and package Linux x64 release artifacts',
    'Run Linux release smoke test',
    'Verify .deb and .rpm in clean Ubuntu 24.04 and Fedora containers',
    'Generate and verify Linux update manifest',
    'Sign Linux update manifest',
    'Trigger website rebuild after Linux publish'
  ]
  for (const name of untrustedSteps) {
    assertNoReleaseCredentials(stepEnv(step(linuxJob, name)), `publish-linux-x64.${name}`)
  }
  assertNoReleaseCredentials(stepUsing(linuxJob, 'actions/checkout'), 'publish-linux-x64 checkout')
  assertNoReleaseCredentials(stepUsing(linuxJob, 'actions/setup-node'), 'publish-linux-x64 setup-node')

  const detect = step(linuxJob, 'Detect published Linux assets')
  assert.match(stepEnv(detect).join('\n'), /^\s+GH_TOKEN: \$\{\{ secrets\.PUBLIC_RELEASE_TOKEN \}\}$/m)
  const upload = step(linuxJob, 'Upload Linux x64 assets to public GitHub Release')
  assert.match(stepEnv(upload).join('\n'), /^\s+GH_TOKEN: \$\{\{ secrets\.PUBLIC_RELEASE_TOKEN \}\}$/m)
})

test('publish-linux-arm64 build steps receive no publishing credentials and upload stays step-scoped', () => {
  const linuxArm64Job = job('publish-linux-arm64')
  const untrustedSteps = [
    'Resolve release target',
    'Verify checked-out release tag commit',
    'Verify public publishing access',
    'Verify package version matches release tag',
    'Install Linux ARM64 build and packaging dependencies',
    'Run Rust clippy and unit tests for Linux shell',
    'Build and package Linux ARM64 release artifacts',
    'Run Linux ARM64 release smoke test',
    'Verify .deb and .rpm in clean Ubuntu 24.04 and Fedora containers',
    'Generate and verify Linux ARM64 update manifest',
    'Sign Linux ARM64 update manifest',
    'Trigger website rebuild after Linux ARM64 publish'
  ]
  for (const name of untrustedSteps) {
    assertNoReleaseCredentials(stepEnv(step(linuxArm64Job, name)), `publish-linux-arm64.${name}`)
  }
  assertNoReleaseCredentials(stepUsing(linuxArm64Job, 'actions/checkout'), 'publish-linux-arm64 checkout')
  assertNoReleaseCredentials(stepUsing(linuxArm64Job, 'actions/setup-node'), 'publish-linux-arm64 setup-node')

  const detect = step(linuxArm64Job, 'Detect published Linux ARM64 assets')
  assert.match(stepEnv(detect).join('\n'), /^\s+GH_TOKEN: \$\{\{ secrets\.PUBLIC_RELEASE_TOKEN \}\}$/m)
  const upload = step(linuxArm64Job, 'Upload Linux ARM64 assets to public GitHub Release')
  assert.match(stepEnv(upload).join('\n'), /^\s+GH_TOKEN: \$\{\{ secrets\.PUBLIC_RELEASE_TOKEN \}\}$/m)
})

test('macos-direct build steps receive no publishing credentials and publish steps keep GH_TOKEN step-scoped', () => {
  const preflightJob = job('preflight', macosLines)
  for (const name of [
    'Check release target and signing credentials',
    'Verify public publishing access',
    'Decide macOS Direct build and publish state'
  ]) {
    assertNoReleaseCredentials(stepEnv(step(preflightJob, name)), `macos-direct.preflight.${name}`)
  }
  const detectPreflight = step(preflightJob, 'Detect published macOS Direct assets')
  assert.match(stepEnv(detectPreflight).join('\n'), /^\s+GH_TOKEN: \$\{\{ secrets\.PUBLIC_RELEASE_TOKEN \}\}$/m)

  const buildJob = job('build-direct', macosLines)
  for (const name of [
    'Verify checked-out release tag commit',
    'Prepare Developer ID keychain and notarization key',
    'Build Direct DMG (${{ matrix.arch }})',
    'Run macOS Direct Release Gate (${{ matrix.arch }})',
    'Clean up temporary signing credentials'
  ]) {
    assertNoReleaseCredentials(stepEnv(step(buildJob, name)), `macos-direct.build-direct.${name}`)
  }

  const publishJob = job('publish-and-update-cask', macosLines)
  for (const name of [
    'Verify public publishing access',
    'Generate and verify macOS Direct update manifests',
    'Sign macOS Direct update manifests',
    'Generate Casks/ferry.rb and SHA256SUMS-macos',
    'Open Homebrew Tap PR when HOMEBREW_TAP_TOKEN is configured',
    'Trigger website rebuild after macOS Direct publish'
  ]) {
    assertNoReleaseCredentials(stepEnv(step(publishJob, name)), `macos-direct.publish-and-update-cask.${name}`)
  }

  const upload = step(publishJob, 'Upload macOS Direct assets to public GitHub Release')
  assert.match(stepEnv(upload).join('\n'), /^\s+GH_TOKEN: \$\{\{ secrets\.PUBLIC_RELEASE_TOKEN \}\}$/m)
  const notes = step(publishJob, 'Update public release notes with macOS downloads')
  assert.match(stepEnv(notes).join('\n'), /^\s+GH_TOKEN: \$\{\{ secrets\.PUBLIC_RELEASE_TOKEN \}\}$/m)
})
