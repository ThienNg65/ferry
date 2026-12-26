#!/usr/bin/env node
/**
 * Captures clean, 2x-retina (2560x1440) marketing source screenshots directly
 * from the real Ferry Vue renderer (`vite.renderer.config.mts`) via Edge CDP.
 *
 * Uses production-realistic synthetic data (zero dev paths, zero localhost
 * usernames, realistic server load) so posters stay razor-sharp and authentic.
 */
import { spawn } from 'child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const themeArg = (process.argv.find((a) => a.startsWith('--theme=')) || '--theme=light').slice('--theme='.length).toLowerCase()
const captureTheme = themeArg === 'dark' ? 'dark' : 'light'
const outArg = process.argv.find((a) => a.startsWith('--out='))?.slice('--out='.length)
const outDir = path.resolve(rootDir, outArg || path.join('docs', 'marketing', 'posters', `sources-${captureTheme}`))
const vitePort = 45910
const cdpPort = 9456

const EDGE_PATH = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'
].find((p) => existsSync(p))

if (!EDGE_PATH) {
  throw new Error('Could not find msedge.exe or chrome.exe')
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

async function waitForHttp(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {
      // retry
    }
    await sleep(200)
  }
  throw new Error(`Timed out waiting for ${url}`)
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl)
    this.id = 1
    this.pending = new Map()
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve
      this.ws.onerror = reject
    })
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)))
        else resolve(msg.result)
      }
    }
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.id++
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  close() {
    this.ws.close()
  }
}

