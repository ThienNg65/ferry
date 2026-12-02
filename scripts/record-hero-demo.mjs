#!/usr/bin/env node
/**
 * Deterministic 2-in-1 Hero & Promo product demo recorder for Ferry (Dark + Light Modern Glass UI).
 * Runs strictly against the local test-env Docker SSH/SFTP cluster and isolated profiles.
 *
 * Usage:
 *   node test-env/scripts/record-hero-demo.mjs [--themes=dark,light] [--out=docs/marketing/hero-demo]
 */
import { spawn, spawnSync } from 'child_process'
import { createRequire } from 'module'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import ssh2Pkg from 'ssh2'

const { Client } = ssh2Pkg
const require = createRequire(import.meta.url)

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const testEnvDir = path.join(rootDir, 'test-env')
const runtimeDir = path.join(testEnvDir, '.runtime')
const demoLocalDir = path.join(runtimeDir, 'demo-local')

function argVal(prefix, fallback) {
  const hit = process.argv.find((a) => a.startsWith(prefix))
  return hit ? hit.slice(prefix.length) : fallback
}

const themesArg = argVal('--themes=', 'dark,light')
const themes = themesArg
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter((s) => s === 'dark' || s === 'light')
const outDir = path.resolve(rootDir, argVal('--out=', 'docs/marketing/hero-demo'))
const VIEWPORT = { width: 1600, height: 900 }
const MAX_VIDEO_BYTES = 3.45 * 1024 * 1024

function resolveBinary(name) {
  const cmd = process.platform === 'win32' ? 'where.exe' : 'which'
  const res = spawnSync(cmd, [name], { encoding: 'utf8' })
  if (res.status === 0 && res.stdout.trim()) {
    return res.stdout.trim().split(/\r?\n/)[0].trim()
  }
  return name
}

function loadPlaywright() {
  const candidates = []
  if (process.env.PLAYWRIGHT_CORE_PATH) candidates.push(process.env.PLAYWRIGHT_CORE_PATH)
  candidates.push('playwright', 'playwright-core')

  // Discover playwright-core via ms-playwright/.links if not installed in this repo
  const linksDirs = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'ms-playwright', '.links'),
    process.env.HOME && path.join(process.env.HOME, '.cache', 'ms-playwright', '.links')
  ].filter(Boolean)

  for (const linksDir of linksDirs) {
    if (existsSync(linksDir)) {
      for (const entry of readdirSync(linksDir)) {
        try {
          const target = readFileSync(path.join(linksDir, entry), 'utf8').trim()
          if (target && existsSync(target)) candidates.push(target)
        } catch {
          // ignore unreadable link
        }
      }
    }
  }

  for (const mod of candidates) {
    try {
      const pw = require(mod)
      if (pw?.chromium?.launch) return pw
    } catch {
      // try next candidate
    }
  }
  throw new Error('Could not resolve playwright or playwright-core. Set PLAYWRIGHT_CORE_PATH.')
}

const FFMPEG = resolveBinary('ffmpeg')
const FFPROBE = resolveBinary('ffprobe')
const { chromium } = loadPlaywright()

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

const SYNTHETIC_FILES = {
  'server.js': `import Fastify from 'fastify'\nimport { registerGatewayRoutes } from './routes.js'\n\nconst app = Fastify({ logger: true, trustProxy: true })\nregisterGatewayRoutes(app)\n\napp.get('/health', async () => ({ status: 'ok', region: 'eu-central-1' }))\n\nawait app.listen({ host: '0.0.0.0', port: Number(process.env.PORT || 8080) })\n`,
  'nginx.conf': `worker_processes auto;\nerror_log /config/logs/app.log warn;\n\nevents {\n  worker_connections 2048;\n}\n\nhttp {\n  include       mime.types;\n  sendfile      on;\n  keepalive_timeout 30;\n  gzip          on;\n\n  upstream api_backend {\n    server 127.0.0.1:8080;\n    keepalive 32;\n  }\n\n  server {\n    listen 443 ssl http2;\n    server_name api.ferry-demo.internal;\n\n    location / {\n      proxy_pass http://api_backend;\n      proxy_set_header Host $host;\n    }\n  }\n}\n`,
  '.env': `NODE_ENV=production\nPORT=8080\nLOG_LEVEL=info\nRATE_LIMIT_RPM=1800\nUPSTREAM_TIMEOUT_MS=4500\n`,
  'package.json': JSON.stringify(
    {
      name: 'api-gateway',
      version: '2.8.0',
      type: 'module',
      private: true,
      scripts: { start: 'node server.js' },
      dependencies: { fastify: '^5.2.0', pino: '^9.6.0' }
    },
    null,
    2
  ) + '\n'
}

