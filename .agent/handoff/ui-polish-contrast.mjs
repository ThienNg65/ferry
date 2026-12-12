const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const L = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
const cr = (a, b) => {
  const x = L(a)
  const y = L(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}
const over = (fg, a, bg) => fg.map((c, i) => c * a + bg[i] * (1 - a))

const blue400 = hex('#5cb2fa')
const blue500 = hex('#0a84ff')
const blue600 = hex('#0968d6')
const out = []

const lc = hex('#eceef2')
const lightBgs = {
  'primary-400 wash 16%': over(blue400, 0.16, lc),
  'primary-500 wash 11%': over(blue500, 0.11, lc),
  tray: lc
}
const surfacesL = {
  panel: [[1, 1, 1], 0.9],
  recessed: [hex('#eceef2'), 0.72],
  overlay: [[1, 1, 1], 0.92]
}
const textsL = { muted: '#475569', default: '#334155', highlighted: '#0f172a' }
for (const [bn, bg] of Object.entries(lightBgs)) {
  for (const [sn, [c, a]] of Object.entries(surfacesL)) {
    const s = over(c, a, bg)
    for (const [tn, t] of Object.entries(textsL)) {
      out.push(['light', bn, sn, tn, cr(hex(t), s).toFixed(2)])
    }
  }
}

const dc = hex('#090a0d')
const darkBgs = {
  'primary-500 wash 18%': over(blue500, 0.18, dc),
  'primary-600 wash 14%': over(blue600, 0.14, dc),
  tray: dc
}
const surfacesD = {
  panel: [hex('#121419'), 0.88],
  recessed: [hex('#0a0b0f'), 0.65],
  overlay: [hex('#14161c'), 0.92]
}
const textsD = { muted: '#a5b2c4', default: '#e2e8f0', highlighted: '#f8fafc', primary400: '#5cb2fa' }
for (const [bn, bg] of Object.entries(darkBgs)) {
  for (const [sn, [c, a]] of Object.entries(surfacesD)) {
    const s = over(c, a, bg)
    for (const [tn, t] of Object.entries(textsD)) {
      out.push(['dark', bn, sn, tn, cr(hex(t), s).toFixed(2)])
    }
  }
}

out.push([
  'light',
  'primary-400 wash',
  'panel',
  'primary-600 #0968d6',
  cr(blue600, over([1, 1, 1], 0.9, lightBgs['primary-400 wash 16%'])).toFixed(2)
])
const panelL = over([1, 1, 1], 0.9, lightBgs['primary-400 wash 16%'])
const panelD = over(hex('#121419'), 0.88, darkBgs['primary-500 wash 18%'])
console.log('light selected row bg (20%) vs panel:', cr(over(blue600, 0.2, panelL), panelL).toFixed(2))
console.log('dark  selected row bg (20%) vs panel:', cr(over(blue400, 0.2, panelD), panelD).toFixed(2))
for (const r of out.sort((a, b) => Number(a[4]) - Number(b[4])).slice(0, 14)) {
  console.log(r.join(' | '))
}
