/**
 * Integration test for SessionManager's jump-host (bastion) tunneling against
 * a REAL SSH server. Uses the SAME test container as both hops: our process
 * connects to it directly as the "jump host" (port 2299, Docker-mapped), then
 * asks it to `forwardOut` to its OWN internal sshd port (2222, only reachable
 * from inside the container's network namespace) as the "target". This is a
 * legitimate way to exercise the full tunnel mechanics (connect jump -> forwardOut
 * -> second SSH handshake over the tunneled stream) without provisioning a
 * second server — see RemoteShell.integration.test.ts's file header for the
 * docker command that starts the container this test needs.
 *
 * One test below extends this to a genuine 2-hop chain (multi-hop jump-host
 * support), reusing the same one-container trick twice in a row — see that
 * test's own comment for why hop 1 and the target coincide as the same
 * physical endpoint here, and what that does and doesn't let it assert.
 */
import { Client } from 'ssh2'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

const JUMP_HOST = '127.0.0.1'
const JUMP_PORT = 2299 // Docker-mapped — reachable from this test process.
const TARGET_HOST = '127.0.0.1'
const TARGET_PORT = 2222 // The container's own internal sshd port — only reachable from inside it.
const USERNAME = 'ferrytest'
const PASSWORD = 'ferrytest123'

function probeServer(): Promise<{ available: boolean; forwardingAllowed: boolean }> {
  return new Promise((resolve) => {
    const client = new Client()
    client.on('ready', () => {
      client.forwardOut('127.0.0.1', 0, TARGET_HOST, TARGET_PORT, (err, stream) => {
        if (err) {
          client.end()
          resolve({ available: true, forwardingAllowed: false })
          return
        }
        stream.end()
        client.end()
        resolve({ available: true, forwardingAllowed: true })
      })
    })
    client.on('error', () => resolve({ available: false, forwardingAllowed: false }))
    client.on('keyboard-interactive', (_n, _i, _l, _p, finish) => finish([PASSWORD]))
    client.connect({
      host: JUMP_HOST,
      port: JUMP_PORT,
      username: USERNAME,
      password: PASSWORD,
      tryKeyboard: true,
      readyTimeout: 10_000
    })
  })
}

const { available: serverAvailable, forwardingAllowed } = await probeServer()
if (!serverAvailable) {
  // eslint-disable-next-line no-console
  console.warn(
    `[SessionManager.jumphost.integration.test] Skipping — no test SFTP server reachable at ${JUMP_HOST}:${JUMP_PORT}. See RemoteShell.integration.test.ts for the docker run command.`
  )
} else if (!forwardingAllowed) {
  // eslint-disable-next-line no-console
  console.warn(
    `[SessionManager.jumphost.integration.test] Skipping tunneling tests — ${JUMP_HOST}:${JUMP_PORT} has AllowTcpForwarding disabled.`
  )
}

describe.skipIf(!serverAvailable)('SessionManager jump-host tunneling against a real SSH server', () => {
  let SessionManager: typeof import('./SessionManager').SessionManager
  let KnownHostsStore: typeof import('./KnownHostsStore').KnownHostsStore

  beforeAll(async () => {
    ;({ SessionManager } = await import('./SessionManager'))
    SessionManager.getInstance().setHostKeyPrompter(async () => true)
    ;({ KnownHostsStore } = await import('./KnownHostsStore'))
  })

  afterEach(() => {
    KnownHostsStore.getInstance().forget(JUMP_HOST, JUMP_PORT)
    KnownHostsStore.getInstance().forget(TARGET_HOST, TARGET_PORT)
  })

  afterAll(() => {
    KnownHostsStore.getInstance().forget(JUMP_HOST, JUMP_PORT)
    KnownHostsStore.getInstance().forget(TARGET_HOST, TARGET_PORT)
  })

  it.skipIf(!forwardingAllowed)('tunnels through a jump host and completes a real SSH handshake with the target over it', async () => {
    const result = await SessionManager.getInstance().openQuickConnect({
      name: 'ferry-test-via-jump',
      host: TARGET_HOST,
      port: TARGET_PORT,
      username: USERNAME,
      authMethod: 'password',
      password: PASSWORD,
      jumpHosts: [
        {
          host: JUMP_HOST,
          port: JUMP_PORT,
          username: USERNAME,
          authMethod: 'password',
          password: PASSWORD
        }
      ]
    }, 'test-session-1')
    expect(result.status).toBe('connected')

    // Prove the resulting session is genuinely live — not just "connected"
    // status with a dead channel — by running a real command over it.
    const shell = SessionManager.getInstance().shell(result.sessionId)
    const exec = await shell.exec('echo tunneled-ok')
    expect(exec.stdout.trim()).toBe('tunneled-ok')

    // Both hops get their own KnownHostsStore entry, keyed by their own host:port.
    expect(KnownHostsStore.getInstance().get(JUMP_HOST, JUMP_PORT)).toBeDefined()
    expect(KnownHostsStore.getInstance().get(TARGET_HOST, TARGET_PORT)).toBeDefined()

    SessionManager.getInstance().close(result.sessionId)
  })

  it.skipIf(!forwardingAllowed)('tunnels through a 2-hop chain (loop mechanics for hops.length > 1)', async () => {
    // Only one test container is available here, so this reuses it as BOTH
    // hop 2 and the target: `forwardOut` is issued server-side by whichever
    // hop is asked to make it, so hop 1 forwarding to 127.0.0.1:2222 lands on
    // the container's own sshd regardless of how many tunnels deep hop 1
    // itself was reached through — a legitimate way to exercise the N-hop
    // loop (hop 0 direct, hop 1 via hop 0's tunnel, target via hop 1's
    // tunnel) without provisioning a third server. Because hop 1 and the
    // target are consequently the SAME host:port here, this test does not
    // assert on distinct KnownHostsStore entries for them (see the 1-hop
    // test above for that assertion, where the two hops are genuinely
    // distinct endpoints).
    const result = await SessionManager.getInstance().openQuickConnect({
      name: 'ferry-test-via-2-hop-chain',
      host: TARGET_HOST,
      port: TARGET_PORT,
      username: USERNAME,
      authMethod: 'password',
      password: PASSWORD,
      jumpHosts: [
        { host: JUMP_HOST, port: JUMP_PORT, username: USERNAME, authMethod: 'password', password: PASSWORD },
        { host: TARGET_HOST, port: TARGET_PORT, username: USERNAME, authMethod: 'password', password: PASSWORD }
      ]
    }, 'test-session-2')
    expect(result.status).toBe('connected')

    const shell = SessionManager.getInstance().shell(result.sessionId)
    const exec = await shell.exec('echo two-hop-tunneled-ok')
    expect(exec.stdout.trim()).toBe('two-hop-tunneled-ok')

    SessionManager.getInstance().close(result.sessionId)
  })

  it('rejects with a clear error when the jump host itself fails to authenticate', async () => {
    await expect(
      SessionManager.getInstance().openQuickConnect({
        name: 'ferry-test-bad-jump',
        host: TARGET_HOST,
        port: TARGET_PORT,
        username: USERNAME,
        authMethod: 'password',
        password: PASSWORD,
        jumpHosts: [
          {
            host: JUMP_HOST,
            port: JUMP_PORT,
            username: USERNAME,
            authMethod: 'password',
            password: 'definitely-the-wrong-password'
          }
        ]
      }, 'test-session-3')
    ).rejects.toThrow()
  })
})
