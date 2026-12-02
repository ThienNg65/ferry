#!/usr/bin/env node
/**
 * Deterministic 2-in-1 Hero & Promo product demo recorder for Ferry (Dark + Light Modern Glass UI).
 *
 * Key properties:
 * - Runs strictly against the local test-env Docker SSH/SFTP cluster with 100% synthetic data.
 * - Captures at 1280x720 @ 2x DPR (2560x1440 native retina pixels) so text is 25% larger and
 *   razor-sharp on both Desktop and Mobile viewports even during 1.24x zoom-in close-ups.
 * - Synchronizes wall-clock choreography to the first CDP screencast frame timestamp (t0) so
 *   Dark and Light MP4s share identical frame counts, exact chapter timestamps, and camera curves.
 * - Applies smooth cosine-eased 60fps camera zoom-in / zoom-out via ffmpeg filtergraph.
 *
 * Usage:
 *   node scripts/record-hero-demo.mjs [--themes=dark,light] [--out=docs/marketing/hero-demo]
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

// 1280x720 logical @ 2x DPR = 2560x1440 retina source -> 1600x900 supersampled output
const VIEWPORT = { width: 1280, height: 720 }
const DEVICE_SCALE_FACTOR = 2
const SRC_W = VIEWPORT.width * DEVICE_SCALE_FACTOR
const SRC_H = VIEWPORT.height * DEVICE_SCALE_FACTOR
const OUT_W = 1600
const OUT_H = 900
const TARGET_DURATION_SEC = 24.0
const MAX_VIDEO_BYTES = 3.45 * 1024 * 1024

// Identical cosine-eased virtual camera keyframes for Dark & Light (t in seconds, z=zoom, cx/cy in [0..1])
// Carefully clamped so left/right edges never clip filenames, badges, or LogRail.
const CAMERA_KEYFRAMES = [
  { t: 0.0, z: 1.0, cx: 0.5, cy: 0.5 }, // Wide establishing workspace
  { t: 0.5, z: 1.0, cx: 0.5, cy: 0.5 },
  { t: 1.2, z: 1.08, cx: 0.44, cy: 0.28 }, // Gentle dual-pane upload focus (0px left clip)
  { t: 3.05, z: 1.08, cx: 0.44, cy: 0.28 },
  { t: 3.75, z: 1.18, cx: 0.25, cy: 0.72 }, // Smooth glide down-left onto docked SSH Terminal
  { t: 5.85, z: 1.18, cx: 0.25, cy: 0.72 },
  { t: 6.45, z: 1.0, cx: 0.5, cy: 0.5 }, // Smooth zoom-out for Log Tail tab switch
  { t: 7.25, z: 1.12, cx: 0.44, cy: 0.74 }, // Zoom into live streaming log lines
  { t: 8.9, z: 1.12, cx: 0.44, cy: 0.74 },
  { t: 9.65, z: 1.12, cx: 0.56, cy: 0.74 }, // Gentle pan right onto Errors filter + LogRail
  { t: 11.85, z: 1.12, cx: 0.56, cy: 0.74 },
  { t: 12.45, z: 1.0, cx: 0.5, cy: 0.5 }, // Smooth zoom-out for Monitor tab switch
  { t: 13.3, z: 1.1, cx: 0.45, cy: 0.75 }, // Zoom into CPU/Memory/Storage + ProcessTable
  { t: 14.8, z: 1.1, cx: 0.45, cy: 0.75 },
  { t: 15.45, z: 1.12, cx: 0.56, cy: 0.75 }, // Gentle pan right as RAM sort clicks
  { t: 17.35, z: 1.12, cx: 0.56, cy: 0.75 },
  { t: 17.95, z: 1.0, cx: 0.5, cy: 0.5 }, // Pull back to wide as nginx.conf opens
  { t: 18.9, z: 1.0, cx: 0.5, cy: 0.5 },
  { t: 19.6, z: 1.16, cx: 0.5, cy: 0.52 }, // Crisp focus on EditorDialog (code + status bar)
  { t: 21.2, z: 1.16, cx: 0.5, cy: 0.52 },
  { t: 22.05, z: 1.0, cx: 0.5, cy: 0.5 }, // Smooth zoom-out as editor closes & returns to Terminal
  { t: 24.0, z: 1.0, cx: 0.5, cy: 0.5 } // Hold clean wide workspace for seamless loop
]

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
  'server.js': `import Fastify from 'fastify'\nimport { registerGatewayRoutes } from './routes/index.js'\n\nconst app = Fastify({ logger: true, trustProxy: true })\nregisterGatewayRoutes(app)\n\napp.get('/health', async () => ({ status: 'ok', region: 'eu-central-1' }))\n\nawait app.listen({ host: '0.0.0.0', port: Number(process.env.PORT || 8080) })\n`,
  'nginx.conf': `worker_processes auto;\nerror_log /config/logs/app.log warn;\n\nevents {\n  worker_connections 2048;\n}\n\nhttp {\n  include       mime.types;\n  sendfile      on;\n  keepalive_timeout 30;\n  gzip          on;\n\n  upstream api_backend {\n    server 127.0.0.1:8080;\n    keepalive 32;\n  }\n\n  server {\n    listen 443 ssl http2;\n    server_name api.ferry-demo.internal;\n\n    location / {\n      proxy_pass http://api_backend;\n    }\n  }\n}\n`,
  'docker-compose.yml': `services:\n  api-gateway:\n    image: ghcr.io/ferry-demo/api-gateway:2.8.0\n    ports:\n      - "8080:8080"\n    restart: unless-stopped\n`,
  '.env': `NODE_ENV=production\nPORT=8080\nLOG_LEVEL=info\nRATE_LIMIT_RPM=1800\nUPSTREAM_TIMEOUT_MS=4500\n`,
  'package.json':
    JSON.stringify(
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
  const chunk = `export function routeHandler_1000(req,res){return{ok:true,ts:req.ts,path:req.url,region:"eu-central-1"};}\n`
  let out = header
  let i = 0
  while (Buffer.byteLength(out, 'utf8') < targetBytes) {
    out += chunk.replace('1000', String(i++).padStart(4, '0'))
  }
  return out.slice(0, targetBytes)
}

function seedLocalDemoFolder() {
  rmSync(demoLocalDir, { recursive: true, force: true })
  mkdirSync(path.join(demoLocalDir, 'middleware'), { recursive: true })
  mkdirSync(path.join(demoLocalDir, 'routes'), { recursive: true })
  writeFileSync(path.join(demoLocalDir, 'middleware', 'auth.js'), 'export const verifyJwt = () => true\n', 'utf8')
  writeFileSync(path.join(demoLocalDir, 'routes', 'index.js'), 'export const registerGatewayRoutes = () => {}\n', 'utf8')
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
    'mkdir -p /config/api-gateway/middleware /config/api-gateway/routes /config/logs',
    `echo '${b64('export const verifyJwt = () => true\n')}' | base64 -d > /config/api-gateway/middleware/auth.js`,
    `echo '${b64('export const registerGatewayRoutes = () => {}\n')}' | base64 -d > /config/api-gateway/routes/index.js`,
    `echo '${b64(SYNTHETIC_FILES['server.js'])}' | base64 -d > /config/api-gateway/server.js`,
    `echo '${b64(SYNTHETIC_FILES['nginx.conf'])}' | base64 -d > /config/api-gateway/nginx.conf`,
    `echo '${b64(SYNTHETIC_FILES['docker-compose.yml'])}' | base64 -d > /config/api-gateway/docker-compose.yml`,
    `echo '${b64(SYNTHETIC_FILES['.env'])}' | base64 -d > /config/api-gateway/.env`,
    `echo '${b64(SYNTHETIC_FILES['package.json'])}' | base64 -d > /config/api-gateway/package.json`,
    `echo '${b64(logLines.join('\n') + '\n')}' | base64 -d > /config/logs/app.log`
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
      'ferry:ui:dockHeight': '330',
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
        width: 26px;
        height: 26px;
        pointer-events: none;
        z-index: 2147483647;
        transform: translate3d(-100px, -100px, 0);
        will-change: transform;
        filter: drop-shadow(0 2px 5px rgba(0, 0, 0, 0.42));
      }
      .ferry-demo-ripple {
        position: fixed;
        width: 28px;
        height: 28px;
        margin-left: -14px;
        margin-top: -14px;
        border-radius: 9999px;
        border: 2px solid rgba(56, 189, 248, 0.92);
        background: rgba(56, 189, 248, 0.2);
        pointer-events: none;
        z-index: 2147483646;
        transform: scale(0.45);
        opacity: 0.95;
        transition: transform 340ms cubic-bezier(0.22, 1, 0.36, 1), opacity 340ms ease-out;
      }
      .ferry-demo-ripple.is-expanding {
        transform: scale(1.7);
        opacity: 0;
      }
    `
    document.head.appendChild(style)

    const el = document.createElement('div')
    el.id = 'ferry-demo-cursor'
    el.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none">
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

async function dismissAllToasts(page) {
  await page.evaluate(() => {
    // Nuxt UI v4 / Reka UI ToastViewport renders inside ol[tabindex="-1"] or [role="region"] with close buttons
    const selectors = [
      '[role="region"][aria-label*="Notification"] button',
      '[data-reka-toast-close]',
      '[role="status"] button',
      '[data-sonner-toast] button'
    ]
    for (const sel of selectors) {
      document.querySelectorAll(sel).forEach((btn) => btn.click())
    }
  })
  // Wait up to 4.5s for any fading toast text to disappear cleanly
  const deadline = Date.now() + 4500
  while (Date.now() < deadline) {
    const hasToast = await page.evaluate(() => {
      const txt = document.body.innerText
      return txt.includes('Re-uploaded') || txt.includes('Upload complete') || txt.includes('Changes saved')
    })
    if (!hasToast) break
    await sleep(200)
  }
}

async function glideTo(page, x, y, steps = 26) {
  await page.mouse.move(x, y, { steps })
}

async function glideAndClick(page, locator, { steps = 26, doubleClick = false, offsetX = 0, offsetY = 0 } = {}) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('Target element has no bounding box')
  const x = Math.round(box.x + box.width / 2 + offsetX)
  const y = Math.round(box.y + box.height / 2 + offsetY)
  await glideTo(page, x, y, steps)
  await sleep(70)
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
  const siteBtn = page.getByText(siteName, { exact: true }).first()
  await siteBtn.waitFor({ state: 'visible', timeout: 10_000 })
  await siteBtn.dblclick()
  await acceptHostKeyIfVisible(page)
  await page.locator('[role="grid"]').first().waitFor({ state: 'visible', timeout: 15_000 })
  await sleep(650)
}

/** Build a piecewise cosine-eased ffmpeg expression over time `t = on/60`. */
function buildCameraExpr(keyframes, key, fps = 60) {
  let expr = String(keyframes[keyframes.length - 1][key])
  for (let i = keyframes.length - 2; i >= 0; i--) {
    const a = keyframes[i]
    const b = keyframes[i + 1]
    const t0 = a.t.toFixed(4)
    const dt = (b.t - a.t).toFixed(4)
    const v0 = a[key]
    const v1 = b[key]
    const seg =
      Math.abs(v1 - v0) < 1e-6
        ? v0.toFixed(4)
        : `(${v0.toFixed(4)}+(${(v1 - v0).toFixed(4)})*(0.5-0.5*cos(PI*(on/${fps}-${t0})/${dt})))`
    expr = `if(lt(on/${fps},${b.t.toFixed(4)}),${seg},${expr})`
  }
  return expr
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
  if (frames.length > 0) {
    concatLines.push(`file 'frame_${String(frames.length - 1).padStart(5, '0')}.png'`)
  }
  const concatPath = path.join(frameDir, 'frames.ffconcat')
  writeFileSync(concatPath, concatLines.join('\n') + '\n', 'utf8')

  // Build smooth 60fps zoom-in / zoom-out filtergraph operating on 2560x1440 retina frames
  const zExpr = buildCameraExpr(CAMERA_KEYFRAMES, 'z', 60)
  const cxExpr = buildCameraExpr(CAMERA_KEYFRAMES, 'cx', 60)
  const cyExpr = buildCameraExpr(CAMERA_KEYFRAMES, 'cy', 60)
  const xExpr = `max(0,min(iw-iw/zoom,(${cxExpr})*iw-iw/zoom/2))`
  const yExpr = `max(0,min(ih-ih/zoom,(${cyExpr})*ih-ih/zoom/2))`
  const filterGraph = [
    `[0:v]fps=60,scale=${SRC_W}:${SRC_H}:flags=lanczos,`,
    `zoompan=z='${zExpr}':x='${xExpr}':y='${yExpr}':d=1:s=${OUT_W}x${OUT_H}:fps=60[v]`
  ].join('')
  const filterScriptPath = path.join(frameDir, 'camera.filter')
  writeFileSync(filterScriptPath, filterGraph, 'utf8')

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
        '-sws_flags',
        'lanczos',
        '-filter_complex',
        filterGraph,
        '-map',
        '[v]',
        '-t',
        targetDurationSec.toFixed(3),
        '-r',
        String(fps),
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
    [22, 60],
    [24, 60],
    [26, 60],
    [23, 30]
  ]) {
    if (size <= MAX_VIDEO_BYTES) break
    console.log(
      `[encode] ${path.basename(outMp4)} was ${(size / 1024 / 1024).toFixed(2)} MB, retrying crf=${crf} fps=${fps}...`
    )
    size = encodeWithCrf(crf, fps)
  }

  const probe = spawnSync(
    FFPROBE,
    ['-v', 'error', '-show_entries', 'format=duration,size:stream=width,height,r_frame_rate,nb_frames', '-of', 'json', outMp4],
    { encoding: 'utf8' }
  )
  const meta = probe.status === 0 ? JSON.parse(probe.stdout) : {}
  return { size, meta }
}

