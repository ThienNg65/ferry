const PRESETS = [
  ['Blue', '#0a84ff', false],
  ['Purple', '#8b5cf6', false],
  ['Green', '#22c55e', false],
  ['Orange', '#f97316', true],
  ['Red', '#ef4444', true],
  ['Teal', '#14b8a6', false],
  ['Yellow(custom)', '#facc15', true],
  ['Pink(custom)', '#ec4899', true],
  ['Gray(custom)', '#64748b', false]
]

const SHADE_LUM = { 300: 0.52, 400: 0.34, 500: 0.175, 600: 0.125 }
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const L = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
const cr = (a, b) => {
  const x = L(a)
  const y = L(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}
const over = (fg, a, bg) => fg.map((c, i) => c * a + bg[i] * (1 - a))

const rgbToHS = (r, g, b) => {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return { h: 0, s: 0 }
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { h: h * 60, s }
}

const hslToRgb = (h, s, l) => {
  if (s === 0) return [l, l, l]
  const f = (p, q, t) => {
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const hk = h / 360
  return [f(p, q, hk + 1 / 3), f(p, q, hk), f(p, q, hk - 1 / 3)]
}

const ramp = (hStr) => {
  const { h, s } = rgbToHS(...hex(hStr))
  const out = {}
  for (const [k, tl] of Object.entries(SHADE_LUM)) {
    let lo = 0
    let hi = 1
    for (let i = 0; i < 24; i++) {
      const m = (lo + hi) / 2
      if (L(hslToRgb(h, s, m)) < tl) lo = m
      else hi = m
    }
    out[k] = hslToRgb(h, s, (lo + hi) / 2)
  }
  return out
}

const lc = hex('#eceef2')
const dc = hex('#090a0d')
const panelDark = hex('#121419')
const lMuted = hex('#334155')
const lHigh = hex('#0f172a')
const dMuted = hex('#a5b2c4')
const dHigh = hex('#f8fafc')

let failed = false
const check = (label, ratio, min) => {
  if (ratio < min) {
    console.error(`FAIL ${label}: ${ratio.toFixed(2)} < ${min}`)
    failed = true
  }
  return ratio.toFixed(2)
}

console.log('=== LIGHT MODE PRISM GLASS (Tray / 1A 0.76 / 1B 0.82 / Recessed / Selected) ===')
for (const [name, hStr, warm] of PRESETS) {
  const r = ramp(hStr)
  const k = warm ? 0.68 : 1
  const bg = over(r[500], 0.15 * k, over(r[400], 0.22 * k, lc))
  const p1a = over(r[400], 0.045 * k, over([1, 1, 1], 0.76, bg))
  const p1b = over(r[400], 0.045 * k, over([1, 1, 1], 0.82, bg))
  const rec = over(lc, 0.65, p1b)
  const sel = over(r[600], 0.18, p1b)
  const row = [
    name.padEnd(14),
    `1A-mut:${check(`${name} L 1A mut`, cr(lMuted, p1a), 7)}`,
    `1B-mut:${check(`${name} L 1B mut`, cr(lMuted, p1b), 7)}`,
    `1A-pri:${check(`${name} L 1A pri`, cr(r[600], p1a), 4.5)}`,
    `Tray-mut:${check(`${name} L Tray mut`, cr(lMuted, bg), 4.5)}`,
    `Rec-mut:${check(`${name} L Rec mut`, cr(lMuted, rec), 7)}`,
    `Sel-hi:${check(`${name} L Sel hi`, cr(lHigh, sel), 7)}`
  ]
  console.log(row.join(' | '))
}

console.log('\n=== DARK MODE PRISM GLASS (Tray / 1A 0.74 / 1B 0.80 / Recessed / Selected) ===')
for (const [name, hStr, warm] of PRESETS) {
  const r = ramp(hStr)
  const k = warm ? 0.68 : 1
  const bg = over(r[600], 0.15 * k, over(r[500], 0.22 * k, dc))
  const p1a = over(r[500], 0.045 * k, over(panelDark, 0.74, bg))
  const p1b = over(r[500], 0.045 * k, over(panelDark, 0.80, bg))
  const rec = over(hex('#0a0b0f'), 0.58, p1b)
  const sel = over(r[400], 0.2, p1b)
  const row = [
    name.padEnd(14),
    `1A-mut:${check(`${name} D 1A mut`, cr(dMuted, p1a), 7)}`,
    `1B-mut:${check(`${name} D 1B mut`, cr(dMuted, p1b), 7)}`,
    `1A-pri:${check(`${name} D 1A pri`, cr(r[400], p1a), 4.5)}`,
    `Tray-mut:${check(`${name} D Tray mut`, cr(dMuted, bg), 4.5)}`,
    `Tray-pri:${check(`${name} D Tray pri`, cr(r[400], bg), 4.5)}`,
    `Rec-mut:${check(`${name} D Rec mut`, cr(dMuted, rec), 7)}`,
    `Sel-hi:${check(`${name} D Sel hi`, cr(dHigh, sel), 7)}`
  ]
  console.log(row.join(' | '))
}

if (failed) {
  process.exit(1)
}
console.log('\nAll 9 accent presets pass WCAG AA/AAA targets.')