function buildSyntheticBundle(targetBytes = 145_408) {
  const header = `/*! api-gateway bundle v2.8.0 | synthetic demo build */\n"use strict";\nexport const BUILD_ID="2.8.0-rc1";\n`
  const chunk = `export function routeHandler_${Math.floor(1000)}(req,res){return{ok:true,ts:req.ts,path:req.url,region:"eu-central-1"};}\n`
  let out = header
  let i = 0
  while (Buffer.byteLength(out, 'utf8') < targetBytes) {
    out += chunk.replace('1000', String(i++).padStart(4, '0'))
  }
  return out.slice(0, targetBytes)
}

function seedLocalDemoFolder() {
  rmSync(demoLocalDir, { recursive: true, force: true })
  mkdirSync(demoLocalDir, { recursive: true })
  writeFileSync(path.join(demoLocalDir, 'bundle.min.js'), buildSyntheticBundle(145_408), 'utf8')
  for (const [name, content] of Object.entries(SYNTHETIC_FILES)) {
    writeFileSync(path.join(demoLocalDir, name), content, 'utf8')
  }
}

function execSsh(host, port, username, password, command) {
  return new Promise((resolve, reject) => {
    const client = new Client()
    client.on('ready', () => {
      client.exec(command, (err, stream) => {
        if (err) {
          client.end()
          return reject(err)
        }
        let stdout = ''
        let stderr = ''
        stream.on('data', (d) => (stdout += d.toString('utf8')))
        stream.stderr.on('data', (d) => (stderr += d.toString('utf8')))
        stream.on('close', (code) => {
          client.end()
          if (code === 0) resolve({ stdout, stderr })
          else reject(new Error(`SSH command exited ${code}: ${stderr || stdout}`))
        })
      })
    })
    client.on('error', reject)
    client.on('keyboard-interactive', (_n, _i, _l, _p, finish) => finish([password]))
    client.connect({ host, port, username, password, tryKeyboard: true, readyTimeout: 8000 })
  })
}

async function seedRemoteDemoState() {
  const now = new Date()
  const logLines = []
  for (let i = 38; i >= 1; i--) {
    const ts = new Date(now.getTime() - i * 1800).toISOString()
    let level = 'INFO'
    let msg = `GET /v2/orders 200 ${11 + (i % 24)}ms req_id=gw_${String(1040 - i)}`
    if (i % 9 === 0) {
      level = 'WARN'
      msg = `Upstream pool latency elevated (${160 + i * 3}ms) upstream=billing-svc`
    } else if (i % 6 === 0) {
      level = 'ERROR'
      msg = `Upstream 502 Bad Gateway on POST /v2/webhooks/dispatch retry=2 req_id=gw_${String(1040 - i)}`
    }
    logLines.push(`${ts} [${level}] api-gateway: ${msg}`)
  }

  const b64 = (s) => Buffer.from(s, 'utf8').toString('base64')
  const script = [
    'set -e',
    'rm -rf /config/api-gateway',
    'mkdir -p /config/api-gateway /config/logs',
    `echo '${b64(SYNTHETIC_FILES['server.js'])}' | base64 -d > /config/api-gateway/server.js`,
    `echo '${b64(SYNTHETIC_FILES['nginx.conf'])}' | base64 -d > /config/api-gateway/nginx.conf`,
    `echo '${b64(SYNTHETIC_FILES['.env'])}' | base64 -d > /config/api-gateway/.env`,
    `echo '${b64(SYNTHETIC_FILES['package.json'])}' | base64 -d > /config/api-gateway/package.json`,
    `echo '${b64(logLines.join('\n') + '\n')}' | base64 -d > /config/logs/app.log`,
    'ls -la /config/api-gateway'
  ].join('\n')

  await execSsh('127.0.0.1', 2299, 'ferrytest', 'ferrytest123', script)
}

