import { TransferQueue } from '../transfer/TransferQueue'
import { LicenseService, requirePro } from '../license/LicenseService'
import { FREE_MAX_ACTIVE_TABS } from '../../shared/license'
import type { Client, ClientChannel, ConnectConfig, HostVerifier } from 'ssh2'
import type { Duplex } from 'stream'
import { randomUUID } from 'crypto'
import { readFile, stat } from 'fs/promises'
import * as net from 'net'
import { host as getHost } from '../host/host'
import { logSecurityEvent } from '../host/securityLog'
import { RemoteShell } from './RemoteShell'
import { SshError } from './errors'
import { friendlyConnectError } from './friendlyConnectError'
import { probeAgent, rewriteAgentAuthError } from './agentDiagnostics'
import { connectViaProxy } from './ProxyConnector'
import { evaluateHostKey, fingerprintHostKey, KnownHostsStore } from './KnownHostsStore'
import { mergeAnswers, partitionPrompts } from './keyboardInteractive'
import { SiteStore } from '../sites/SiteStore'
import { PortForwardingManager, type PortForwardingSshClient } from './PortForwardingManager'
import { AppSettingsStore } from '../app/AppSettingsStore'
import { parseRemoteHostInfo, REMOTE_HOST_PROBE_COMMAND } from './remoteHostProbe'
import {
  EVENT_CHANNELS,
  type AuthMethod,
  type JumpHostConfig,
  type HostKeyPromptEvent,
  type KeyboardInteractiveRequestEvent,
  type ProxyConfig,
  type QuickConnectInput,
  type SessionHostInfoEvent,
  type SessionOpenResult,
  type SessionStatus,
  type SessionStatusEvent
} from '../../shared/contract'

export type SessionClosePhase = 'pre' | 'post'
export interface SessionCloseOptions {
  skipRemoteKill?: boolean
}
const MAX_PRIVATE_KEY_BYTES = 1024 * 1024
const MAX_SITE_ID_HISTORY = 500

interface SessionEntry {
  sessionId: string
  siteId: string | null
  client: Client
  /** Bastion hop clients, in connect order (jumpClients[0] connected first) — closed in reverse order alongside `client`. */
  jumpClients: Client[]
  shell: RemoteShell
  status: SessionStatus
  cwdRemote: string
  transferIdentity?: string
  abort: () => void
}

interface ConnectInput {
  host: string
  port: number
  username: string
  authMethod: AuthMethod
  privateKeyPath?: string
  /** Overrides the platform-default ssh-agent socket/pipe path (agent auth only). */
  agentPath?: string
  forwardAgent?: boolean
  password?: string
  passphrase?: string
  /** Decrypted jump-host chain, ordered hop 0 first, if this connect tunnels through one or more bastions. */
  jumpHosts?: JumpHostConfig[]
  /** Resolved proxy (custom or app-wide default — see `resolveEffectiveProxy`), applied to hop 0's transport only. */
  proxy?: ProxyConfig
}

/**
 * Resolves a site's (or quick-connect input's) effective proxy: `'none'`
 * forces a direct connection even if an app-wide default is set; `'custom'`
 * uses the site's own proxy; `'inherit'` (or `proxyMode` absent, for sites
 * saved before this feature existed) falls back to the app-wide default.
 *
 * Exported (only) so SessionManager.proxyResolution.test.ts can exercise it
 * directly without needing a real connection.
 */
export function resolveEffectiveProxy(
  proxyMode: 'inherit' | 'none' | 'custom' | undefined,
  customProxy: ProxyConfig | undefined
): ProxyConfig | undefined {
  if (proxyMode === 'none') {
    return undefined
  }
  if (proxyMode === 'custom') {
    return customProxy
  }
  return AppSettingsStore.getInstance().getDecryptedDefaultProxy()
}

const DEFAULT_CONNECT_TIMEOUT_MS = 20_000

/** The auth-relevant subset of {@link ConnectInput}, shared by both the target host and a jump host. */
interface HopAuth {
  authMethod: AuthMethod
  privateKeyPath?: string
  agentPath?: string
  forwardAgent?: boolean
  password?: string
  passphrase?: string
}

/** Mutable holder for a hop's host-key mismatch, if its `hostVerifier` rejects — see the comment at its construction site for why this isn't a plain `let`. */
interface HostKeyMismatchHolder {
  value: { expected: string; presented: string; host: string; port: number } | null
  rejected: boolean
}

/** Identifies one specific hop or the target — the only host:port a user-confirmed retry force-trusts, so an unrelated concurrent mismatch elsewhere in the same connection still surfaces its own warning instead of being silently trusted. */
export interface TrustedHostKey {
  host: string
  port: number
}

/** Resolves the platform-default ssh-agent socket/pipe when a site doesn't override it. */
function defaultAgentPath(): string {
  if (process.platform === 'win32') {
    // The modern Windows 10+ built-in OpenSSH Agent service's named pipe.
    // Users on Pageant (PuTTY) instead should set the site's "Agent path"
    // override to the literal string `pageant`.
    return '\\\\.\\pipe\\openssh-ssh-agent'
  }
  if (!process.env.SSH_AUTH_SOCK) {
    throw new SshError('VALIDATION', 'No SSH agent detected (SSH_AUTH_SOCK is not set) — start one, or set an explicit agent path on this site')
  }
  return process.env.SSH_AUTH_SOCK
}

/**
 * SessionManager — pool of concurrent SSH/SFTP connections, keyed by a
 * renderer-issued `sessionId` (UUID) rather than a fixed saved-site id, so the
 * same site can be connected more than once (e.g. one session for browsing,
 * another for a log tail).
 *
 * Deliberately does NOT auto-reconnect a dropped browsing session — stale
 * directory listings and in-flight transfers make silent reconnect unsafe.
 * On unexpected close the session is marked `error` and the user must
 * explicitly reconnect. Auto-reconnect is reserved for the tail subsystem.
 */