function buildMockPreloadScript(theme) {
  return `(() => {
    const captureTheme = ${JSON.stringify(theme)};
    // Force xterm's deterministic DOM renderer during headless CDP capture so WebGL framebuffers never capture blank.
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, ...args) {
      if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') return null;
      return origGetContext.call(this, type, ...args);
    };
    const listeners = new Map();
    const emit = (channel, payload) => {
      const set = listeners.get(channel);
      if (!set) return;
      for (const fn of [...set]) {
        try { fn(payload); } catch (e) { console.error(e); }
      }
    };

    const sites = [
      {
        id: 'site-prod-api',
        name: 'api-prod-01',
        host: 'api-01.prod.internal',
        port: 22,
        username: 'deploy',
        authMethod: 'privateKey',
        privateKeyPath: '~/.ssh/id_ed25519_prod',
        remoteInitialPath: '/var/www/api-gateway',
        localInitialPath: 'C:\\\\Users\\\\alex\\\\projects\\\\api-gateway',
        hasPassword: false,
        hasPassphrase: false,
        group: 'Production',
        environment: 'prod',
        jumpHosts: [{ host: 'bastion.prod.internal', port: 22, username: 'ops', authMethod: 'privateKey', privateKeyPath: '~/.ssh/id_ed25519_bastion', hasPassword: false, hasPassphrase: false }],
        createdAt: '2026-10-12T08:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z'
      },
      {
        id: 'site-prod-web',
        name: 'edge-eu-west',
        host: 'eu-west-01.edge.internal',
        port: 22,
        username: 'deploy',
        authMethod: 'agent',
        remoteInitialPath: '/etc/nginx/conf.d',
        localInitialPath: 'C:\\\\Users\\\\alex\\\\projects\\\\api-gateway',
        hasPassword: false,
        hasPassphrase: false,
        group: 'Production',
        environment: 'prod',
        createdAt: '2026-10-15T09:00:00.000Z',
        updatedAt: '2026-11-28T14:00:00.000Z'
      },
      {
        id: 'site-prod-db',
        name: 'analytics-db',
        host: 'db-02.prod.internal',
        port: 22,
        username: 'ops',
        authMethod: 'privateKey',
        privateKeyPath: '~/.ssh/id_ed25519_db',
        remoteInitialPath: '/var/log/postgresql',
        hasPassword: false,
        hasPassphrase: false,
        group: 'Production',
        environment: 'prod',
        createdAt: '2026-10-20T09:00:00.000Z',
        updatedAt: '2026-11-22T11:00:00.000Z'
      },
      {
        id: 'site-staging-web',
        name: 'web-staging',
        host: 'staging-01.ferry.dev',
        port: 22,
        username: 'ci',
        authMethod: 'privateKey',
        privateKeyPath: '~/.ssh/id_ed25519_staging',
        remoteInitialPath: '/var/www/staging',
        localInitialPath: 'C:\\\\Users\\\\alex\\\\projects\\\\api-gateway',
        hasPassword: false,
        hasPassphrase: false,
        group: 'Staging',
        environment: 'staging',
        createdAt: '2026-11-01T12:00:00.000Z',
        updatedAt: '2026-11-29T16:00:00.000Z'
      },
      {
        id: 'site-dev-sandbox',
        name: 'dev-sandbox',
        host: 'sandbox-01.dev.internal',
        port: 2222,
        username: 'alex',
        authMethod: 'agent',
        remoteInitialPath: '/home/alex/app',
        hasPassword: false,
        hasPassphrase: false,
        group: 'Development',
        environment: 'dev',
        createdAt: '2026-11-05T15:00:00.000Z',
        updatedAt: '2026-11-30T18:00:00.000Z'
      }
    ];

    const localEntries = [
      { name: 'middleware', path: 'C:\\\\Users\\\\alex\\\\projects\\\\api-gateway\\\\middleware', isDir: true, size: 0, modifiedAt: '2026-12-02T14:10:00.000Z', isSymlink: false },
      { name: 'routes', path: 'C:\\\\Users\\\\alex\\\\projects\\\\api-gateway\\\\routes', isDir: true, size: 0, modifiedAt: '2026-12-02T14:12:00.000Z', isSymlink: false },
      { name: '.env.production', path: 'C:\\\\Users\\\\alex\\\\projects\\\\api-gateway\\\\.env.production', isDir: false, size: 428, modifiedAt: '2026-12-02T14:15:00.000Z', isSymlink: false },
      { name: 'docker-compose.yml', path: 'C:\\\\Users\\\\alex\\\\projects\\\\api-gateway\\\\docker-compose.yml', isDir: false, size: 1420, modifiedAt: '2026-12-02T13:50:00.000Z', isSymlink: false },
      { name: 'nginx.conf', path: 'C:\\\\Users\\\\alex\\\\projects\\\\api-gateway\\\\nginx.conf', isDir: false, size: 2180, modifiedAt: '2026-12-02T14:22:00.000Z', isSymlink: false },
      { name: 'package.json', path: 'C:\\\\Users\\\\alex\\\\projects\\\\api-gateway\\\\package.json', isDir: false, size: 964, modifiedAt: '2026-12-01T18:05:00.000Z', isSymlink: false },
      { name: 'server.ts', path: 'C:\\\\Users\\\\alex\\\\projects\\\\api-gateway\\\\server.ts', isDir: false, size: 4860, modifiedAt: '2026-12-02T14:18:00.000Z', isSymlink: false }
    ];

    const remoteRootEntries = [
      { name: 'config', path: '/var/www/api-gateway/config', isDir: true, size: 0, modifiedAt: '2026-12-02T14:05:00.000Z', permissions: '0755', isSymlink: false },
      { name: 'dist', path: '/var/www/api-gateway/dist', isDir: true, size: 0, modifiedAt: '2026-12-02T14:20:00.000Z', permissions: '0755', isSymlink: false },
      { name: 'logs', path: '/var/www/api-gateway/logs', isDir: true, size: 0, modifiedAt: '2026-12-02T14:25:00.000Z', permissions: '0755', isSymlink: false },
      { name: 'middleware', path: '/var/www/api-gateway/middleware', isDir: true, size: 0, modifiedAt: '2026-12-02T14:10:00.000Z', permissions: '0755', isSymlink: false },
      { name: '.env.production', path: '/var/www/api-gateway/.env.production', isDir: false, size: 428, modifiedAt: '2026-12-02T14:15:00.000Z', permissions: '0600', isSymlink: false },
      { name: 'docker-compose.yml', path: '/var/www/api-gateway/docker-compose.yml', isDir: false, size: 1420, modifiedAt: '2026-12-02T13:50:00.000Z', permissions: '0644', isSymlink: false },
      { name: 'nginx.conf', path: '/var/www/api-gateway/nginx.conf', isDir: false, size: 2140, modifiedAt: '2026-12-02T14:19:00.000Z', permissions: '0644', isSymlink: false },
      { name: 'package.json', path: '/var/www/api-gateway/package.json', isDir: false, size: 964, modifiedAt: '2026-12-01T18:05:00.000Z', permissions: '0644', isSymlink: false },
      { name: 'server.ts', path: '/var/www/api-gateway/server.ts', isDir: false, size: 4720, modifiedAt: '2026-12-02T14:11:00.000Z', permissions: '0644', isSymlink: false }
    ];

    const remoteLogEntries = [
      { name: 'nginx', path: '/var/www/api-gateway/logs/nginx', isDir: true, size: 0, modifiedAt: '2026-12-02T09:00:00.000Z', permissions: '0755', isSymlink: false },
      { name: 'access.log', path: '/var/www/api-gateway/logs/access.log', isDir: false, size: 245760, modifiedAt: '2026-12-02T14:25:00.000Z', permissions: '0644', isSymlink: false },
      { name: 'app.log', path: '/var/www/api-gateway/logs/app.log', isDir: false, size: 1843200, modifiedAt: '2026-12-02T14:25:00.000Z', permissions: '0644', isSymlink: false },
      { name: 'error.log', path: '/var/www/api-gateway/logs/error.log', isDir: false, size: 18432, modifiedAt: '2026-12-02T14:24:00.000Z', permissions: '0644', isSymlink: false }
    ];

    const nginxConfigText = [
      'worker_processes auto;',
      'error_log /var/log/nginx/error.log warn;',
      '',
      'events {',
      '  worker_connections 4096;',
      '}',
      '',
      'http {',
      '  include       mime.types;',
      '  sendfile      on;',
      '  keepalive_timeout 65;',
      '  gzip          on;',
      '',
      '  upstream api_gateway {',
      '    server 127.0.0.1:8080;',
      '    server 127.0.0.1:8081;',
      '    keepalive 64;',
      '  }',
      '',
      '  server {',
      '    listen 443 ssl http2;',
      '    server_name api.ferryssh.internal;',
      '',
      '    location /v2/ {',
      '      proxy_pass http://api_gateway;',
      '      proxy_set_header X-Forwarded-Proto https;',
      '    }',
      '  }',
      '}'
    ].join('\\n');

    const activeTermId = 'term-prod-1';
    const activeTailId = 'tail-prod-1';
    let currentSessionId = '';

    const pushTerminalDemo = (tid) => {
      const lines = [
        '\\x1b[32mdeploy@api-01\\x1b[0m:\\x1b[34m/var/www/api-gateway\\x1b[0m$ docker compose ps\\r\\n',
        'NAME                IMAGE                     STATUS                PORTS\\r\\n',
        'api-gateway-1       ghcr.io/acme/api:2.8.4    \\x1b[32mUp 14d (healthy)\\x1b[0m      8080/tcp\\r\\n',
        'billing-worker-1    ghcr.io/acme/worker:2.8   \\x1b[32mUp 14d (healthy)\\x1b[0m      6379/tcp\\r\\n',
        '\\x1b[32mdeploy@api-01\\x1b[0m:\\x1b[34m/var/www/api-gateway\\x1b[0m$ '
      ];
      emit('terminal:data', { terminalId: tid, data: lines.join('') });
    };

    const pushLogLines = (tailId) => {
      const batch = [
        '2026-12-02T14:22:08.040Z [INFO] api-gateway: Listening on 0.0.0.0:8080 workers=4',
        '2026-12-02T14:22:10.104Z [INFO] api-gateway: GET /v2/orders 200 12ms req_id=gw_9481',
        '2026-12-02T14:22:11.418Z [INFO] api-gateway: Heartbeat tick #1942 active_conns=48 heap_mb=214',
        '2026-12-02T14:22:12.890Z [WARN] billing-worker: Upstream latency elevated (184ms) table=invoices seq=48102',
        '2026-12-02T14:22:14.012Z [INFO] api-gateway: POST /v2/sessions 201 19ms req_id=gw_9482',
        '2026-12-02T14:22:15.640Z [ERROR] api-gateway: Upstream 502 Bad Gateway on POST /v2/webhooks/dispatch retry=2',
        '2026-12-02T14:22:16.901Z [INFO] api-gateway: Retry succeeded on POST /v2/webhooks/dispatch 200 44ms',
        '2026-12-02T14:22:18.215Z [WARN] rate-limiter: Client burst threshold at 82% quota=org_4410',
        '2026-12-02T14:22:19.512Z [INFO] api-gateway: GET /v2/health 200 3ms active_conns=51 heap_mb=218',
        '2026-12-02T14:22:21.110Z [ERROR] billing-worker: Redis connection reset by peer reconnecting in 250ms',
        '2026-12-02T14:22:22.405Z [INFO] billing-worker: Redis pool restored latency=2ms'
      ];
      emit('tail:ready', { tailId });
      for (const line of batch) {
        emit('tail:line', { tailId, line });
      }
    };

    const pushMonitorSample = (sid) => {
      const sample = {
        sessionId: sid,
        timestamp: Date.now(),
        cpu: {
          aggregatePct: 38.4,
          perCorePct: [46, 31, 62, 28, 41, 19, 54, 26],
          coreCount: 8
        },
        memory: {
          totalBytes: 16 * 1024 ** 3,
          usedBytes: 9.8 * 1024 ** 3,
          availableBytes: 6.2 * 1024 ** 3,
          buffersBytes: 0.6 * 1024 ** 3,
          cachedBytes: 2.9 * 1024 ** 3
        },
        swap: { totalBytes: 2 * 1024 ** 3, usedBytes: 0.14 * 1024 ** 3 },
        disk: {
          totalBytes: 160 * 1024 ** 3,
          usedBytes: 42.6 * 1024 ** 3,
          availableBytes: 117.4 * 1024 ** 3,
          mountPoint: '/'
        },
        processes: [
          { pid: 1842, name: 'node', cmdline: 'node /var/www/api-gateway/server.ts', cpuPct: 18.4, rssBytes: 432 * 1024 ** 2 },
          { pid: 1104, name: 'nginx', cmdline: 'nginx: worker process', cpuPct: 8.2, rssBytes: 98 * 1024 ** 2 },
          { pid: 942, name: 'postgres', cmdline: 'postgres: 16/main: writer', cpuPct: 6.1, rssBytes: 1240 * 1024 ** 2 },
          { pid: 1290, name: 'redis-server', cmdline: 'redis-server 127.0.0.1:6379', cpuPct: 3.1, rssBytes: 192 * 1024 ** 2 },
          { pid: 780, name: 'dockerd', cmdline: '/usr/bin/dockerd -H fd://', cpuPct: 2.6, rssBytes: 318 * 1024 ** 2 }
        ],
        processTotalCount: 94,
        loadAvg: [1.42, 1.18, 0.94],
        uptimeSec: 42 * 86400 + 14 * 3600 + 18 * 60
      };
      emit('monitor:status', { sessionId: sid, state: 'started' });
      emit('monitor:sample', sample);
    };

    window.__MARKETING_HOOKS__ = {
      pushLogLines: () => pushLogLines(activeTailId),
      pushMonitorSample: () => currentSessionId && pushMonitorSample(currentSessionId),
      pushTerminalDemo: () => pushTerminalDemo(activeTermId)
    };

    const ok = (data) => Promise.resolve({ ok: true, data });

    window.api = {
      invoke: async (channel, ...args) => {
        switch (channel) {
          case 'sites:list':
            return ok(sites);
          case 'settings:get':
            return ok({
              openTabSiteIds: ['site-prod-api', 'site-staging-web'],
              bandwidthLimitKBps: null,
              defaultProxy: null,
              autoCheckUpdates: false,
              historyRetentionDays: 90,
              termsAcceptance: { version: '1.3', acceptedAt: '2026-12-01T00:00:00.000Z' },
              uiPrefs: {
                'ferry:ui:theme': captureTheme,
                'ferry:ui:glassUi': 'true',
                'ferry:ui:glassUiPromoDismissed': 'true',
                'ferry:ui:showLocalPane': 'true',
                'ferry:ui:shortenPath': 'true',
                'ferry:ui:dockHeight': '300',
                'ferry:ui:terminalFontSize': '12',
                'ferry:ui:monitorIntervalMs': '1000',
                'ferry:ui:companionQuiet': 'true',
                'ferry:ui:companionOnboarded': 'true',
                'ferry:ui:companionSeenVer': '1.12.0',
                'ferry:ui:companionTips': 'false',
                'ferry:ui:companionReleases': 'false'
              }
            });
          case 'system:getAppVersion':
            return ok({ version: '1.12.0' });
          case 'system:getDownloadsPath':
            return ok({ path: 'C:\\\\Users\\\\alex\\\\projects\\\\api-gateway' });
          case 'update:getStatus':
            return ok({ status: 'idle', currentVersion: '1.12.0', managedBy: null });
          case 'knownHosts:list':
            return ok([
              { hostPort: 'api-01.prod.internal:22', fingerprint: 'SHA256:8xK9mQ2vR7pL4nT1wZ6cB3yF5dJ0hG8s' },
              { hostPort: 'eu-west-01.edge.internal:22', fingerprint: 'SHA256:4pW2nM8kL1vB9cX3zR6tY5qF7jH0dS2a' },
              { hostPort: 'staging-01.ferry.dev:22', fingerprint: 'SHA256:9mQ4xK7vP2nL8wT3cZ1yB6fD5hJ0gR4e' }
            ]);
          case 'bookmarks:list':
            return ok([]);
          case 'history:list':
            return ok([]);
          case 'edit:list':
            return ok([]);
          case 'tunnels:list':
            return ok([]);
          case 'companion:getReleases':
            return ok({ releases: [], source: 'bundled', fetchedAt: null, offlineFallback: false });
          case 'license:getStatus':
            return ok({
              tier: 'pro',
              isPro: true,
              source: 'license',
              trialActive: false,
              trialDaysLeft: null,
              trialExpiresAt: null,
              trialUsed: false,
              updatesUntil: null,
              maskedKey: 'FERRY-PRO-****-8X2K',
              machineHash: 'demo-machine-hash',
              storeBuild: true,
              aiChatsUsedToday: 2,
              aiChatsDailyLimit: 75,
              aiChatsDay: '2026-12-02'
            });
          case 'companion:ai:getConfig':
            return ok({ provider: 'gemini', endpoint: 'https://generativelanguage.googleapis.com', model: 'gemini-2.5-flash', hasApiKey: true });
          case 'companion:ai:chat': {
            const reqId = args[0]?.requestId || 'req-1';
            const replyText = 'CPU usage is steady at 38.4%, with Node taking 18.4% across 4 workers and Postgres using 1.24 GB RAM.\\n\\nOne upstream 502 spike appeared in app.log at 14:22:15 on POST /v2/webhooks/dispatch before the retry succeeded in 44ms.';
            setTimeout(() => {
              emit('companion:ai:stream', { requestId: reqId, summaryText: replyText });
            }, 60);
            return ok({
              ok: true,
              text: replyText
            });
          }
          case 'sites:import-scan':
            return ok([
              { source: 'winscp', name: 'edge-gateway-01', host: 'edge-01.prod.internal', port: 22, username: 'deploy' },
              { source: 'winscp', name: 'billing-worker-02', host: 'worker-02.prod.internal', port: 22, username: 'deploy' },
              { source: 'putty', name: 'eu-bastion', host: 'bastion.eu-west.internal', port: 2222, username: 'ops' },
              { source: 'sshconfig', name: 'analytics-replica', host: 'db-ro.prod.internal', port: 22, username: 'readonly' },
              { source: 'sshconfig', name: 'k8s-prod-node', host: 'node-04.prod.internal', port: 22, username: 'ubuntu' }
            ]);
          case 'session:open': {
            const req = args[0] || {};
            currentSessionId = req.sessionId || 'sess-1';
            setTimeout(() => {
              emit('session:status-change', { sessionId: currentSessionId, status: 'connected' });
              emit('session:host-info', {
                sessionId: currentSessionId,
                info: { os: 'Linux', distro: 'Ubuntu 24.04 LTS', kernel: '6.8.0-49-generic', arch: 'x86_64', initSystem: 'systemd' }
              });
            }, 30);
            return ok({
              sessionId: currentSessionId,
              status: 'connected',
              localInitialPath: 'C:\\\\Users\\\\alex\\\\projects\\\\api-gateway'
            });
          }
          case 'session:close':
            return ok(null);
          case 'fs:local:list': {
            const target = args[0] || 'C:\\\\Users\\\\alex\\\\projects\\\\api-gateway';
            return ok({ path: target, entries: localEntries });
          }
          case 'fs:remote:list': {
            const target = args[1] || '/var/www/api-gateway';
            const entries = target.includes('/logs') ? remoteLogEntries : remoteRootEntries;
            return ok({ path: target, entries });
          }
          case 'fs:remote:diskUsage':
            return ok({ totalBytes: 160 * 1024 ** 3, usedBytes: 42.6 * 1024 ** 3, availableBytes: 117.4 * 1024 ** 3, mountPoint: '/' });
          case 'fs:remote:readFile':
          case 'fs:local:readFile':
            return ok({ path: args[1] || args[0] || '/var/www/api-gateway/nginx.conf', content: nginxConfigText, truncated: false, size: nginxConfigText.length });
          case 'fs:local:writeFile':
            return ok(null);
          case 'edit:openRemote':
            return ok({ editId: 'edit-1', localTempPath: 'C:\\\\Users\\\\alex\\\\AppData\\\\Local\\\\Temp\\\\ferry\\\\nginx.conf' });
          case 'terminal:open':
            setTimeout(() => pushTerminalDemo(activeTermId), 350);
            return ok({ terminalId: activeTermId });
          case 'tail:start':
            setTimeout(() => pushLogLines(activeTailId), 80);
            return ok({ tailId: activeTailId });
          case 'monitor:start': {
            const sid = (args[0] && args[0].sessionId) || currentSessionId;
            setTimeout(() => pushMonitorSample(sid), 40);
            setTimeout(() => pushMonitorSample(sid), 140);
            return ok(null);
          }
          case 'sync:compare':
            return ok([
              { relPath: 'nginx.conf', status: 'localNewer', localSize: 2180, remoteSize: 2140, localMtime: 1796221320000, remoteMtime: 1796221140000 },
              { relPath: 'server.ts', status: 'localNewer', localSize: 4860, remoteSize: 4720, localMtime: 1796221080000, remoteMtime: 1796220660000 },
              { relPath: 'routes/orders.ts', status: 'localOnly', localSize: 1940, remoteSize: null, localMtime: 1796221000000, remoteMtime: null },
              { relPath: 'dist/manifest.json', status: 'remoteOnly', localSize: null, remoteSize: 1280, localMtime: null, remoteMtime: 1796221200000 },
              { relPath: '.env.production', status: 'sizeDiff', localSize: 428, remoteSize: 412, localMtime: 1796220900000, remoteMtime: 1796220900000 }
            ]);
          case 'sync:preview':
            return ok({
              toTransfer: [
                { relPath: 'nginx.conf', size: 2180, action: 'overwrite' },
                { relPath: 'server.ts', size: 4860, action: 'overwrite' },
                { relPath: 'routes/orders.ts', size: 1940, action: 'new' },
                { relPath: '.env.production', size: 428, action: 'new' }
              ],
              toDelete: [],
              totalBytes: 9408
            });
          default:
            return ok(null);
        }
      },
      on: (channel, cb) => {
        if (!listeners.has(channel)) listeners.set(channel, new Set());
        listeners.get(channel).add(cb);
        return () => listeners.get(channel)?.delete(cb);
      },
      off: (channel, cb) => {
        listeners.get(channel)?.delete(cb);
      },
      send: () => {},
      getPathForFile: (f) => f?.name || '',
      getPreloadTime: () => ({ start: 0, timeOrigin: performance.timeOrigin })
    };
  })();`
}