function writeCleanSettings(profileDir, theme) {
  const ferryDataDir = path.join(profileDir, 'appdata', 'Ferry')
  mkdirSync(ferryDataDir, { recursive: true })
  const settings = {
    schemaVersion: 1,
    openTabSiteIds: [],
    bandwidthLimitKBps: null,
    defaultProxy: null,
    autoCheckUpdates: false,
    historyRetentionDays: 90,
    termsAcceptance: {
      version: '1.2',
      acceptedAt: '2026-12-01T00:00:00.000Z'
    },
    uiPrefs: {
      'ferry:ui:theme': theme,
      'ferry:ui:glassUi': 'true',
      'ferry:ui:glassUiPromoDismissed': 'true',
      'ferry:ui:showLocalPane': 'true',
      'ferry:ui:shortenPath': 'true',
      'ferry:ui:dockHeight': '320',
      'ferry:ui:monitorIntervalMs': '1000',
      'ferry:ui:companionQuiet': 'true',
      'ferry:ui:companionOnboarded': 'true',
      'ferry:ui:companionSeenVer': '1.8.0',
      'ferry:ui:companionTips': 'false',
      'ferry:ui:companionReleases': 'false'
    },
    companionAi: null
  }
  writeFileSync(path.join(ferryDataDir, 'app-settings.json'), JSON.stringify(settings, null, 2), 'utf8')
}

async function startTestHost(profile, port) {
  const hostScript = path.join(testEnvDir, 'harness', 'ferry-test-host.mjs')
  const child = spawn(process.execPath, [hostScript, `--profile=${profile}`, `--port=${port}`], {
    cwd: rootDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  })

  child.stderr.on('data', (d) => {
    const line = d.toString('utf8').trim()
    if (line && !line.includes('DeprecationWarning')) {
      process.stderr.write(`[host:${profile}] ${line}\n`)
    }
  })

  const deadline = Date.now() + 25_000
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/__test/status`)
      if (res.ok) {
        const json = await res.json()
        if (json.sidecarReady) return child
      }
    } catch {
      // retry
    }
    await sleep(250)
  }
  child.kill()
  throw new Error(`ferry-test-host (${profile}) failed to become ready on port ${port}`)
}

async function stopTestHost(child) {
  if (!child || child.exitCode !== null) return
  try {
    child.kill('SIGTERM')
  } catch {
    // ignore
  }
  await sleep(500)
  if (child.exitCode === null) {
    try {
      child.kill('SIGKILL')
    } catch {
      // ignore
    }
  }
}

async function injectDemoCursor(page) {
  await page.evaluate(() => {
    if (document.getElementById('ferry-demo-cursor')) return
    const style = document.createElement('style')
    style.id = 'ferry-demo-cursor-style'
    style.textContent = `
      #ferry-demo-cursor {
        position: fixed;
        top: 0;
        left: 0;
        width: 24px;
        height: 24px;
        pointer-events: none;
        z-index: 2147483647;
        transform: translate3d(-100px, -100px, 0);
        will-change: transform;
        filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.38));
      }
      .ferry-demo-ripple {
        position: fixed;
        width: 26px;
        height: 26px;
        margin-left: -13px;
        margin-top: -13px;
        border-radius: 9999px;
        border: 2px solid rgba(56, 189, 248, 0.9);
        background: rgba(56, 189, 248, 0.18);
        pointer-events: none;
        z-index: 2147483646;
        transform: scale(0.45);
        opacity: 0.95;
        transition: transform 340ms cubic-bezier(0.22, 1, 0.36, 1), opacity 340ms ease-out;
      }
      .ferry-demo-ripple.is-expanding {
        transform: scale(1.65);
        opacity: 0;
      }
    `
    document.head.appendChild(style)

    const el = document.createElement('div')
    el.id = 'ferry-demo-cursor'
    el.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none">
      <path d="M4.5 2.8L18.4 13.1L12.1 14.2L15.1 20.3L12.7 21.4L9.8 15.3L5.2 19.2L4.5 2.8Z" fill="#ffffff" stroke="#0f172a" stroke-width="1.6" stroke-linejoin="round"/>
    </svg>`
    document.body.appendChild(el)

    window.addEventListener(
      'mousemove',
      (e) => {
        el.style.transform = `translate3d(${e.clientX - 3}px, ${e.clientY - 2}px, 0)`
      },
      { passive: true, capture: true }
    )
    window.addEventListener(
      'mousedown',
      (e) => {
        const ring = document.createElement('div')
        ring.className = 'ferry-demo-ripple'
        ring.style.left = `${e.clientX}px`
        ring.style.top = `${e.clientY}px`
        document.body.appendChild(ring)
        requestAnimationFrame(() => ring.classList.add('is-expanding'))
        setTimeout(() => ring.remove(), 380)
      },
      { passive: true, capture: true }
    )
  })
}