export class SessionManager {
  private static instance: SessionManager | null = null
  private readonly sessions = new Map<string, SessionEntry>()
  private readonly lastSiteIdBySession = new Map<string, string | null>()
  /** Resolvers for keyboard-interactive prompts currently awaiting a renderer response, keyed by requestId. */
  private readonly pendingConnects = new Map<string, () => void>()
  private readonly pendingClosePromises = new Set<Promise<void>>()
  private readonly closeHooks: Record<SessionClosePhase, Array<(sessionId: string, opts?: SessionCloseOptions) => unknown>> = {
    pre: [],
    post: []
  }
  private readonly connectTimers = new Map<string, { pause: () => void; resume: () => void }>()
  private readonly pendingHostKeys = new Map<string, { sessionId: string; resolve: (accept: boolean) => void }>()
  private readonly pendingKeyboardInteractive = new Map<string, { sessionId: string; resolve: (responses: string[]) => void }>()
  private readonly tofuLocks = new Map<string, Promise<void>>()

  static getInstance(): SessionManager {
    if (SessionManager.instance === null) {
      SessionManager.instance = new SessionManager()
    }
    return SessionManager.instance
  }

  client(sessionId: string): Client | null {
    const entry = this.sessions.get(sessionId)
    if (!entry || entry.status !== 'connected') {
      return null
    }
    return entry.client
  }

  /** Returns the RemoteShell for a connected session, or throws NOT_FOUND. */
  shell(sessionId: string): RemoteShell {
    const entry = this.get(sessionId)
    if (entry.status !== 'connected') {
      throw new SshError('NOT_FOUND', `Session ${sessionId} is not connected`)
    }
    return entry.shell
  }

  cwd(sessionId: string): string {
    return this.get(sessionId).cwdRemote
  }

  setCwd(sessionId: string, path: string): void {
    this.get(sessionId).cwdRemote = path
  }

  /** Best-effort saved-site id for a session (null for quick-connect, or an already-closed/unknown session) — for denormalizing history entries, not a connect-time API, so it never throws. */
  siteIdForSession(sessionId: string): string | null {
    return this.sessions.get(sessionId)?.siteId ?? this.lastSiteIdBySession.get(sessionId) ?? null
  }

  private rememberSiteId(sessionId: string, siteId: string | null): void {
    this.lastSiteIdBySession.set(sessionId, siteId)
    if (this.lastSiteIdBySession.size > MAX_SITE_ID_HISTORY) {
      const oldest = this.lastSiteIdBySession.keys().next().value
      if (oldest !== undefined) {
        this.lastSiteIdBySession.delete(oldest)
      }
    }
  }

  /** The connection identity includes the verified target and each bastion. */
  transferIdentity(sessionId: string): string | undefined {
    return this.sessions.get(sessionId)?.transferIdentity
  }

  connectedTransferSession(sessionId: string, identity?: string): string | null {
    const original = this.sessions.get(sessionId)
    if (original?.status === 'connected' && original.transferIdentity === identity) return sessionId
    if (identity === undefined) return null
    for (const entry of this.sessions.values()) {
      if (entry.status === 'connected' && entry.transferIdentity === identity) return entry.sessionId
    }
    return null
  }

  private get(sessionId: string): SessionEntry {
    const entry = this.sessions.get(sessionId)
    if (!entry) {
      throw new SshError('NOT_FOUND', `Session ${sessionId} not found`)
    }
    return entry
  }

  /** Delivers the renderer's answers for a pending keyboard-interactive prompt. Safe to call with a stale/unknown requestId (e.g. a duplicate submit) — it's just ignored. */
  respondKeyboardInteractive(requestId: string, responses: string[]): void {
    const pending = this.pendingKeyboardInteractive.get(requestId)
    if (!pending) {
      return
    }
    this.pendingKeyboardInteractive.delete(requestId)
    pending.resolve(responses)
  }

  respondHostKey(requestId: string, accept: boolean): void {
    const pending = this.pendingHostKeys.get(requestId)
    if (!pending) {
      return
    }
    this.pendingHostKeys.delete(requestId)
    pending.resolve(accept)
  }

  setHostKeyPrompter(
    prompter: (
      sessionId: string,
      host: string,
      port: number,
      fingerprint: string,
      meta?: { algorithm?: string; role?: 'jump' | 'target'; hopIndex?: number }
    ) => Promise<boolean>
  ): void {
    this.hostKeyPrompter = prompter
  }

  private hostKeyPrompter = (
    sessionId: string,
    host: string,
    port: number,
    fingerprint: string,
    meta?: { algorithm?: string; role?: 'jump' | 'target'; hopIndex?: number }
  ): Promise<boolean> => this.askRendererHostKey(sessionId, host, port, fingerprint, meta)

  private pauseConnectTimer(sessionId: string): void {
    this.connectTimers.get(sessionId)?.pause()
  }

  private resumeConnectTimer(sessionId: string): void {
    this.connectTimers.get(sessionId)?.resume()
  }

  private promptHostKey(
    sessionId: string,
    host: string,
    port: number,
    fingerprint: string,
    meta?: { algorithm?: string; role?: 'jump' | 'target'; hopIndex?: number }
  ): Promise<boolean> {
    this.pauseConnectTimer(sessionId)
    return this.hostKeyPrompter(sessionId, host, port, fingerprint, meta).finally(() => this.resumeConnectTimer(sessionId))
  }