/** Downsample 2560x1440 retina PNG buffer with Lanczos to crisp 1600x900 WebP. */
function pngBufferToWebp(pngBuf, outWebp, quality = 86) {
  const tmpPng = outWebp + '.tmp.png'
  writeFileSync(tmpPng, pngBuf)
  const res = spawnSync(
    FFMPEG,
    [
      '-y',
      '-i',
      tmpPng,
      '-vf',
      `scale=${OUT_W}:${OUT_H}:flags=lanczos`,
      '-c:v',
      'libwebp',
      '-quality',
      String(quality),
      '-compression_level',
      '6',
      outWebp
    ],
    { encoding: 'utf8' }
  )
  rmSync(tmpPng, { force: true })
  if (res.status !== 0) {
    throw new Error(`ffmpeg webp failed for ${outWebp}: ${res.stderr}`)
  }
}

async function recordTheme(theme, port) {
  console.log(`\n========== Recording Ferry v1.8.0 Hero Demo (${theme.toUpperCase()} · 2x Retina + Camera) ==========`)
  seedLocalDemoFolder()
  await seedRemoteDemoState()

  const profile = `hero-demo-${theme}`
  const profileDir = path.join(runtimeDir, profile)
  rmSync(profileDir, { recursive: true, force: true })
  writeCleanSettings(profileDir, theme)

  const hostProc = await startTestHost(profile, port)
  // Disable WebGL in headless Chromium so xterm.js uses its crisp 2x DOM renderer (avoids 2x DPR canvas double-scaling)
  const browser = await chromium.launch({ headless: true, args: ['--disable-webgl', '--disable-webgl2'] })
  const screenshotsDir = path.join(outDir, 'screenshots', theme)
  mkdirSync(screenshotsDir, { recursive: true })

  try {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: DEVICE_SCALE_FACTOR,
      colorScheme: theme
    })
    const page = await context.newPage()
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => typeof window.api?.invoke === 'function', null, { timeout: 15_000 })
    await sleep(600)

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

    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForFunction(() => typeof window.api?.invoke === 'function', null, { timeout: 15_000 })
    await sleep(750)

    await connectSiteFromManager(page, 'prod-api-01')

    const newTabBtn = page.getByRole('button', { name: /New tab|New connection/i }).first()
    await newTabBtn.click()
    await sleep(350)
    await connectSiteFromManager(page, 'staging-web')

    await newTabBtn.click()
    await sleep(350)
    await connectSiteFromManager(page, 'dev-sandbox')

    // Switch back to prod-api-01 tab
    await page.getByRole('tab', { name: /prod-api-01/i }).first().click()
    await sleep(550)

    // Pre-start live Log Tail on /config/logs/app.log so Scene 2 streams immediately
    const logTabBtn = page.getByRole('tab', { name: /Log Tail/i }).first()
    await logTabBtn.click()
    await sleep(350)

    const remoteUpBtn = page.getByRole('button', { name: /Up|Parent/i }).last()
    await remoteUpBtn.click()
    await sleep(450)
    await page.getByText('logs', { exact: true }).last().dblclick()
    await sleep(500)
    await page.getByText('app.log', { exact: true }).last().click({ button: 'right' })
    await sleep(250)
    await page.getByText('Tail this file live', { exact: true }).click()
    await sleep(1100)

    await remoteUpBtn.click()
    await sleep(400)
    await page.getByText('api-gateway', { exact: true }).last().dblclick()
    await sleep(550)

    // Warm up Monitor tab for 8 seconds with light container CPU activity so sparkline has real curve
    const monitorTabBtn = page.getByRole('tab', { name: /Monitor/i }).first()
    await monitorTabBtn.click()
    console.log(`[${theme}] Warming up Monitor tab (8s) for real CPU history points...`)
    void execSsh(
      '127.0.0.1',
      2299,
      'ferrytest',
      'ferrytest123',
      'for i in 1 2 3 4 5 6; do head -c 2400000 /dev/urandom | sha256sum >/dev/null; sleep 0.65; done'
    ).catch(() => {})
    await sleep(8000)

    // Switch to Terminal tab and prepare clean prompt
    const terminalTabBtn = page.getByRole('tab', { name: /Terminal/i }).first()
    await terminalTabBtn.click()
    await sleep(1300)

    const termArea = page.locator('.xterm').first()
    await termArea.waitFor({ state: 'visible', timeout: 10_000 })
    const termBox = await termArea.boundingBox()
    await page.mouse.click(termBox.x + 120, termBox.y + 70)
    await sleep(200)
    await page.keyboard.type('cd /config/api-gateway && clear', { delay: 15 })
    await page.keyboard.press('Enter')
    await sleep(850)

    await dismissAllToasts(page)
    await sleep(300)

    // Capture spotless supersampled Frame 0 poster BEFORE injecting cursor
    const posterBuf = await page.screenshot({ type: 'png' })
    pngBufferToWebp(posterBuf, path.join(outDir, `hero-demo-${theme}-poster.webp`), 86)
    pngBufferToWebp(posterBuf, path.join(screenshotsDir, 'files-terminal.webp'), 86)

    // Inject lightweight SVG pointer overlay & park cleanly
    await injectDemoCursor(page)
    await page.mouse.move(620, 210, { steps: 1 })
    await sleep(150)

    // Start CDP screencast and lock wall clock to the EXACT first CDP frame (zero Dark/Light drift!)
    const cdp = await context.newCDPSession(page)
    const frames = []
    let t0 = null
    let wallOriginMs = null
    cdp.on('Page.screencastFrame', async (ev) => {
      const ts = typeof ev.metadata?.timestamp === 'number' ? ev.metadata.timestamp : Date.now() / 1000
      if (t0 === null) {
        t0 = ts
        wallOriginMs = Date.now()
      }
      frames.push({ ts: ts - t0, buf: Buffer.from(ev.data, 'base64') })
      try {
        await cdp.send('Page.screencastFrameAck', { sessionId: ev.sessionId })
      } catch {
        // ignore ack after stop
      }
    })
    await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 })

    // Trigger Frame 0 immediately and wait for it to lock wallOriginMs
    await page.mouse.move(621, 210, { steps: 1 })
    while (wallOriginMs === null) {
      await sleep(10)
    }

    const elapsedSec = () => (Date.now() - wallOriginMs) / 1000
    const waitUntil = async (targetSec) => {
      const remaining = Math.round((targetSec - elapsedSec()) * 1000)
      if (remaining > 0) await sleep(remaining)
    }
    const mark = (label) => {
      const sec = Number(elapsedSec().toFixed(2))
      console.log(`[${theme}] t=${sec.toFixed(2)}s — ${label}`)
      return sec
    }

    const timestamps = {}

    // =========================================================================
    // SCENE 1 (0:00 – 0:06.5): Dual-Pane SFTP + Docked SSH Terminal
    // =========================================================================
    timestamps.scene1 = mark('Scene 1: Dual-Pane SFTP + Terminal')
    await waitUntil(0.55)

    const localBundleRow = page.getByText('bundle.min.js', { exact: true }).first()
    await glideAndClick(page, localBundleRow, { steps: 26 })
    await sleep(160)
    await page.keyboard.press('F5')
    await page.getByText('bundle.min.js', { exact: true }).nth(1).waitFor({ state: 'visible', timeout: 10_000 })
    await waitUntil(3.15)

    // Glide to Terminal, click to focus, type real command & hit Enter
    await glideTo(page, Math.round(termBox.x + 170), Math.round(termBox.y + 80), 24)
    await sleep(60)
    await page.mouse.click(Math.round(termBox.x + 170), Math.round(termBox.y + 80))
    await sleep(120)
    await page.keyboard.type('ls -lh && uptime', { delay: 42 })
    await page.keyboard.press('Enter')
    await waitUntil(6.5)

    // =========================================================================
    // SCENE 2 (0:06.5 – 0:12.5): Live Log Tail + Errors Filter
    // =========================================================================
    timestamps.scene2 = mark('Scene 2: Live Log Tail')
    await glideAndClick(page, logTabBtn, { steps: 22 })
    await waitUntil(9.35)

    const errorsBtn = page.getByRole('button', { name: /Errors/i }).first()
    await glideAndClick(page, errorsBtn, { steps: 24 })
    await waitUntil(12.5)

    // =========================================================================
    // SCENE 3 (0:12.5 – 0:18.0): Zero-Agent Server Monitor + RAM Sort
    // =========================================================================
    timestamps.scene3 = mark('Scene 3: Server Monitor')
    await glideAndClick(page, monitorTabBtn, { steps: 22 })
    await waitUntil(15.1)

    const ramSortBtn = page.getByRole('button', { name: /^RAM$/i }).first()
    await glideAndClick(page, ramSortBtn, { steps: 24 })
    await waitUntil(18.0)

    // =========================================================================
    // SCENE 4 (0:18.0 – 0:24.0): Built-in Remote Editor + Clean Loop Return
    // =========================================================================
    timestamps.scene4 = mark('Scene 4: Built-in Remote Editor')
    const remoteNginx = page.getByText('nginx.conf', { exact: true }).last()
    const nginxBox = await remoteNginx.boundingBox()
    if (!nginxBox) throw new Error('Remote nginx.conf row has no bounding box')
    await glideTo(page, Math.round(nginxBox.x + 44), Math.round(nginxBox.y + nginxBox.height / 2), 22)
    await sleep(50)
    await page.mouse.click(Math.round(nginxBox.x + 44), Math.round(nginxBox.y + nginxBox.height / 2), { button: 'right' })
    await sleep(160)
    const editMenuItem = page.getByRole('menuitem', { name: /^Edit$/i }).first()
    await editMenuItem.waitFor({ state: 'visible', timeout: 5_000 })
    await glideAndClick(page, editMenuItem, { steps: 14 })

    const cmContent = page.locator('.cm-content').first()
    await cmContent.waitFor({ state: 'visible', timeout: 10_000 })
    await page.locator('.cm-line', { hasText: 'keepalive_timeout' }).first().waitFor({ state: 'visible', timeout: 10_000 })
    await waitUntil(19.35)

    // Click keepalive_timeout line -> change 30; to 65; -> Ctrl+S
    const keepaliveLine = page.locator('.cm-line', { hasText: 'keepalive_timeout' }).first()
    await glideAndClick(page, keepaliveLine, { steps: 16, offsetX: 30 })
    await sleep(90)
    await page.keyboard.press('End')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')
    await page.keyboard.type('65', { delay: 65 })
    await sleep(140)

    await page.keyboard.press('Control+s')
    await page.getByText('Synced', { exact: true }).first().waitFor({ state: 'visible', timeout: 10_000 })
    await waitUntil(21.15)

    // Close editor cleanly and switch back to Terminal so final frame matches Frame 0 for seamless loop
    const closeEditorBtn = page.getByRole('button', { name: /Close editor|Close/i }).first()
    if (await closeEditorBtn.isVisible().catch(() => false)) {
      await glideAndClick(page, closeEditorBtn, { steps: 14 })
    } else {
      await page.keyboard.press('Escape')
    }
    await cmContent.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {})
    await waitUntil(22.0)
    await glideAndClick(page, terminalTabBtn, { steps: 16 })
    await waitUntil(TARGET_DURATION_SEC + 0.15)

    const endElapsed = mark('Recording complete')
    await cdp.send('Page.stopScreencast')

    // Capture cursor-free, toast-free, supersampled 1600x900 bonus WebP screenshots
    await page.evaluate(() => {
      const c = document.getElementById('ferry-demo-cursor')
      if (c) c.style.display = 'none'
    })
    await dismissAllToasts(page)

    // 1. Monitor card screenshot (toast-free, real CPU% + sparkline)
    await monitorTabBtn.click()
    await sleep(1200)
    pngBufferToWebp(await page.screenshot({ type: 'png' }), path.join(screenshotsDir, 'monitor.webp'), 86)

    // 2. Log Tail card screenshot (All filter so full color-coded stream + LogRail show)
    await logTabBtn.click()
    await sleep(300)
    const allBtn = page.getByRole('button', { name: /^All$/i }).first()
    if (await allBtn.isVisible().catch(() => false)) await allBtn.click()
    await sleep(350)
    pngBufferToWebp(await page.screenshot({ type: 'png' }), path.join(screenshotsDir, 'log-tail.webp'), 86)

    // 3. Code Editor card screenshot (with visible EditorStatusBar!)
    await remoteNginx.click({ button: 'right' })
    await sleep(200)
    await page.getByRole('menuitem', { name: /^Edit$/i }).first().click()
    await cmContent.waitFor({ state: 'visible', timeout: 10_000 })
    await sleep(450)
    pngBufferToWebp(await page.screenshot({ type: 'png' }), path.join(screenshotsDir, 'code-editor.webp'), 86)

    const frameDir = path.join(runtimeDir, `frames-${theme}`)
    rmSync(frameDir, { recursive: true, force: true })
    mkdirSync(frameDir, { recursive: true })
    mkdirSync(outDir, { recursive: true })

    const outMp4 = path.join(outDir, `hero-demo-${theme}.mp4`)
    const { size, meta } = encodeScreencastToMp4(frames, TARGET_DURATION_SEC, frameDir, outMp4)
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