async function run() {
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })

  const viteBin = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js')
  const viteProc = spawn(
    process.execPath,
    [viteBin, '--config', 'vite.renderer.config.mts', '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort'],
    {
      cwd: rootDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    }
  )
  viteProc.stdout.on('data', (d) => process.stdout.write('[vite] ' + d))
  viteProc.stderr.on('data', (d) => process.stderr.write('[vite:err] ' + d))

  const userDataDir = path.join(process.env.TEMP || '/tmp', `ferry-capture-${Date.now()}`)
  const edgeProc = spawn(
    EDGE_PATH,
    [
      '--headless=new',
      `--remote-debugging-port=${cdpPort}`,
      '--window-size=1280,720',
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      'about:blank'
    ],
    { stdio: 'ignore', windowsHide: true }
  )

  let cdp
  try {
    await waitForHttp(`http://127.0.0.1:${vitePort}/`, 25000)
    await waitForHttp(`http://127.0.0.1:${cdpPort}/json/list`, 15000)

    const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0]
    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl)
    await cdp.connect()

    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 720,
      deviceScaleFactor: 2,
      mobile: false
    })
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: buildMockPreloadScript(captureTheme) })
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${vitePort}/` })

    const evalJs = async (expr) => {
      const res = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
      if (res.exceptionDetails) {
        throw new Error(`Eval error: ${JSON.stringify(res.exceptionDetails)}`)
      }
      return res.result?.value
    }

    const waitForText = async (text, timeoutMs = 15000) => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        const found = await evalJs(`(document.body?.innerText || '').includes(${JSON.stringify(text)})`)
        if (found) return
        await sleep(200)
      }
      throw new Error(`Timed out waiting for text: ${text}`)
    }

    const waitForMenuItem = async (text, timeoutMs = 5000) => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        const found = await evalJs(`[...document.querySelectorAll('[role="menuitem"]')].some(i => (i.textContent || '').includes(${JSON.stringify(text)}))`)
        if (found) return
        await sleep(150)
      }
      throw new Error(`Timed out waiting for menuitem: ${text}`)
    }

    const snap = async (filename, dismissMenu = false) => {
      if (dismissMenu) {
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' })
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' })
        await sleep(150)
      }
      await evalJs(`(() => {
        for (const btn of document.querySelectorAll('ol button, [aria-label="Notifications (F8)"] button')) {
          btn.click();
        }
      })()`)
      await sleep(450)
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(path.join(outDir, filename), Buffer.from(data, 'base64'))
      console.log('Captured:', filename)
    }

    await waitForText('Quick Connect', 20000)
    await sleep(600)

    // 1. Capture Import Sessions Dialog
    await evalJs(`(() => {
      const btn = document.querySelector('button[aria-label="Import or export sites"]');
      if (btn) btn.click();
    })()`)
    await waitForMenuItem('WinSCP', 5000)
    await evalJs(`(() => {
      const item = [...document.querySelectorAll('[role="menuitem"]')].find(i => (i.textContent || '').includes('WinSCP'));
      if (item) item.click();
    })()`)
    await waitForText('ready to import', 5000)
    await sleep(400)
    await snap('04-sites-import.png')

    // Close Import modal
    await evalJs(`(() => {
      const btn = [...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === 'Cancel');
      if (btn) btn.click();
    })()`)
    await sleep(300)

    // 2. Click Connect on api-prod-01 tab -> Dual-pane + Terminal
    await evalJs(`(() => {
      const apiTab = [...document.querySelectorAll('button, [role="tab"]')].find(el => (el.textContent || '').includes('api-prod-01'));
      if (apiTab) apiTab.click();
    })()`)
    await sleep(300)
    await evalJs(`(() => {
      const connectBtn = [...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === 'Connect');
      if (connectBtn) connectBtn.click();
    })()`)
    await sleep(600)

    const waitForSelector = async (sel, timeoutMs = 12000) => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        const found = await evalJs(`Boolean(document.querySelector(${JSON.stringify(sel)}))`)
        if (found) return
        await sleep(150)
      }
      throw new Error(`Timed out waiting for selector: ${sel}`)
    }

    await waitForSelector('[aria-label="Workspace navigation"]', 12000)
    await sleep(400)

    // Open Terminal in BottomDock via Workbench toggle or ActivityRail Terminal button
    await evalJs(`(() => {
      const wb = [...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === 'Workbench');
      if (wb) wb.click();
    })()`)
    await sleep(300)
    await evalJs(`(() => {
      const termRail = document.querySelector('[aria-label="Workspace navigation"] button[aria-label="Terminal"]') || [...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === 'Terminal');
      if (termRail) termRail.click();
    })()`)
    await sleep(900)
    await snap('01-workspace-terminal.png')

    // 4. Return to Files if needed, navigate remote into logs/ and tail app.log
    await evalJs(`(() => {
      const filesBtn = document.querySelector('[aria-label="Workspace navigation"] button[aria-label="Files"]');
      if (filesBtn) filesBtn.click();
    })()`)
    await sleep(350)
    await evalJs(`(() => {
      const span = [...document.querySelectorAll('span[title="logs"]')].find(el => el.getBoundingClientRect().left > 500);
      const row = span?.closest('[role="row"]');
      if (row) row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    })()`)
    await waitForText('app.log', 8000)
    await sleep(300)
    await evalJs(`(() => {
      const span = [...document.querySelectorAll('span[title="app.log"]')].find(el => el.getBoundingClientRect().left > 500);
      const row = span?.closest('[role="row"]');
      if (row) {
        const r = row.getBoundingClientRect();
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 80, clientY: r.top + 10 }));
      }
    })()`)
    await waitForMenuItem('Tail', 5000)
    await evalJs(`(() => {
      const tailItem = [...document.querySelectorAll('[role="menuitem"]')].find(i => (i.textContent || '').toLowerCase().includes('tail'));
      if (tailItem) tailItem.click();
    })()`)
    await waitForText('Live', 6000)
    await sleep(600)
    await snap('02-log-tail.png', true)

    // 5. Switch to Monitor via ActivityRail
    await evalJs(`(() => {
      const monBtn = document.querySelector('[aria-label="Workspace navigation"] button[aria-label="Monitor"]') || [...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === 'Monitor');
      if (monBtn) monBtn.click();
    })()`)
    await waitForText('38.4%', 8000)
    await sleep(600)
    await snap('03-server-monitor.png', true)

    // 5b. Trigger Companion AI (Diagnose Spike) while on Monitor
    await evalJs(`(() => {
      const btn = document.querySelector('button[aria-label="Diagnose Spike"]') || [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('Diagnose Spike'));
      if (btn) btn.click();
    })()`)
    await sleep(1200)
    await snap('09-companion-ai.png', true)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' })
    await sleep(250)

    // Switch back to Files view before Editor / Sync / Compare dialogs
    await evalJs(`(() => {
      const filesBtn = document.querySelector('[aria-label="Workspace navigation"] button[aria-label="Files"]');
      if (filesBtn) filesBtn.click();
    })()`)
    await sleep(450)

    // 6. Go up one level on remote pane to /var/www/api-gateway and open nginx.conf in EditorDialog
    await evalJs(`(() => {
      const upBtn = document.querySelector('[aria-label="Remote file actions"] button[aria-label="Go up one level"]');
      if (upBtn) upBtn.click();
    })()`)
    await sleep(600)
    await evalJs(`(() => {
      const span = [...document.querySelectorAll('span[title="nginx.conf"]')].find(el => el.getBoundingClientRect().left > 500);
      const row = span?.closest('[role="row"]');
      if (row) {
        const r = row.getBoundingClientRect();
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 80, clientY: r.top + 10 }));
      }
    })()`)
    await waitForMenuItem('Edit', 5000)
    await evalJs(`(() => {
      const editItem = [...document.querySelectorAll('[role="menuitem"]')].find(i => (i.textContent || '').trim() === 'Edit');
      if (editItem) editItem.click();
    })()`)
    await waitForText('worker_processes', 8000)
    await evalJs(`(() => {
      for (const el of document.querySelectorAll('[data-reka-popper-content-wrapper], [role="menu"]')) {
        if ((el.innerText || '').includes('Paste')) el.remove();
      }
    })()`)
    await sleep(300)
    await snap('05-editor-nginx.png', false)

    // Close EditorDialog and open SyncDialog
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' })
    await sleep(400)
    await evalJs(`(() => {
      const moreBtn = document.querySelector('[aria-label="Remote file actions"] button[aria-label="More actions"]');
      if (moreBtn) moreBtn.click();
    })()`)
    await waitForMenuItem('Sync this folder', 5000)
    await evalJs(`(() => {
      const syncItem = [...document.querySelectorAll('[role="menuitem"]')].find(i => (i.textContent || '').includes('Sync this folder'));
      if (syncItem) syncItem.click();
    })()`)
    await waitForText('Sync folders', 5000)
    await evalJs(`(() => {
      const prevBtn = [...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === 'Preview');
      if (prevBtn) prevBtn.click();
    })()`)
    await waitForText('4 file(s)', 5000)
    await sleep(400)
    await snap('05b-sync-preview.png')

    // 6b. Open Compare folders dialog via More actions -> Compare with local folder
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' })
    await sleep(300)
    await evalJs(`(() => {
      const moreBtn = document.querySelector('[aria-label="Remote file actions"] button[aria-label="More actions"]');
      if (moreBtn) moreBtn.click();
    })()`)
    await waitForMenuItem('Compare with local folder', 5000)
    await evalJs(`(() => {
      const cmpItem = [...document.querySelectorAll('[role="menuitem"]')].find(i => (i.textContent || '').includes('Compare with local folder'));
      if (cmpItem) cmpItem.click();
    })()`)
    await waitForText('Compare folders', 5000)
    await sleep(500)
    await snap('07-folder-compare.png')

    // 7. Switch to New Tab and capture clean Sessions Home + Jump Host modal
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' })
    await sleep(250)
    await evalJs(`(() => {
      const newTab = [...document.querySelectorAll('button, [role="tab"]')].find(el => (el.textContent || '').trim() === 'New Tab');
      if (newTab) newTab.click();
    })()`)
    await waitForText('Quick Connect', 5000)
    await evalJs(`(() => {
      const host = document.querySelector('#ferry-quick-connect-form input[placeholder="example.com"]');
      if (host) {
        host.value = 'edge-02.prod.internal';
        host.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const user = document.querySelector('#ferry-quick-connect-form input[placeholder="e.g. root"]');
      if (user) {
        user.value = 'deploy';
        user.dispatchEvent(new Event('input', { bubbles: true }));
      }
    })()`)
    await sleep(300)
    await snap('06-sessions-home.png')

    // 8. Open Add site modal and expand Advanced connection options (jump host)
    await evalJs(`(() => {
      const addBtn = document.querySelector('button[aria-label="Add site"]') || [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('Add site'));
      if (addBtn) addBtn.click();
    })()`)
    await waitForText('Advanced connection options', 5000)
    await sleep(300)
    await evalJs(`(() => {
      const advBtn = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('Advanced connection options'));
      if (advBtn) advBtn.click();
    })()`)
    await sleep(350)
    await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      if (dlg) {
        const scroller = [...dlg.querySelectorAll('*')].find(el => el.scrollHeight > el.clientHeight + 20) || dlg;
        scroller.scrollTop = scroller.scrollHeight;
      }
    })()`)
    await sleep(300)
    await snap('08-jump-host.png')
  } finally {
    if (cdp) cdp.close()
    try { edgeProc.kill() } catch {}
    try { viteProc.kill() } catch {}
    await sleep(500)
    try { rmSync(userDataDir, { recursive: true, force: true }) } catch {}
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
