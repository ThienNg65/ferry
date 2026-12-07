#!/usr/bin/env node
/**
 * Renders Ferry marketing posters from `docs/marketing/posters/studio.html`
 * across 4 aspect ratios (16x9, 4x3, 1x1, 3x4) at 2x Retina DPR via Edge CDP,
 * plus a combined PDF portfolio contact sheet (`ferry-poster-book.pdf`).
 *
 * Usage:
 *   node scripts/render-posters.mjs [--poster=01-hero-workspace] [--ratio=16x9] [--no-pdf]
 */
import { createServer } from 'http'
import { spawn } from 'child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { POSTERS, RATIOS } from '../docs/marketing/posters/posters.config.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const postersDir = path.join(rootDir, 'docs', 'marketing', 'posters')
const outRoot = path.join(postersDir, 'out')
const msstoreRoot = path.join(postersDir, 'msstore-assets')

const EDGE_PATH = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'
].find((p) => existsSync(p))

if (!EDGE_PATH) {
  throw new Error('Could not find msedge.exe or chrome.exe')
}

function argVal(prefix) {
  const hit = process.argv.find((a) => a.startsWith(prefix))
  return hit ? hit.slice(prefix.length) : null
}

const filterPoster = argVal('--poster=')
const filterRatio = argVal('--ratio=')
const skipPdf = process.argv.includes('--no-pdf')
const msstoreOnly = process.argv.includes('--msstore-only')

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2'
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

async function waitForHttp(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {
      // retry
    }
    await sleep(150)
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

function startStaticServer(port) {
  const allowedRoots = [
    { prefix: '/fonts/', dir: path.join(rootDir, 'src', 'renderer', 'src', 'assets', 'fonts') },
    { prefix: '/brand/', dir: path.join(rootDir, 'public') },
    { prefix: '/', dir: postersDir }
  ]

  const server = createServer((req, res) => {
    const reqPath = decodeURIComponent((req.url || '/').split('?')[0])
    for (const mount of allowedRoots) {
      if (!reqPath.startsWith(mount.prefix)) continue
      const rel = reqPath.slice(mount.prefix.length) || 'studio.html'
      const abs = path.resolve(mount.dir, rel)
      if (!abs.startsWith(mount.dir) || !existsSync(abs)) continue
      const ext = path.extname(abs).toLowerCase()
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' })
      res.end(readFileSync(abs))
      return
    }
    res.writeHead(404)
    res.end('Not found')
  })

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve(server))
  })
}

async function run() {
  const httpPort = 45920
  const cdpPort = 9466
  const server = await startStaticServer(httpPort)
  const userDataDir = path.join(process.env.TEMP || '/tmp', `ferry-posters-${Date.now()}`)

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
    await waitForHttp(`http://127.0.0.1:${cdpPort}/json/list`, 15000)
    const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0]
    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl)
    await cdp.connect()

    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')

    const selectedPosters = filterPoster ? POSTERS.filter((p) => p.id === filterPoster) : POSTERS
    const selectedRatios = filterRatio ? RATIOS.filter((r) => r.id === filterRatio) : RATIOS

    if (selectedPosters.length === 0) throw new Error(`Unknown poster: ${filterPoster}`)
    if (selectedRatios.length === 0) throw new Error(`Unknown ratio: ${filterRatio}`)

    const capturePosterPng = async (posterId, ratioId, cssWidth, cssHeight, dpr, outPath) => {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: cssWidth,
        height: cssHeight,
        deviceScaleFactor: dpr,
        mobile: false
      })
      const url = `http://127.0.0.1:${httpPort}/studio.html?poster=${encodeURIComponent(posterId)}&ratio=${encodeURIComponent(ratioId)}`
      await cdp.send('Page.navigate', { url })
      await sleep(350)
      await cdp.send('Runtime.evaluate', {
        expression: `Promise.all([
          document.fonts.ready,
          ...Array.from(document.images).map(img => img.complete ? Promise.resolve() : new Promise(r => { img.onload = r; img.onerror = r; }))
        ])`,
        awaitPromise: true
      })
      await sleep(120)
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(outPath, Buffer.from(data, 'base64'))
    }

    if (!msstoreOnly) {
      for (const ratio of selectedRatios) {
        const ratioDir = path.join(outRoot, ratio.id)
        mkdirSync(ratioDir, { recursive: true })
        for (const poster of selectedPosters) {
          const outPath = path.join(ratioDir, `${poster.id}.png`)
          await capturePosterPng(poster.id, ratio.id, ratio.cssWidth, ratio.cssHeight, ratio.dpr, outPath)
          console.log(`Rendered [${ratio.id}] ${poster.id}.png (${ratio.cssWidth * ratio.dpr}x${ratio.cssHeight * ratio.dpr})`)
        }
      }
    }

    if (!filterPoster && !filterRatio) {
      const storeScreensDir = path.join(msstoreRoot, 'screenshots')
      mkdirSync(storeScreensDir, { recursive: true })
      for (const poster of POSTERS) {
        const outPath = path.join(storeScreensDir, `${poster.id}.png`)
        await capturePosterPng(poster.id, '16x9', 1280, 720, 1.5, outPath)
        console.log(`Rendered [msstore 1080p] screenshots/${poster.id}.png (1920x1080)`)
      }
      const hero1080 = path.join(storeScreensDir, '01-hero-workspace.png')
      copyFileSync(hero1080, path.join(msstoreRoot, '01-super-hero-art-1080p.png'))
      copyFileSync(hero1080, path.join(msstoreRoot, '02-trailer-thumbnail-1080p.png'))

      const hero4k = path.join(msstoreRoot, '01-super-hero-art-4k.png')
      await capturePosterPng('01-hero-workspace', '16x9', 1280, 720, 3, hero4k)
      console.log('Rendered [msstore 4k] 01-super-hero-art-4k.png (3840x2160)')
    }

    if (!skipPdf && !msstoreOnly && !filterPoster && !filterRatio) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 720,
        deviceScaleFactor: 2,
        mobile: false
      })
      const bookUrl = `http://127.0.0.1:${httpPort}/studio.html?mode=book`
      await cdp.send('Page.navigate', { url: bookUrl })
      await sleep(500)
      await cdp.send('Runtime.evaluate', {
        expression: `Promise.all([
          document.fonts.ready,
          ...Array.from(document.images).map(img => img.complete ? Promise.resolve() : new Promise(r => { img.onload = r; img.onerror = r; }))
        ])`,
        awaitPromise: true
      })
      await sleep(200)
      const { data } = await cdp.send('Page.printToPDF', {
        printBackground: true,
        landscape: true,
        paperWidth: 13.333,
        paperHeight: 7.5,
        marginTop: 0,
        marginBottom: 0,
        marginLeft: 0,
        marginRight: 0,
        preferCSSPageSize: true
      })
      const pdfPath = path.join(outRoot, 'ferry-poster-book.pdf')
      writeFileSync(pdfPath, Buffer.from(data, 'base64'))
      console.log('Rendered PDF portfolio:', pdfPath)
    }
  } finally {
    if (cdp) cdp.close()
    try { edgeProc.kill() } catch {}
    server.close()
    await sleep(500)
    try { rmSync(userDataDir, { recursive: true, force: true }) } catch {}
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