async function glideTo(page, x, y, steps = 28) {
  await page.mouse.move(x, y, { steps })
}

async function glideAndClick(page, locator, { steps = 28, doubleClick = false, offsetX = 0, offsetY = 0 } = {}) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('Target element has no bounding box')
  const x = Math.round(box.x + box.width / 2 + offsetX)
  const y = Math.round(box.y + box.height / 2 + offsetY)
  await glideTo(page, x, y, steps)
  await sleep(90)
  if (doubleClick) {
    await page.mouse.dblclick(x, y)
  } else {
    await page.mouse.click(x, y)
  }
  return { x, y }
}

async function acceptHostKeyIfVisible(page) {
  for (let i = 0; i < 6; i++) {
    const trustBtn = page.getByRole('button', { name: /Trust & Connect|Accept|Trust host/i }).first()
    if (await trustBtn.isVisible().catch(() => false)) {
      await trustBtn.click()
      await sleep(400)
      return true
    }
    await sleep(250)
  }
  return false
}

async function connectSiteFromManager(page, siteName) {
  // Click the site card/row in SessionManagerView and connect
  const siteBtn = page.getByText(siteName, { exact: true }).first()
  await siteBtn.waitFor({ state: 'visible', timeout: 10_000 })
  await siteBtn.dblclick()
  await acceptHostKeyIfVisible(page)
  // Wait for workspace file pane to be visible and connected
  await page.locator('[role="grid"]').first().waitFor({ state: 'visible', timeout: 15_000 })
  await sleep(700)
}

function encodeScreencastToMp4(frames, targetDurationSec, frameDir, outMp4) {
  const concatLines = ['ffconcat version 1.0']
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i]
    const nextTs = i + 1 < frames.length ? frames[i + 1].ts : Math.max(targetDurationSec, f.ts + 0.05)
    const dur = Math.max(1 / 60, nextTs - f.ts)
    const fname = `frame_${String(i).padStart(5, '0')}.png`
    writeFileSync(path.join(frameDir, fname), f.buf)
    concatLines.push(`file '${fname}'`)
    concatLines.push(`duration ${dur.toFixed(6)}`)
  }
  // Repeat last frame so ffmpeg honors its duration
  if (frames.length > 0) {
    concatLines.push(`file 'frame_${String(frames.length - 1).padStart(5, '0')}.png'`)
  }
  const concatPath = path.join(frameDir, 'frames.ffconcat')
  writeFileSync(concatPath, concatLines.join('\n') + '\n', 'utf8')

  const encodeWithCrf = (crf, fps) => {
    const res = spawnSync(
      FFMPEG,
      [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        concatPath,
        '-t',
        targetDurationSec.toFixed(3),
        '-vf',
        `fps=${fps},scale=1600:900:flags=lanczos`,
        '-c:v',
        'libx264',
        '-profile:v',
        'high',
        '-level',
        '4.1',
        '-pix_fmt',
        'yuv420p',
        '-preset',
        'slow',
        '-crf',
        String(crf),
        '-movflags',
        '+faststart',
        '-an',
        outMp4
      ],
      { encoding: 'utf8' }
    )
    if (res.status !== 0) {
      throw new Error(`ffmpeg encode failed: ${res.stderr}`)
    }
    return statSync(outMp4).size
  }

  let size = encodeWithCrf(20, 60)
  for (const [crf, fps] of [
    [23, 60],
    [25, 60],
    [23, 30],
    [26, 30]
  ]) {
    if (size <= MAX_VIDEO_BYTES) break
    console.log(`[encode] ${path.basename(outMp4)} was ${(size / 1024 / 1024).toFixed(2)} MB, retrying crf=${crf} fps=${fps}...`)
    size = encodeWithCrf(crf, fps)
  }

  const probe = spawnSync(
    FFPROBE,
    ['-v', 'error', '-show_entries', 'format=duration,size:stream=width,height,r_frame_rate', '-of', 'json', outMp4],
    { encoding: 'utf8' }
  )
  const meta = probe.status === 0 ? JSON.parse(probe.stdout) : {}
  return { size, meta }
}

