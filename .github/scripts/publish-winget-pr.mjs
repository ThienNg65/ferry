import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const API = 'https://api.github.com'
const DEFAULT_PACKAGE_ID = 'ThienNg65.Ferry'
const DEFAULT_FORK_REPO = 'ThienNg65/winget-pkgs'
const DEFAULT_UPSTREAM_REPO = 'microsoft/winget-pkgs'

export function buildWingetPrTitle(packageId, version) {
  return `New version: ${packageId} version ${version}`
}

export function buildWingetPrBody(packageId, version) {
  return [
    `Update \`${packageId}\` to version \`${version}\`.`,
    '',
    '- [x] Signed the [Contributor License Agreement](https://cla.opensource.microsoft.com)',
    '- [x] Checked for no other open PRs for this manifest',
    '- [x] Modifies only one (1) manifest',
    '- [x] Conforms to the [1.28 schema](https://github.com/microsoft/winget-pkgs/tree/master/doc/manifest/schema/1.28.0)'
  ].join('\n')
}

function manifestRepoDir(packageId, version) {
  const parts = packageId.split('.')
  return `manifests/${parts[0][0].toLowerCase()}/${parts.join('/')}/${version}`
}

async function readManifestFiles(manifestDir, packageId) {
  const filenames = [
    `${packageId}.yaml`,
    `${packageId}.installer.yaml`,
    `${packageId}.locale.en-US.yaml`
  ]
  const files = []
  for (const name of filenames) {
    const raw = await readFile(join(manifestDir, name), 'utf8')
    if (raw.includes('\uFEFF')) {
      throw new Error(`Manifest ${name} must not contain a UTF-8 BOM`)
    }
    files.push({ name, content: raw.replaceAll('\r\n', '\n') })
  }
  return files
}

async function githubRequest(fetchImpl, path, token, options = {}) {
  const response = await fetchImpl(`${API}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'ferry-winget-automation',
      ...(options.body ? { 'Content-Type': 'application/json' } : {})
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {})
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok && !(options.allowStatuses ?? []).includes(response.status)) {
    const error = new Error(`GitHub API ${response.status} for ${path}: ${data?.message ?? 'unknown error'}`)
    error.status = response.status
    throw error
  }
  return { status: response.status, data }
}

export async function publishWingetPr({
  token = process.env.WINGET_PR_TOKEN ?? '',
  version = process.env.RELEASE_VERSION ?? '',
  manifestDir = process.env.MANIFEST_DIR ?? '',
  forkRepo = process.env.WINGET_FORK_REPO || DEFAULT_FORK_REPO,
  upstreamRepo = process.env.WINGET_UPSTREAM_REPO || DEFAULT_UPSTREAM_REPO,
  packageId = process.env.WINGET_PACKAGE_ID || DEFAULT_PACKAGE_ID,
  fetchImpl = globalThis.fetch,
  log = console.log
} = {}) {
  if (!token) {
    log('::notice::WINGET_PR_TOKEN not configured; skipping automated WinGet PR.')
    return { status: 'skipped', reason: 'missing-token' }
  }
  if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(version)) {
    log(`::notice::Skipping WinGet PR for non-numeric version ${version || '(empty)'}.`)
    return { status: 'skipped', reason: 'non-numeric-version' }
  }

  const repoDir = manifestRepoDir(packageId, version)
  const resolvedDir = manifestDir || join('dist', 'winget', repoDir)
  const files = await readManifestFiles(resolvedDir, packageId)

  const publishedCheck = await githubRequest(
    fetchImpl,
    `/repos/${upstreamRepo}/contents/${repoDir}/${packageId}.yaml`,
    token,
    { allowStatuses: [404] }
  )
  if (publishedCheck.status === 200) {
    log(`WinGet manifest for ${packageId} ${version} already exists in ${upstreamRepo}; skipping.`)
    return { status: 'already-published' }
  }

  const query = encodeURIComponent(`repo:${upstreamRepo} is:pr is:open ${packageId}`)
  const openPrSearch = await githubRequest(fetchImpl, `/search/issues?q=${query}`, token)
  const existingPr = openPrSearch.data?.items?.[0]
  if (existingPr) {
    log(`::notice::Open WinGet PR already exists for ${packageId}: ${existingPr.html_url}`)
    return { status: 'existing-pr', url: existingPr.html_url }
  }

  await githubRequest(fetchImpl, `/repos/${forkRepo}/merge-upstream`, token, {
    method: 'POST',
    body: { branch: 'master' },
    allowStatuses: [409]
  })

  const masterRef = await githubRequest(fetchImpl, `/repos/${forkRepo}/git/ref/heads/master`, token)
  const masterSha = masterRef.data?.object?.sha
  if (!masterSha) {
    throw new Error(`Unable to resolve ${forkRepo} master SHA`)
  }

  const branch = `ferry-${version}`
  await githubRequest(fetchImpl, `/repos/${forkRepo}/git/refs`, token, {
    method: 'POST',
    body: { ref: `refs/heads/${branch}`, sha: masterSha },
    allowStatuses: [422]
  })

  for (const file of files) {
    const remotePath = `${repoDir}/${file.name}`
    const existing = await githubRequest(
      fetchImpl,
      `/repos/${forkRepo}/contents/${remotePath}?ref=${encodeURIComponent(branch)}`,
      token,
      { allowStatuses: [404] }
    )
    const sha = existing.status === 200 ? existing.data?.sha : undefined
    await githubRequest(fetchImpl, `/repos/${forkRepo}/contents/${remotePath}`, token, {
      method: 'PUT',
      body: {
        message: `${sha ? 'Update' : 'Add'} ${packageId} ${version} (${file.name})`,
        content: Buffer.from(file.content, 'utf8').toString('base64'),
        branch,
        ...(sha ? { sha } : {})
      }
    })
  }

  const forkOwner = forkRepo.split('/')[0]
  const pr = await githubRequest(fetchImpl, `/repos/${upstreamRepo}/pulls`, token, {
    method: 'POST',
    body: {
      title: buildWingetPrTitle(packageId, version),
      head: `${forkOwner}:${branch}`,
      base: 'master',
      body: buildWingetPrBody(packageId, version)
    }
  })
  log(`Opened WinGet PR: ${pr.data?.html_url}`)
  return { status: 'created', url: pr.data?.html_url, number: pr.data?.number }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  publishWingetPr().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