  private askRendererHostKey(
    sessionId: string,
    host: string,
    port: number,
    fingerprint: string,
    meta?: { algorithm?: string; role?: 'jump' | 'target'; hopIndex?: number }
  ): Promise<boolean> {
    return new Promise((resolve) => {
      const requestId = randomUUID()
      const timer = setTimeout(() => {
        if (this.pendingHostKeys.delete(requestId)) {
          logSecurityEvent('ssh.host_key_prompt_timeout', { sessionId, host, port })
          resolve(false)
        }
      }, 5 * 60_000)
      timer.unref?.()
      this.pendingHostKeys.set(requestId, {
        sessionId,
        resolve: (accept) => {
          clearTimeout(timer)
          resolve(accept)
        }
      })
      const payload: HostKeyPromptEvent = {
        requestId,
        sessionId,
        host,
        port,
        fingerprint,
        algorithm: meta?.algorithm,
        role: meta?.role,
        hopIndex: meta?.hopIndex
      }
      getHost().broadcast(EVENT_CHANNELS.hostKeyPrompt, payload)
    })
  }

  /** Broadcasts a keyboard-interactive challenge to the renderer and waits for its answer. */
  private promptKeyboardInteractive(
    sessionId: string,
    name: string,
    instructions: string,
    prompts: { prompt: string; echo: boolean }[]
  ): Promise<string[]> {
    this.pauseConnectTimer(sessionId)
    return new Promise<string[]>((resolve) => {
      const requestId = randomUUID()
      const timer = setTimeout(() => {
        if (this.pendingKeyboardInteractive.delete(requestId)) {
          logSecurityEvent('ssh.kbi_prompt_timeout', { sessionId, name })
          resolve([])
        }
      }, 5 * 60_000)
      timer.unref?.()
      this.pendingKeyboardInteractive.set(requestId, {
        sessionId,
        resolve: (responses) => {
          clearTimeout(timer)
          resolve(responses)
        }
      })
      const payload: KeyboardInteractiveRequestEvent = { requestId, sessionId, name, instructions, prompts }
      getHost().broadcast(EVENT_CHANNELS.keyboardInteractivePrompt, payload)
    }).finally(() => this.resumeConnectTimer(sessionId))
  }

  /**
   * Opens a session from a saved site, decrypting its secrets for this connect only.
   *
   * @param trustedHostKey - set only on a user-confirmed retry after they've seen a mismatch
   *   warning for this exact host:port — silently overwrites that hop/target's previously-trusted
   *   key instead of rejecting with `HOST_KEY_MISMATCH`. Every other hop/target in the same
   *   connect attempt still verifies normally, even on retry.
   */
  async openFromSite(
    siteId: string,
    sessionId: string,
    trustedHostKey?: TrustedHostKey
  ): Promise<SessionOpenResult> {
    this.enforceTabLimit(sessionId)
    const site = SiteStore.getInstance().getRaw(siteId)
    if (!site) {
      throw new SshError('NOT_FOUND', `Site ${siteId} not found`)
    }
    const secrets = SiteStore.getInstance().getDecryptedSecrets(siteId)
    const jumpHosts = SiteStore.getInstance().getDecryptedJumpHosts(siteId)
    const result = await this.connect(
      sessionId,
      siteId,
      {
        host: site.host,
        port: site.port,
        username: site.username,
        authMethod: site.authMethod,
        privateKeyPath: site.privateKeyPath,
        agentPath: site.agentPath,
        forwardAgent: site.forwardAgent,
        // Gated on the site's own authMethod, not just "is a password stored" —
        // otherwise a site switched to privateKey/agent auth would still hand a
        // leftover stored password to any keyboard-interactive prompt matching
        // /password/i (see keyboardInteractive.ts's partitionPrompts).
        password: site.authMethod === 'password' ? secrets.password : undefined,
        passphrase: site.authMethod === 'privateKey' ? secrets.passphrase : undefined,
        jumpHosts: jumpHosts.length > 0 ? jumpHosts : undefined,
        proxy: resolveEffectiveProxy(site.proxyMode, SiteStore.getInstance().getDecryptedProxy(siteId))
      },
      site.remoteInitialPath ?? '.',
      trustedHostKey
    )
    if (site.tunnels && site.tunnels.some((rule) => rule.autoStart)) {
      if (LicenseService.getInstance().isPro()) {
        const activeClient = this.client(sessionId) as unknown as PortForwardingSshClient | null
        void PortForwardingManager.getInstance().startAutoTunnels(sessionId, activeClient, site.tunnels)
      } else {
        const pfm = PortForwardingManager.getInstance()
        for (const rule of site.tunnels) {
          if (rule.autoStart) {
            pfm.emitSkipped(sessionId, rule)
          }
        }
      }
    }
    return site.localInitialPath ? { ...result, localInitialPath: site.localInitialPath } : result
  }

  private activeSessionCount(exceptSessionId: string): number {
    const ids = new Set<string>(this.pendingConnects.keys())
    for (const [id, entry] of this.sessions) {
      if (entry.status === 'connecting' || entry.status === 'connected') ids.add(id)
    }
    ids.delete(exceptSessionId)
    return ids.size
  }

  private enforceTabLimit(sessionId: string): void {
    if (this.activeSessionCount(sessionId) >= FREE_MAX_ACTIVE_TABS) {
      requirePro('tabs_limit')
    }
  }

  /** Opens an ad-hoc session that isn't saved as a site. See {@link openFromSite} for `trustedHostKey`. */
  async openQuickConnect(
    input: QuickConnectInput,
    sessionId: string,
    trustedHostKey?: TrustedHostKey
  ): Promise<SessionOpenResult> {
    this.enforceTabLimit(sessionId)
    const result = await this.connect(
      sessionId,
      null,
      { ...input, proxy: resolveEffectiveProxy(input.proxyMode, input.proxy) },
      input.remoteInitialPath ?? '.',
      trustedHostKey
    )
    return input.localInitialPath ? { ...result, localInitialPath: input.localInitialPath } : result
  }

