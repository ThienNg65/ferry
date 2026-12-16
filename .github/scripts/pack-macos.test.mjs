import test from 'node:test'
import assert from 'node:assert/strict'
import { createDmgWithRetry } from '../../scripts/pack-macos.mjs'

test('createDmgWithRetry retries transient Resource busy errors and cleans partial output', async () => {
  const removed = []
  const slept = []
  let calls = 0

  await createDmgWithRetry('/tmp/stage', '/tmp/Ferry-1.13.0-x86_64.dmg', {
    remove: (path, opts) => {
      removed.push([path, opts])
    },
    exec: (cmd, args) => {
      calls++
      assert.equal(cmd, 'hdiutil')
      assert.equal(args[0], 'create')
      if (calls < 3) {
        const err = new Error('Command failed: hdiutil create')
        err.stderr = 'hdiutil: create failed - Resource busy\n'
        throw err
      }
      return ''
    },
    sleep: async (ms) => {
      slept.push(ms)
    },
    stdout: { write: () => {} },
    stderr: { write: () => {} }
  })

  assert.equal(calls, 3)
  assert.deepEqual(removed, [
    ['/tmp/Ferry-1.13.0-x86_64.dmg', { force: true }],
    ['/tmp/Ferry-1.13.0-x86_64.dmg', { force: true }],
    ['/tmp/Ferry-1.13.0-x86_64.dmg', { force: true }]
  ])
  assert.deepEqual(slept, [3000, 6000])
})

test('createDmgWithRetry fails immediately on non-busy hdiutil errors', async () => {
  const slept = []
  let calls = 0

  await assert.rejects(
    () =>
      createDmgWithRetry('/tmp/stage', '/tmp/Ferry.dmg', {
        remove: () => {},
        exec: () => {
          calls++
          const err = new Error('Command failed: hdiutil create')
          err.stderr = 'hdiutil: create failed - No such file or directory\n'
          throw err
        },
        sleep: async (ms) => {
          slept.push(ms)
        },
        stdout: { write: () => {} },
        stderr: { write: () => {} }
      }),
    /Command failed/
  )

  assert.equal(calls, 1)
  assert.deepEqual(slept, [])
})

test('createDmgWithRetry rethrows after exhausting maxAttempts on persistent Resource busy', async () => {
  const slept = []
  let calls = 0

  await assert.rejects(
    () =>
      createDmgWithRetry('/tmp/stage', '/tmp/Ferry.dmg', {
        maxAttempts: 3,
        remove: () => {},
        exec: () => {
          calls++
          const err = new Error('Command failed: hdiutil create')
          err.stderr = 'hdiutil: create failed - Resource busy\n'
          throw err
        },
        sleep: async (ms) => {
          slept.push(ms)
        },
        stdout: { write: () => {} },
        stderr: { write: () => {} }
      }),
    /Command failed/
  )

  assert.equal(calls, 3)
  assert.deepEqual(slept, [3000, 6000])
})