function pngBufferToWebp(pngBuf, outWebp, quality = 85) {
  const tmpPng = outWebp + '.tmp.png'
  writeFileSync(tmpPng, pngBuf)
  const res = spawnSync(
    FFMPEG,
    ['-y', '-i', tmpPng, '-c:v', 'libwebp', '-quality', String(quality), '-compression_level', '6', outWebp],
    { encoding: 'utf8' }
  )
  rmSync(tmpPng, { force: true })
  if (res.status !== 0) {
    throw new Error(`ffmpeg webp failed for ${outWebp}: ${res.stderr}`)
  }
}

async function recordTheme(theme, port) {
  console.log(`\n========== Recording Ferry v1.8.0 Hero Demo (${theme.toUpperCase()}) ==========`)
  seedLocalDemoFolder()
  await seedRemoteDemoState()

  const profile = `hero-demo-${theme}`
  const profileDir = path.join(runtimeDir, profile)
  rmSync(profileDir, { recursive: true, force: true })
  writeCleanSettings(profileDir, theme)

  const hostProc = await startTestHost(profile, port)
  const browser = await chromium.launch({ headless: true })
  const screenshotsDir = path.join(outDir, 'screenshots', theme)
  mkdirSync(screenshotsDir, { recursive: true })

  try {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 1,
      colorScheme: theme
    })
    const page = await context.newPage()
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' })

    // Wait for Neutralino/sidecar API ready
    await page.waitForFunction(() => typeof window.api?.invoke === 'function', null, { timeout: 15_000 })
    await sleep(600)

    // Create 3 clean synthetic sites via real Ferry IPC
    const siteDefs = [
      {
        name: 'prod-api-01',
        host: '127.0.0.1',
        port: 2299,
        username: 'ferrytest',
        authMethod: 'password',
        password: 'ferrytest123',
        remoteInitialPath: '/config/api-gateway',
        localInitialPath: demoLocalDir,
        environment: 'prod'
      },
      {
        name: 'staging-web',
        host: '127.0.0.1',
        port: 2300,
        username: 'staginguser',
        authMethod: 'password',
        password: 'staging123',
        remoteInitialPath: '/config/workspace/webapp',
        localInitialPath: demoLocalDir,
        environment: 'staging'
      },
      {
        name: 'dev-sandbox',
        host: '127.0.0.1',
        port: 2300,
        username: 'staginguser',
        authMethod: 'password',
        password: 'staging123',
        remoteInitialPath: '/config/workspace/webapp',
        localInitialPath: demoLocalDir,
        environment: 'dev'
      }
    ]

    for (const s of siteDefs) {
      await page.evaluate((siteInput) => window.api.invoke('sites:create', siteInput), s)
    }

    // Reload so SessionManagerView loads the 3 sites cleanly with theme & prefs applied
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForFunction(() => typeof window.api?.invoke === 'function', null, { timeout: 15_000 })
    await sleep(800)

    // Connect staging-web -> new tab -> connect dev-sandbox -> new tab -> connect prod-api-01
    // Actually: connect prod-api-01 first, then open new tabs for staging-web & dev-sandbox, then switch back to prod-api-01
    await connectSiteFromManager(page, 'prod-api-01')

    const newTabBtn = page.getByRole('button', { name: /New tab|New connection/i }).first()
    await newTabBtn.click()
    await sleep(400)
    await connectSiteFromManager(page, 'staging-web')

    await newTabBtn.click()
    await sleep(400)
    await connectSiteFromManager(page, 'dev-sandbox')

    // Switch back to prod-api-01 tab
    await page.getByRole('tab', { name: /prod-api-01/i }).first().click()
    await sleep(600)

    // Pre-start live Log Tail on /config/logs/app.log so Scene 2 is already streaming immediately
    const logTabBtn = page.getByRole('tab', { name: /Log Tail/i }).first()
    await logTabBtn.click()
    await sleep(400)

    // Start tailing /config/logs/app.log using the Log Tail quick path or via remote pane navigation?
    // Even cleaner: navigate remote pane briefly or call tail:start via UI! Let's check if Log Tail has a file path input or if we can right-click /config/logs/app.log.
    // Let's open Log Tail by navigating remote pane to /config/logs, right-clicking app.log -> "Tail this file live", then navigating remote pane back to /config/api-gateway!
    const remoteBreadcrumbBtn = page.locator('[aria-label="Remote path"], [data-testid="remote-path"]').first()
    // Alternatively, click the Go-to-path / editable path or double-click parent `..` -> `logs` -> `app.log`!
    // Let's use the Remote pane's "Go up" button (`..` or `aria-label="Go up"`), double-click `logs`, right-click `app.log` -> "Tail this file live", then go back to `api-gateway`!
    const remotePane = page.locator('[aria-label="Remote files"], section, div').filter({ hasText: 'nginx.conf' }).last()
    const upButtons = page.getByRole('button', { name: /Up|Parent/i })
    const remoteUpBtn = upButtons.last()
    await remoteUpBtn.click()
    await sleep(500)
    await page.getByText('logs', { exact: true }).last().dblclick()
    await sleep(600)
    await page.getByText('app.log', { exact: true }).last().click({ button: 'right' })
    await sleep(300)
    await page.getByText('Tail this file live', { exact: true }).click()
    await sleep(1200)

    // Navigate remote pane back to /config/api-gateway
    await remoteUpBtn.click()
    await sleep(400)
    await page.getByText('api-gateway', { exact: true }).last().dblclick()
    await sleep(600)

    // Warm up Monitor tab for 8 seconds so CPU history chart has real data points
    const monitorTabBtn = page.getByRole('tab', { name: /Monitor/i }).first()
    await monitorTabBtn.click()
    console.log(`[${theme}] Warming up Monitor tab (8s) for real CPU history points...`)
    // Generate light synthetic CPU activity in the container so the CPU sparkline shows real movement
    void execSsh(
      '127.0.0.1',
      2299,
      'ferrytest',
      'ferrytest123',
      'for i in 1 2 3 4 5 6; do head -c 2000000 /dev/urandom | sha256sum >/dev/null; sleep 0.6; done'
    ).catch(() => {})
    await sleep(8000)

    // Switch to Terminal tab and prepare clean prompt
    const terminalTabBtn = page.getByRole('tab', { name: /Terminal/i }).first()
    await terminalTabBtn.click()
    await sleep(1500)

    // Click inside terminal and cd to /config/api-gateway + clear so prompt is spotless
    const termArea = page.locator('.xterm').first()
    await termArea.waitFor({ state: 'visible', timeout: 10_000 })
    const termBox = await termArea.boundingBox()
    await page.mouse.click(termBox.x + 120, termBox.y + 80)
    await sleep(250)
    await page.keyboard.type('cd /config/api-gateway && clear', { delay: 15 })
    await page.keyboard.press('Enter')
    await sleep(900)

    // Dismiss any stray toast notifications before Frame 0
    await page.evaluate(() => {
      document.querySelectorAll('[role="status"], [data-sonner-toast]').forEach((el) => {
        const closeBtn = el.querySelector('button')
        if (closeBtn) closeBtn.click()
      })
    })
    await sleep(400)

    // Capture spotless Frame 0 poster BEFORE injecting cursor
    const posterBuf = await page.screenshot({ type: 'png' })
    pngBufferToWebp(posterBuf, path.join(outDir, `hero-demo-${theme}-poster.webp`), 85)
    pngBufferToWebp(posterBuf, path.join(screenshotsDir, 'files-terminal.webp'), 85)

    // Inject lightweight SVG pointer overlay & park it cleanly in neutral area
    await injectDemoCursor(page)
    await page.mouse.move(760, 260, { steps: 1 })
    await sleep(150)

    // Start CDP 60fps-indexed screencast
    const cdp = await context.newCDPSession(page)
    const frames = []
    let t0 = null
    cdp.on('Page.screencastFrame', async (ev) => {
      const ts = typeof ev.metadata?.timestamp === 'number' ? ev.metadata.timestamp : Date.now() / 1000
      if (t0 === null) t0 = ts
      frames.push({ ts: ts - t0, buf: Buffer.from(ev.data, 'base64') })
      try {
        await cdp.send('Page.screencastFrameAck', { sessionId: ev.sessionId })
      } catch {
        // ignore ack after stop
      }
    })
    await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 })

    const recStartMs = Date.now()
    const waitUntil = async (targetSec) => {
      const remaining = Math.round(targetSec * 1000 - (Date.now() - recStartMs))
      if (remaining > 0) await sleep(remaining)
    }
    const mark = (label) => {
      const elapsed = ((Date.now() - recStartMs) / 1000).toFixed(2)
      console.log(`[${theme}] t=${elapsed}s — ${label}`)
      return Number(elapsed)
    }

    const timestamps = {}

    // =========================================================================
    // SCENE 1 (0:00 – 0:06.5): Dual-Pane SFTP + Docked SSH Terminal
    // =========================================================================
    timestamps.scene1 = mark('Scene 1: Dual-Pane SFTP + Terminal')
    await sleep(450)

    // Glide to bundle.min.js in Local pane -> click -> press F5 to upload to Remote pane
    const localBundleRow = page.getByText('bundle.min.js', { exact: true }).first()
    await glideAndClick(page, localBundleRow, { steps: 28 })
    await sleep(200)
    await page.keyboard.press('F5')
    // Wait for bundle.min.js to appear in Remote pane (2nd occurrence on page)
    await page.getByText('bundle.min.js', { exact: true }).nth(1).waitFor({ state: 'visible', timeout: 10_000 })
    await sleep(650)

    // Glide to Terminal, click to focus, type real command & hit Enter
    await glideTo(page, Math.round(termBox.x + 180), Math.round(termBox.y + 90), 26)
    await sleep(80)
    await page.mouse.click(Math.round(termBox.x + 180), Math.round(termBox.y + 90))
    await sleep(160)
    await page.keyboard.type('ls -lh && uptime', { delay: 45 })
    await page.keyboard.press('Enter')
    await waitUntil(6.5)

    // =========================================================================
    // SCENE 2 (0:06.5 – 0:12.5): Live Log Tail
    // =========================================================================
    timestamps.scene2 = mark('Scene 2: Live Log Tail')
    await glideAndClick(page, logTabBtn, { steps: 26 })
    // Let live emitter push 1–2 new lines naturally
    await waitUntil(9.8)

    // Glide to Errors filter button and click
    const errorsBtn = page.getByRole('button', { name: /Errors/i }).first()
    await glideAndClick(page, errorsBtn, { steps: 26 })
    await waitUntil(12.5)

    // =========================================================================
    // SCENE 3 (0:12.5 – 0:18.0): Zero-Agent Server Monitor
    // =========================================================================
    timestamps.scene3 = mark('Scene 3: Server Monitor')
    await glideAndClick(page, monitorTabBtn, { steps: 26 })
    // Wait for live delta tick so CPU% is populated and never "Sampling..."
    await waitUntil(15.2)

    // Glide to RAM sort header in ProcessTable and click to demonstrate live sorting
    const ramSortBtn = page.getByRole('button', { name: /^RAM$/i }).first()
    await glideAndClick(page, ramSortBtn, { steps: 26 })
    await waitUntil(18.0)

    // =========================================================================
    // SCENE 4 (0:18.0 – 0:23.0): Built-in Multi-Tab Remote Editor
    // =========================================================================
    timestamps.scene4 = mark('Scene 4: Built-in Remote Editor')
    // Glide to nginx.conf in Remote pane (last occurrence = Remote pane) -> right-click -> Edit
    const remoteNginx = page.getByText('nginx.conf', { exact: true }).last()
    const nginxBox = await remoteNginx.boundingBox()
    if (!nginxBox) throw new Error('Remote nginx.conf row has no bounding box')
    await glideTo(page, Math.round(nginxBox.x + 48), Math.round(nginxBox.y + nginxBox.height / 2), 24)
    await sleep(60)
    await page.mouse.click(Math.round(nginxBox.x + 48), Math.round(nginxBox.y + nginxBox.height / 2), { button: 'right' })
    await sleep(180)
    const editMenuItem = page.getByRole('menuitem', { name: /^Edit$/i }).first()
    await editMenuItem.waitFor({ state: 'visible', timeout: 5_000 })
    await glideAndClick(page, editMenuItem, { steps: 16 })

    // Wait for CodeMirror editor content to load
    const cmContent = page.locator('.cm-content').first()
    await cmContent.waitFor({ state: 'visible', timeout: 10_000 })
    await page.locator('.cm-line', { hasText: 'keepalive_timeout' }).first().waitFor({ state: 'visible', timeout: 10_000 })
    await sleep(300)

    // Click the keepalive_timeout line, change `30;` -> `65;`, press Ctrl+S
    const keepaliveLine = page.locator('.cm-line', { hasText: 'keepalive_timeout' }).first()
    await glideAndClick(page, keepaliveLine, { steps: 20, offsetX: 35 })
    await sleep(120)
    await page.keyboard.press('End')
    await page.keyboard.press('ArrowLeft') // before `;`
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')
    await page.keyboard.type('65', { delay: 75 })
    await sleep(180)

    // Press Ctrl+S -> watch Unsaved -> Syncing... -> Synced + Saved toast
    await page.keyboard.press('Control+s')
    await page.getByText('Synced', { exact: true }).first().waitFor({ state: 'visible', timeout: 10_000 })
    await waitUntil(22.1)

    // Close editor cleanly so final frame returns to workspace for smooth loop
    const closeEditorBtn = page.getByRole('button', { name: /Close editor|Close/i }).first()
    if (await closeEditorBtn.isVisible().catch(() => false)) {
      await glideAndClick(page, closeEditorBtn, { steps: 16 })
    } else {
      await page.keyboard.press('Escape')
    }
    await waitUntil(23.5)

    const endElapsed = mark('Recording complete')
    await cdp.send('Page.stopScreencast')

    // Capture cursor-free, toast-free bonus v1.8.0 card screenshots for ferryssh.com
    await page.evaluate(() => {
      const c = document.getElementById('ferry-demo-cursor')
      if (c) c.style.display = 'none'
      document.querySelectorAll('[role="status"], [data-sonner-toast], [data-dismiss]').forEach((el) => {
        const btn = el.querySelector('button')
        if (btn) btn.click()
      })
    })
    await sleep(450)
    // Monitor card screenshot (already on Monitor tab, fully populated)
    pngBufferToWebp(await page.screenshot({ type: 'png' }), path.join(screenshotsDir, 'monitor.webp'), 85)
    // Log Tail card screenshot (reset filter to All so full color-coded stream + rail show)
    await logTabBtn.click()
    await sleep(300)
    const allBtn = page.getByRole('button', { name: /^All$/i }).first()
    if (await allBtn.isVisible().catch(() => false)) await allBtn.click()
    await sleep(350)
    pngBufferToWebp(await page.screenshot({ type: 'png' }), path.join(screenshotsDir, 'log-tail.webp'), 85)
    // Code Editor card screenshot
    await remoteNginx.click({ button: 'right' })
    await sleep(200)
    await page.getByRole('menuitem', { name: /^Edit$/i }).first().click()
    await cmContent.waitFor({ state: 'visible', timeout: 10_000 })
    await sleep(400)
    pngBufferToWebp(await page.screenshot({ type: 'png' }), path.join(screenshotsDir, 'code-editor.webp'), 85)

    const frameDir = path.join(runtimeDir, `frames-${theme}`)
    rmSync(frameDir, { recursive: true, force: true })
    mkdirSync(frameDir, { recursive: true })
    mkdirSync(outDir, { recursive: true })

    const outMp4 = path.join(outDir, `hero-demo-${theme}.mp4`)
    const { size, meta } = encodeScreencastToMp4(frames, 23.5, frameDir, outMp4)
    rmSync(frameDir, { recursive: true, force: true })

    console.log(
      `[${theme}] Exported ${outMp4} (${(size / 1024 / 1024).toFixed(2)} MB, ${frames.length} captured frames, duration=${meta?.format?.duration ?? endElapsed}s)`
    )
    return { theme, outMp4, size, duration: Number(meta?.format?.duration ?? endElapsed), timestamps }
  } finally {
    await browser.close()
    await stopTestHost(hostProc)
  }
}

const results = []
let basePort = 45820
for (const theme of themes) {
  results.push(await recordTheme(theme, basePort++))
}

console.log('\n========== Summary ==========')
console.log(JSON.stringify(results, null, 2))