  private clearPendingPrompts(sessionId: string): void {
    for (const [requestId, pending] of this.pendingHostKeys) {
      if (pending.sessionId === sessionId) {
        this.pendingHostKeys.delete(requestId)
        pending.resolve(false)
      }
    }
    for (const [requestId, pending] of this.pendingKeyboardInteractive) {
      if (pending.sessionId === sessionId) {
        this.pendingKeyboardInteractive.delete(requestId)
        pending.resolve([])
      }
    }
  }

  /** Builds a `hostVerifier`-equipped `ConnectConfig` for one hop (the target host, or a jump host), keyed by its own host:port in `KnownHostsStore`. */
  private async buildConnectConfig(
    sessionId: string,
    host: string,
    port: number,
    username: string,
    auth: HopAuth,
    trustedHostKey: TrustedHostKey | undefined,
    isActive: () => boolean,
    onVerified: (fingerprint: string) => void,
    hostMeta?: { role: 'jump' | 'target'; hopIndex?: number },
    signal?: AbortSignal
  ): Promise<{ config: ConnectConfig; hostKeyMismatch: HostKeyMismatchHolder; agentIdentityCount?: number }> {
    // A plain `let` reassigned only inside the hostVerifier closure below would
    // get incorrectly narrowed to `null` at the read site in the catch block
    // (TypeScript's control-flow analysis doesn't track closure reassignments) —
    // a mutable holder object sidesteps that.
    const hostKeyMismatch: HostKeyMismatchHolder = { value: null, rejected: false }
    // Only force-trust a mismatch for the exact host:port the user was warned about and
    // confirmed — every other hop/target in this same connect attempt still verifies normally.
    const forceTrustThisHop =
      trustedHostKey?.host.trim().toLowerCase() === host.trim().toLowerCase() && trustedHostKey?.port === port
    const hostVerifier: HostVerifier = (key, verify) => {
      const lockKey = `${host.trim().toLowerCase()}:${port}`
      const prevLock = this.tofuLocks.get(lockKey) ?? Promise.resolve()
      let releaseLock!: () => void
      const nextLock = new Promise<void>((resolve) => {
        releaseLock = resolve
      })
      this.tofuLocks.set(lockKey, nextLock)
      void prevLock
        .then(async () => {
          if (!isActive()) {
            verify(false)
            return
          }
          const presented = fingerprintHostKey(key)
          const algorithm = extractHostKeyAlgorithm(key)
          const known = KnownHostsStore.getInstance().get(host, port)
          const decision = evaluateHostKey(known, presented, forceTrustThisHop)
          if (decision === 'trust-new') {
            if (known && forceTrustThisHop) {
              logSecurityEvent('ssh.host_key_force_trusted', { host, port, expected: known, presented })
            }
            const accept = await this.promptHostKey(sessionId, host, port, presented, {
              algorithm,
              role: hostMeta?.role,
              hopIndex: hostMeta?.hopIndex
            })
            if (accept && isActive()) {
              KnownHostsStore.getInstance().trust(host, port, presented)
              onVerified(presented)
            } else if (!accept) {
              hostKeyMismatch.rejected = true
            }
            verify(accept && isActive())
            return
          }
          if (decision === 'match') {
            onVerified(presented)
            verify(true)
            return
          }
          hostKeyMismatch.value = { expected: known as string, presented, host, port }
          verify(false)
        })
        .catch(() => {
          verify(false)
        })
        .finally(() => {
          if (this.tofuLocks.get(lockKey) === nextLock) {
            this.tofuLocks.delete(lockKey)
          }
          releaseLock()
        })
    }
    const config: ConnectConfig = {
      host,
      port,
      username,
      readyTimeout: 0,
      keepaliveInterval: 10_000,
      keepaliveCountMax: 3,
      tryKeyboard: true,
      hostVerifier
    }
    let agentIdentityCount: number | undefined
    if (auth.authMethod === 'password') {
      if (!auth.password) {
        throw new SshError('VALIDATION', 'Password is required for password authentication')
      }
      config.password = auth.password
    } else if (auth.authMethod === 'agent') {
      const agentPath = auth.agentPath || defaultAgentPath()
      // Pre-flight: ssh2 delegates all agent-protocol failures to its own opaque
      // internal agent classes, so without this check "agent not running" and
      // "wrong key" both surface as the same generic handshake failure below.
      try {
        agentIdentityCount = (await probeAgent(agentPath, { timeoutMs: 5_000, signal })).identityCount
      } catch (e) {
        if (signal?.aborted) {
          throw new SshError('CANCELLED', 'Connection cancelled')
        }
        throw new SshError(
          'VALIDATION',
          `SSH agent not reachable at "${agentPath}" — is it running? (${e instanceof Error ? e.message : String(e)})`
        )
      }
      if (agentIdentityCount === 0) {
        throw new SshError(
          'VALIDATION',
          'SSH agent has no keys loaded — run `ssh-add`, or load a key into Pageant, then retry.'
        )
      }
      config.agent = agentPath
    } else {
      if (!auth.privateKeyPath) {
        throw new SshError('VALIDATION', 'Private key path is required for private-key auth')
      }
      const keyStats = await stat(auth.privateKeyPath)
      if (!keyStats.isFile()) {
        throw new SshError('VALIDATION', `Private key path "${auth.privateKeyPath}" is not a regular file`)
      }
      if (keyStats.size > MAX_PRIVATE_KEY_BYTES) {
        throw new SshError('VALIDATION', `Private key "${auth.privateKeyPath}" exceeds maximum size (${MAX_PRIVATE_KEY_BYTES} bytes)`)
      }
      config.privateKey = await readFile(auth.privateKeyPath, { signal })
      if (auth.passphrase) {
        config.passphrase = auth.passphrase
      }
    }
    applyAgentForwarding(config, auth)
    return { config, hostKeyMismatch, agentIdentityCount }
  }

