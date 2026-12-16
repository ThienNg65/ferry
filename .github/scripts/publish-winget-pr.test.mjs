import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildWingetPrBody,
  buildWingetPrTitle,
  publishWingetPr
} from './publish-winget-pr.mjs'

async function createSampleManifestDir(version, withBom = false) {
  const dir = await mkdtemp(join(tmpdir(), 'ferry-winget-test-'))
  const prefix = withBom ? '\uFEFF' : ''
  await writeFile(join(dir, 'ThienNg65.Ferry.yaml'), `${prefix}PackageVersion: ${version}\n`, 'utf8')
  await writeFile(join(dir, 'ThienNg65.Ferry.installer.yaml'), `PackageVersion: ${version}\n`, 'utf8')
  await writeFile(join(dir, 'ThienNg65.Ferry.locale.en-US.yaml'), `PackageVersion: ${version}\n`, 'utf8')
  return dir
}

test('skips cleanly when WINGET_PR_TOKEN is missing', async () => {
  const messages = []
  const result = await publishWingetPr({
    token: '',
    version: '1.14.0',
    log: (msg) => messages.push(msg),
    fetchImpl: async () => {
      throw new Error('fetch must not be called')
    }
  })
  assert.deepEqual(result, { status: 'skipped', reason: 'missing-token' })
  assert.match(messages[0], /WINGET_PR_TOKEN not configured/)
})

test('skips prerelease versions cleanly', async () => {
  const result = await publishWingetPr({
    token: 'test-token',
    version: '1.14.0-rc.1',
    log: () => {},
    fetchImpl: async () => {
      throw new Error('fetch must not be called')
    }
  })
  assert.deepEqual(result, { status: 'skipped', reason: 'non-numeric-version' })
})

test('rejects manifest files containing a UTF-8 BOM', async () => {
  const dir = await createSampleManifestDir('1.14.0', true)
  try {
    await assert.rejects(
      publishWingetPr({
        token: 'test-token',
        version: '1.14.0',
        manifestDir: dir,
        log: () => {},
        fetchImpl: async () => {
          throw new Error('fetch must not be called')
        }
      }),
      /must not contain a UTF-8 BOM/
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('skips when upstream manifest already exists', async () => {
  const dir = await createSampleManifestDir('1.14.0')
  try {
    const result = await publishWingetPr({
      token: 'test-token',
      version: '1.14.0',
      manifestDir: dir,
      log: () => {},
      fetchImpl: async (url) => {
        assert.match(url, /\/repos\/microsoft\/winget-pkgs\/contents\/manifests\/t\/ThienNg65\/Ferry\/1\.14\.0\/ThienNg65\.Ferry\.yaml$/)
        return new Response(JSON.stringify({ sha: 'abc' }), { status: 200 })
      }
    })
    assert.deepEqual(result, { status: 'already-published' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('skips when an open WinGet PR already exists', async () => {
  const dir = await createSampleManifestDir('1.14.0')
  const messages = []
  try {
    const result = await publishWingetPr({
      token: 'test-token',
      version: '1.14.0',
      manifestDir: dir,
      log: (msg) => messages.push(msg),
      fetchImpl: async (url) => {
        if (url.includes('/contents/')) {
          return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 })
        }
        if (url.includes('/search/issues')) {
          return new Response(JSON.stringify({ items: [{ html_url: 'https://github.com/microsoft/winget-pkgs/pull/487311' }] }), { status: 200 })
        }
        throw new Error(`Unexpected URL: ${url}`)
      }
    })
    assert.deepEqual(result, { status: 'existing-pr', url: 'https://github.com/microsoft/winget-pkgs/pull/487311' })
    assert.match(messages[0], /Open WinGet PR already exists/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('syncs fork, creates branch, uploads 3 manifests sequentially, and opens upstream PR', async () => {
  const dir = await createSampleManifestDir('1.14.0')
  const calls = []
  try {
    const result = await publishWingetPr({
      token: 'test-token',
      version: '1.14.0',
      manifestDir: dir,
      log: () => {},
      fetchImpl: async (url, init = {}) => {
        const method = init.method ?? 'GET'
        calls.push({ method, url, body: init.body ? JSON.parse(init.body) : null })
        if (method === 'GET' && url.includes('/repos/microsoft/winget-pkgs/contents/')) {
          return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 })
        }
        if (method === 'GET' && url.includes('/search/issues')) {
          return new Response(JSON.stringify({ items: [] }), { status: 200 })
        }
        if (method === 'POST' && url.endsWith('/repos/ThienNg65/winget-pkgs/merge-upstream')) {
          return new Response(JSON.stringify({ message: 'Merged' }), { status: 200 })
        }
        if (method === 'GET' && url.endsWith('/repos/ThienNg65/winget-pkgs/git/ref/heads/master')) {
          return new Response(JSON.stringify({ object: { sha: 'deadbeef' } }), { status: 200 })
        }
        if (method === 'POST' && url.endsWith('/repos/ThienNg65/winget-pkgs/git/refs')) {
          return new Response(JSON.stringify({ ref: 'refs/heads/ferry-1.14.0' }), { status: 201 })
        }
        if (method === 'GET' && url.includes('/repos/ThienNg65/winget-pkgs/contents/')) {
          return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 })
        }
        if (method === 'PUT' && url.includes('/repos/ThienNg65/winget-pkgs/contents/')) {
          return new Response(JSON.stringify({ commit: { sha: 'c1' } }), { status: 201 })
        }
        if (method === 'POST' && url.endsWith('/repos/microsoft/winget-pkgs/pulls')) {
          return new Response(JSON.stringify({ html_url: 'https://github.com/microsoft/winget-pkgs/pull/999999', number: 999999 }), { status: 201 })
        }
        throw new Error(`Unexpected request: ${method} ${url}`)
      }
    })
    assert.deepEqual(result, {
      status: 'created',
      url: 'https://github.com/microsoft/winget-pkgs/pull/999999',
      number: 999999
    })
    const putCalls = calls.filter((c) => c.method === 'PUT')
    assert.equal(putCalls.length, 3)
    assert.deepEqual(
      putCalls.map((c) => c.url.split('/').pop()),
      ['ThienNg65.Ferry.yaml', 'ThienNg65.Ferry.installer.yaml', 'ThienNg65.Ferry.locale.en-US.yaml']
    )
    const prCall = calls.find((c) => c.method === 'POST' && c.url.endsWith('/pulls'))
    assert.equal(prCall.body.title, buildWingetPrTitle('ThienNg65.Ferry', '1.14.0'))
    assert.equal(prCall.body.body, buildWingetPrBody('ThienNg65.Ferry', '1.14.0'))
    assert.equal(prCall.body.head, 'ThienNg65:ferry-1.14.0')
    assert.equal(prCall.body.base, 'master')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