  /** Connects one `ssh2.Client` (either the target host or a jump host), resolving on `ready`. Real keyboard-interactive prompts route through {@link promptKeyboardInteractive} under the given `sessionId`. */
  private connectClient(sessionId: string, client: Client, config: ConnectConfig, password: string | undefined, authMethod?: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let disposed = false
      let timer: ReturnType<typeof setTimeout> | null = null
      const disarm = (): void => {
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
      }
      const arm = (): void => {
        if (disposed) return
        disarm()
        timer = setTimeout(onTimeout, DEFAULT_CONNECT_TIMEOUT_MS)
      }
      const cleanup = (): void => {
        disposed = true
        disarm()
        this.connectTimers.delete(sessionId)
        client.removeListener('ready', onReady)
        client.removeListener('error', onError)
        client.removeListener('timeout', onTimeout)
        client.removeListener('close', onClose)
        ;(client as unknown as NodeJS.EventEmitter).removeListener('keyboard-interactive', onKeyboardInteractive)
      }
      const onReady = (): void => {
        cleanup()
        this.broadcastProgress(sessionId, 'Authenticated.')
        this.broadcastProgress(sessionId, 'Starting the session...')
        this.broadcastProgress(sessionId, 'Reading remote directory...')
        resolve()
      }
      const onError = (e: Error): void => {
        cleanup()
        reject(new SshError('SSH_CONNECT', friendlyConnectError(e.message, config.host ?? '', config.port ?? 22)))
      }
      const onClose = (): void => {
        cleanup()
        reject(new SshError('SSH_CONNECT', friendlyConnectError('Connection closed', config.host ?? '', config.port ?? 22)))
      }
      const onTimeout = (): void => {
        cleanup()
        client.destroy()
        reject(new SshError('SSH_TIMEOUT', `Connection to ${config.host} timed out`))
      }
      const onKeyboardInteractive = (
        name: string,
        instructions: string,
        _lang: string,
        prompts: { prompt: string; echo: boolean }[],
        finish: (responses: string[]) => void
      ): void => {
        const { autoAnswered, needsUser } = partitionPrompts(prompts, password)
        if (needsUser.length === 0) {
          finish(mergeAnswers(prompts.length, autoAnswered, needsUser, []))
          return
        }
        // Forward only the prompts we couldn't answer ourselves (a real
        // 2FA/OTP challenge) to the renderer instead of silently replaying
        // the password into it, which would just fail.
        void this.promptKeyboardInteractive(
          sessionId,
          name,
          instructions,
          needsUser.map((p) => ({ prompt: p.prompt, echo: p.echo }))
        ).then((answers) => {
          finish(mergeAnswers(prompts.length, autoAnswered, needsUser, answers))
        })
      }
      this.connectTimers.set(sessionId, { pause: disarm, resume: arm })
      arm()
      client.on('ready', onReady)
      client.on('error', onError)
      client.on('timeout', onTimeout)
      client.on('close', onClose)
      ;(client as unknown as NodeJS.EventEmitter).on('keyboard-interactive', onKeyboardInteractive)
      
      let authMsg = 'Authenticating...'
      if (authMethod === 'password') authMsg = 'Authenticating with pre-entered password.'
      else if (authMethod === 'privateKey') authMsg = 'Authenticating with private key.'
      else if (authMethod === 'agent') authMsg = 'Authenticating with SSH agent.'
      this.broadcastProgress(sessionId, authMsg)
      
      client.connect(config)
    })
  }

  /** Opens a tunnel through an already-connected jump client to the next hop's (or the final target's) host:port, for use as that connection's `sock`. */
  private forwardThroughJump(
    jumpClient: Client,
    targetHost: string,
    targetPort: number,
    signal?: AbortSignal
  ): Promise<ClientChannel> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new SshError('CANCELLED', 'Connection cancelled'))
        return
      }
      let settled = false
      const cleanup = (): void => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
      }
      const onAbort = (): void => {
        if (settled) return
        settled = true
        cleanup()
        reject(new SshError('CANCELLED', 'Connection cancelled'))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        cleanup()
        reject(new SshError('SSH_TIMEOUT', `Jump host tunnel to ${targetHost}:${targetPort} timed out`))
      }, DEFAULT_CONNECT_TIMEOUT_MS)
      jumpClient.forwardOut('127.0.0.1', 0, targetHost, targetPort, (err, stream) => {
        cleanup()
        if (settled) {
          stream?.destroy()
          return
        }
        settled = true
        if (err) {
          reject(new SshError('SSH_CONNECT', `Jump host tunnel to ${targetHost}:${targetPort} failed: ${err.message}`))
          return
        }
        resolve(stream)
      })
    })
  }

  private async connect(
    sessionId: string,
    siteId: string | null,
    input: ConnectInput,
    initialCwd: string,
    trustedHostKey?: TrustedHostKey
  ): Promise<{ sessionId: string; status: SessionStatus }> {
    if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) {
      throw new SshError(
        'INVALID_PORT',
        'Port must be an integer between 1 and 65535'
      )
    }
    if (this.sessions.has(sessionId) || this.pendingConnects.has(sessionId)) {
      this.close(sessionId)
    }
    // Lazy-load ssh2 (a heavy module with a native optional dep) only when the
    // user actually connects, keeping it off the app-startup critical path.
    // Aliased so the runtime binding doesn't collide with the file-wide `Client`
    // type-only import.
    let cancelledEarly = false
    const cancelPending = (): void => {
      cancelledEarly = true
    }
    this.pendingConnects.set(sessionId, cancelPending)
    let SshClient: typeof import('ssh2').Client
    try {
      ;({ Client: SshClient } = await import('ssh2'))
    } finally {
      if (this.pendingConnects.get(sessionId) === cancelPending) {
        this.pendingConnects.delete(sessionId)
      }
    }
    if (cancelledEarly) {
      throw new SshError('CANCELLED', 'Connection cancelled')
    }
    const client = new SshClient()
    const hops = input.jumpHosts ?? []
    const jumpClients: Client[] = hops.map(() => new SshClient())
    
    // Prevent unhandled exception crashes if a socket drops unexpectedly
    // and emits an 'error' event after the connection-time listeners are removed.
    // The subsequent 'close' event handles the actual cleanup/status broadcast.
    client.on('error', () => {})
    for (const jc of jumpClients) {
      jc.on('error', () => {})
    }

    let sock: ClientChannel | Duplex | undefined
    let aborted = false
    const connectAbortController = new AbortController()
    let rejectCancelled: (e: Error) => void = () => {}
    const cancelled = new Promise<never>((_, reject) => {
      rejectCancelled = reject
    })
    cancelled.catch(() => {})
    const guard = <T>(p: Promise<T>): Promise<T> => Promise.race([p, cancelled])
    const verifiedFingerprints = new Map<number, string>()
    const entry: SessionEntry = {
      sessionId,
      siteId,
      client,
      jumpClients,
      shell: new RemoteShell(client),
      status: 'connecting',
      cwdRemote: initialCwd,
      abort: () => {
        aborted = true
        connectAbortController.abort()
        client.destroy()
        for (const jc of jumpClients) {
          jc.destroy()
        }
        sock?.destroy()
        rejectCancelled(new SshError('CANCELLED', 'Connection cancelled'))
      }
    }
    this.sessions.set(sessionId, entry)
    this.rememberSiteId(sessionId, siteId)

    // `sock` carries the transport for the NEXT connection attempt — undefined for hop 0 (a
    // plain direct TCP connect), then re-set after each hop to a fresh tunnel opened through
    // that hop, so it's ready for hop i+1 (or, once the loop ends, for the final target connect
    // below). Hoisted above the try so the catch block can destroy whatever transport was last
    // established if a later step throws — otherwise a proxy socket (or an intermediate jump
    // tunnel) that connected successfully just before a subsequent auth/host-key failure would
    // never be closed.
    try {
      if (input.proxy) {
        // Only ever supplies hop 0's transport — reaching hop 1+ (or the
        // target, once the loop below ends) still goes through the SSH-level
        // forwardOut tunnel exactly as without a proxy. This is the
        // minimal-blast-radius integration point: the proxy only solves "how
        // do I reach the first machine."
        const first = hops.length > 0 ? hops[0] : input
        this.broadcastProgress(sessionId, 'Searching for proxy...')
        const proxied = connectViaProxy(input.proxy, first.host, first.port)
        proxied.then(
          (s) => {
            if (aborted) {
              s.destroy()
            }
          },
          () => undefined
        )
        sock = await guard(proxied)
        this.broadcastProgress(sessionId, 'Connecting to proxy...')
        this.broadcastProgress(sessionId, 'Authenticating...')
        this.broadcastProgress(sessionId, `Using username "${first.username}".`)
      } else {
        const first = hops.length > 0 ? hops[0] : input
        this.broadcastProgress(sessionId, 'Searching for host...')
        sock = await guard(new Promise<net.Socket>((resolve, reject) => {
          const s = net.createConnection({
            host: first.host,
            port: first.port,
            autoSelectFamily: true,
            autoSelectFamilyAttemptTimeout: 250
          })
          // Disable Nagle's algorithm so interactive terminal keystrokes are sent immediately.
          s.setNoDelay(true)
          sock = s
          const timeoutId = setTimeout(() => {
            s.destroy()
            reject(new SshError('SSH_TIMEOUT', `Connection to ${first.host} timed out`))
          }, DEFAULT_CONNECT_TIMEOUT_MS)
          s.once('close', () => clearTimeout(timeoutId))
          s.once('lookup', () => {
            this.broadcastProgress(sessionId, 'Connecting to host...')
          })
          s.once('connect', () => {
            clearTimeout(timeoutId)
            this.broadcastProgress(sessionId, 'Authenticating...')
            this.broadcastProgress(sessionId, `Using username "${first.username}".`)
            resolve(s)
          })
          s.once('error', (err) => {
            clearTimeout(timeoutId)
            reject(new SshError('SSH_CONNECT', friendlyConnectError(err.message, first.host, first.port)))
          })
        }))
      }
      for (let i = 0; i < hops.length; i++) {
        const hop = hops[i]
        const hopClient = jumpClients[i]
        const { config: hopConfig, hostKeyMismatch: hopMismatch } = await guard(
          this.buildConnectConfig(
            sessionId,
            hop.host,
            hop.port,
            hop.username,
            { authMethod: hop.authMethod, privateKeyPath: hop.privateKeyPath, password: hop.password, passphrase: hop.passphrase },
            trustedHostKey,
            () => !aborted && this.sessions.get(sessionId) === entry,
            (fingerprint) => verifiedFingerprints.set(i, fingerprint),
            { role: 'jump', hopIndex: i },
            connectAbortController.signal
          )
        )
        if (sock) {
          if (sock.destroyed) {
            throw new SshError('SSH_CONNECT', `Connection to ${hop.host}:${hop.port} closed before SSH handshake`, true)
          }
          hopConfig.sock = sock
        }
        try {
          await guard(this.connectClient(sessionId, hopClient, hopConfig, hop.password, hop.authMethod))
        } catch (e) {
          if (hopMismatch.rejected) {
            throw new SshError('CANCELLED', 'Connection cancelled — host key not trusted')
          }
          if (hopMismatch.value) {
            logSecurityEvent('ssh.host_key_mismatch', {
              host: hopMismatch.value.host,
              port: hopMismatch.value.port,
              hopIndex: i,
              expected: hopMismatch.value.expected,
              presented: hopMismatch.value.presented
            })
          }
          throw hopMismatch.value
            ? new SshError(
                'HOST_KEY_MISMATCH',
                `Jump host key for ${hop.host}:${hop.port} (hop ${i + 1} of ${hops.length}) has changed! Expected ${hopMismatch.value.expected} but the server presented ${hopMismatch.value.presented}. This could mean a man-in-the-middle attack, or that the server was legitimately reinstalled/rekeyed — only continue if you're certain.`,
                false,
                { host: hopMismatch.value.host, port: hopMismatch.value.port }
              )
            : e
        }
        const next = i + 1 < hops.length ? hops[i + 1] : input
        sock = await guard(this.forwardThroughJump(hopClient, next.host, next.port, connectAbortController.signal))
      }

      const { config: targetConfig, hostKeyMismatch, agentIdentityCount } = await guard(
        this.buildConnectConfig(
          sessionId,
          input.host,
          input.port,
          input.username,
          { authMethod: input.authMethod, privateKeyPath: input.privateKeyPath, agentPath: input.agentPath, forwardAgent: input.forwardAgent, password: input.password, passphrase: input.passphrase },
          trustedHostKey,
          () => !aborted && this.sessions.get(sessionId) === entry,
          (fingerprint) => verifiedFingerprints.set(hops.length, fingerprint),
          { role: 'target' },
          connectAbortController.signal
        )
      )
      if (sock) {
        if (sock.destroyed) {
          throw new SshError('SSH_CONNECT', `Connection to ${input.host}:${input.port} closed before SSH handshake`, true)
        }
        targetConfig.sock = sock
      }

      try {
        await guard(this.connectClient(sessionId, client, targetConfig, input.password, input.authMethod))
      } catch (e) {
        if (hostKeyMismatch.rejected) {
          throw new SshError('CANCELLED', 'Connection cancelled — host key not trusted')
        }
        if (hostKeyMismatch.value) {
          logSecurityEvent('ssh.host_key_mismatch', {
            host: hostKeyMismatch.value.host,
            port: hostKeyMismatch.value.port,
            expected: hostKeyMismatch.value.expected,
            presented: hostKeyMismatch.value.presented
          })
          throw new SshError(
            'HOST_KEY_MISMATCH',
            `Host key for ${input.host}:${input.port} has changed! Expected ${hostKeyMismatch.value.expected} but the server presented ${hostKeyMismatch.value.presented}. This could mean a man-in-the-middle attack, or that the server was legitimately reinstalled/rekeyed — only continue if you're certain.`,
            false,
            { host: hostKeyMismatch.value.host, port: hostKeyMismatch.value.port }
          )
        }
        if (agentIdentityCount !== undefined && e instanceof SshError) {
          throw new SshError(e.code, rewriteAgentAuthError(e.message, agentIdentityCount))
        }
        logSecurityEvent('ssh.connect_failed', {
          host: input.host,
          port: input.port,
          username: input.username,
          authMethod: input.authMethod,
          reason: e instanceof Error ? e.message : String(e)
        })
        throw e
      }
    } catch (e) {
      // If this session was superseded/closed while the connect was in flight, `close()`
      // already removed the entry from the map and ended the client — do not touch
      // `this.sessions` or broadcast anything for a session the renderer no longer knows about.
      if (this.sessions.get(sessionId) !== entry) {
        client.end()
        client.destroy()
        for (let i = jumpClients.length - 1; i >= 0; i--) {
          jumpClients[i].end()
          jumpClients[i].destroy()
        }
        sock?.destroy()
        throw e
      }
      this.clearPendingPrompts(sessionId)
      entry.status = 'error'
      const message = e instanceof Error ? e.message : String(e)
      this.broadcastStatus(sessionId, 'error', message)
      this.sessions.delete(sessionId)
      client.end()
      client.destroy()
      for (let i = jumpClients.length - 1; i >= 0; i--) {
        jumpClients[i].end()
        jumpClients[i].destroy()
      }
      sock?.destroy()
      throw e
    }

    // Same supersession check on the success path: `close()` may have run and torn down
    // the client while the handshake above was still completing.
    if (this.sessions.get(sessionId) !== entry) {
      client.end()
      client.destroy()
      for (let i = jumpClients.length - 1; i >= 0; i--) {
        jumpClients[i].end()
        jumpClients[i].destroy()
      }
      throw new SshError('SSH_CONNECT', 'Session was closed before the connection completed')
    }

    if (verifiedFingerprints.size === hops.length + 1) {
      entry.transferIdentity = JSON.stringify([...hops, input].map((endpoint, index) => [
        endpoint.host.trim().toLowerCase(), endpoint.port, endpoint.username, verifiedFingerprints.get(index)
      ]))
    }
    entry.status = 'connected'
    client.on('close', () => this.handleUnexpectedClose(sessionId, entry))
    this.broadcastStatus(sessionId, 'connected')
    void this.probeHostInfo(sessionId, entry)
    return { sessionId, status: 'connected' }
  }

  /** Non-blocking post-connect probe for remote OS/distro/shell/init metadata. */
  private async probeHostInfo(sessionId: string, entry: SessionEntry): Promise<void> {
    try {
      const res = await entry.shell.exec(REMOTE_HOST_PROBE_COMMAND, { timeoutMs: 4_000 })
      if (this.sessions.get(sessionId) !== entry || entry.status !== 'connected') {
        return
      }
      const info = parseRemoteHostInfo(res.stdout)
      if (!info) return
      const payload: SessionHostInfoEvent = { sessionId, info }
      getHost().broadcast(EVENT_CHANNELS.sessionHostInfo, payload)
    } catch {
      // Non-fatal on restricted SFTP-only accounts or hosts without shell exec.
    }
  }

  private handleUnexpectedClose(sessionId: string, entry: SessionEntry): void {
    if (this.sessions.get(sessionId) !== entry || entry.status !== 'connected') return
    this.rememberSiteId(sessionId, entry.siteId)
    const attempt = (step: () => void): void => {
      try {
        step()
      } catch {
        return
      }
    }
    attempt(() => this.clearPendingPrompts(sessionId))
    this.runCloseHooks('pre', sessionId, attempt, { skipRemoteKill: true })
    entry.status = 'error'
    this.runCloseHooks('post', sessionId, attempt)
    for (let i = entry.jumpClients.length - 1; i >= 0; i--) {
      attempt(() => entry.jumpClients[i].end())
      attempt(() => entry.jumpClients[i].destroy())
    }
    if (this.sessions.get(sessionId) === entry) {
      this.sessions.delete(sessionId)
    }
    attempt(() => this.broadcastStatus(sessionId, 'error', 'Connection closed unexpectedly'))
  }

  onSessionClosed(phase: SessionClosePhase, hook: (sessionId: string, opts?: SessionCloseOptions) => unknown): void {
    this.closeHooks[phase].push(hook)
  }

  private runCloseHooks(
    phase: SessionClosePhase,
    sessionId: string,
    attempt: (step: () => void) => void,
    opts?: SessionCloseOptions
  ): Promise<unknown>[] {
    const pending: Promise<unknown>[] = []
    for (const hook of this.closeHooks[phase]) {
      attempt(() => {
        const res = hook(sessionId, opts)
        if (res && typeof (res as Promise<unknown>).then === 'function') {
          pending.push((res as Promise<unknown>).catch(() => undefined))
        }
      })
    }
    return pending
  }

  /** Releases all resources even if one shutdown step fails; safe on repeated close. */
  close(sessionId: string): void {
    const entry = this.sessions.get(sessionId)
    if (!entry) {
      this.pendingConnects.get(sessionId)?.()
      this.clearPendingPrompts(sessionId)
      return
    }
    this.rememberSiteId(sessionId, entry.siteId)

    const errors: unknown[] = []
    const attempt = (step: () => void): void => {
      try {
        step()
      } catch (error) {
        errors.push(error)
      }
    }

    // Stop tails before flipping status so remote kill commands can still run.
    if (entry.status === 'connecting') attempt(() => entry.abort())
    attempt(() => this.clearPendingPrompts(sessionId))
    const preHookPromises = this.runCloseHooks('pre', sessionId, attempt)
    entry.status = 'disconnected'
    this.runCloseHooks('post', sessionId, attempt)

    const closeClients = (): void => {
      for (const client of [entry.client, ...entry.jumpClients.slice().reverse()]) {
        try {
          client.end()
          if (typeof client.once === 'function' && typeof client.destroy === 'function') {
            const destroyTimer = setTimeout(() => {
              try {
                client.destroy()
              } catch {
                // Ignore destroy errors on already-closed sockets.
              }
            }, 2_000)
            destroyTimer.unref?.()
            client.once('close', () => clearTimeout(destroyTimer))
          }
        } catch (error) {
          errors.push(error)
          attempt(() => client.destroy())
        }
      }
    }

    if (preHookPromises.length === 0) {
      closeClients()
    } else {
      let timer: ReturnType<typeof setTimeout> | null = null
      const deadline = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 750)
        timer.unref?.()
      })
      const pending = Promise.race([Promise.allSettled(preHookPromises).then(() => undefined), deadline])
        .finally(() => {
          if (timer) clearTimeout(timer)
          closeClients()
        })
        .finally(() => {
          this.pendingClosePromises.delete(pending)
        })
      this.pendingClosePromises.add(pending)
    }

    // Never retain a session whose tab was closed, even if a listener throws.
    this.sessions.delete(sessionId)
    attempt(() => this.broadcastStatus(sessionId, 'disconnected'))
    if (errors.length > 0) {
      throw new AggregateError(errors, `Failed to fully clean up session ${sessionId}`)
    }
  }

  /** Closes every open or connecting session and clears pending connects during shutdown. */
  async closeAll(): Promise<void> {
    const ids = new Set<string>([
      ...this.sessions.keys(),
      ...this.pendingConnects.keys(),
      ...[...this.pendingHostKeys.values()].map((p) => p.sessionId),
      ...[...this.pendingKeyboardInteractive.values()].map((p) => p.sessionId)
    ])
    for (const id of ids) {
      try {
        this.close(id)
      } catch {
        // Best-effort per-session cleanup; never skip remaining sessions on error.
      }
    }
    if (this.pendingClosePromises.size > 0) {
      await Promise.allSettled([...this.pendingClosePromises])
    }
  }

  private broadcastStatus(sessionId: string, status: SessionStatus, message?: string): void {
    const payload: SessionStatusEvent = { sessionId, status, message }
    getHost().broadcast(EVENT_CHANNELS.sessionStatus, payload)
    if (status !== 'connecting') TransferQueue.refreshRetryConnections()
  }

  private broadcastProgress(sessionId: string, message: string): void {
    const payload = { sessionId, message }
    getHost().broadcast(EVENT_CHANNELS.sessionProgress, payload)
  }
}

export function applyAgentForwarding(
  config: ConnectConfig,
  auth: Pick<HopAuth, 'authMethod' | 'agentPath' | 'forwardAgent'>,
  platform: NodeJS.Platform = process.platform,
  envSock: string | undefined = process.env.SSH_AUTH_SOCK
): void {
  if (!auth.forwardAgent) {
    return
  }
  config.agentForward = true
  if (!config.agent) {
    const resolvedAgent = auth.agentPath || (platform === 'win32' ? '\\\\.\\pipe\\openssh-ssh-agent' : envSock)
    if (resolvedAgent) {
      config.agent = resolvedAgent
    }
  }
}

export function extractHostKeyAlgorithm(key: Buffer | string): string | undefined {
  if (!Buffer.isBuffer(key) || key.length < 4) return undefined
  const len = key.readUInt32BE(0)
  if (len <= 0 || 4 + len > key.length) return undefined
  return key.subarray(4, 4 + len).toString('ascii')
}
