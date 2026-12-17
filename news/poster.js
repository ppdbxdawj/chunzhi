import { bj, latest, linkFor, source } from './core.js'
import { qrMatrix } from './qr.js'

const sans = '"PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif'
const accent = '#00636d',
  ink = '#123943',
  muted = '#466570'
const font = (size, bold = false) => (bold ? '700 ' : '400 ') + size + 'px ' + sans
const left = 102,
  width = 1080 - left * 2

function roundBox(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

// Chinese line breaking. Prefer complete words and short quotes. Split an
// oversized run only when necessary, never halfway through a grapheme.
function segment(text) {
  const supportsIntl = typeof Intl.Segmenter === 'function'
  const chars = supportsIntl
    ? [...new Intl.Segmenter('zh').segment(text)].map((x) => x.segment)
    : Array.from(text)
  const breaks = new Set()
  if (supportsIntl) {
    for (const word of new Intl.Segmenter('zh', { granularity: 'word' }).segment(text))
      breaks.add(word.index)
  }
  const joined = new Set()
  for (const group of text.matchAll(
    /「[^」]{1,10}」|《[^》]{1,10}》|[0-9]+ 月 [0-9]+ 日|[0-9]+(?:[.][0-9]+)?(?: 月| 日| 分)?|小纯|青稚|天霸|[a-zA-Z]+|……/g,
  )) {
    for (let i = 1; i < group[0].length; i++) joined.add(group.index + i)
  }
  let offset = 0
  const penalties = chars.map((c, i) => {
    offset += c.length
    if (i === chars.length - 1) return 0
    const next = chars[i + 1]
    if (/^[〉》」』）】”’：，。、！？；…,.!?%)]/.test(next) || /[《「『（【“‘(]/.test(c)) return 5
    if (joined.has(offset)) return 0.75
    if (/[，。？！、；：…]/.test(c)) return -0.18
    if (/[》」』）】”’]/.test(c)) return -0.09
    if (/[就才在还得能也没怕但可竟都而又把这那和]/.test(c)) return 0.17
    return supportsIntl && !breaks.has(offset) ? 0.12 : 0
  })
  return { chars, penalties }
}

// Cache individual character widths instead of measuring every possible line.
// A short headline gets balanced lines. Body copy has a ragged right edge.
function wrap(ctx, { chars, penalties }, title) {
  const widths = new Map()
  for (const c of chars) if (!widths.has(c)) widths.set(c, ctx.measureText(c).width)
  const best = new Array(chars.length + 1)
  best[chars.length] = { cost: 0 }
  for (let i = chars.length - 1; i >= 0; --i) {
    let used = 0
    for (let j = i; j < chars.length; ++j) {
      used += widths.get(chars[j])
      if (used > width) break
      const last = j === chars.length - 1
      let cost = best[j + 1].cost + 1 + (!title && last ? 0 : (1 - used / width) ** 2)
      cost += penalties[j] * (title || penalties[j] > 1 ? 1 : 0.22)
      if (last && i && j - i < 2) cost += 0.35
      if (!best[i] || best[i].cost > cost) best[i] = { cost, next: j + 1 }
    }
  }
  const lines = []
  for (let i = 0; i < chars.length; i = best[i].next) {
    const line = chars.slice(i, best[i].next).join('').trim()
    if (line) lines.push(line)
  }
  return { lines, cost: best[0].cost }
}

function typeset(ctx, t) {
  // Fit the full feed limits (46 and 140 UTF-16 units) without clipping.
  const title = segment(t.title),
    note = segment(t.note)
  let chosen
  for (const [size, body, lead, space] of [
    [78, 46, 72, 40],
    [74, 44, 69, 38],
    [69, 42, 65, 36],
    [63, 40, 62, 34],
    [58, 38, 56, 32],
    [54, 36, 53, 30],
    [50, 34, 50, 28],
  ]) {
    ctx.font = font(size, true)
    const { lines: heading, cost } = wrap(ctx, title, true)
    ctx.font = font(body)
    const { lines } = wrap(ctx, note, false)
    const step = Math.round(size * 1.27)
    const height = (heading.length - 1) * step + size + space + (lines.length - 1) * lead + body
    if (height > 556) continue
    const score = cost + (78 - size) * 0.016
    if (!chosen || score < chosen.score)
      chosen = { score, size, heading, lines, space, step, height, body, lead }
    if (size <= 69 || heading.length === 1) break
  }
  if (!chosen) throw Error('这段文字太长，暂时排不下')
  const { size, heading, lines, space, step, height, body, lead } = chosen
  let y = 736 - height / 2
  ctx.fillStyle = ink
  ctx.font = font(size, true)
  for (const row of heading) {
    ctx.fillText(row, left, y + size / 2, width)
    y += step
  }
  y += size - step + space
  ctx.fillStyle = '#244750'
  ctx.font = font(body)
  for (const row of lines) {
    ctx.fillText(row, left, y + body / 2, width)
    y += lead
  }
}

function page(ctx, art) {
  const bg = ctx.createLinearGradient(0, 0, 520, 1440)
  bg.addColorStop(0, '#99dfe3')
  bg.addColorStop(0.27, '#f9feff')
  bg.addColorStop(1, '#cceff2')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, 1080, 1440)
  const light = ctx.createRadialGradient(90, 40, 0, 90, 40, 650)
  light.addColorStop(0, '#ffffffd9')
  light.addColorStop(1, '#ffffff00')
  ctx.fillStyle = light
  ctx.fillRect(0, 0, 1080, 700)
  ctx.drawImage(art, 374, 2, 706, 306)
  ctx.fillStyle = accent
  ctx.font = font(112, true)
  ctx.fillText('春至', 82, 122)
  ctx.fillStyle = ink
  ctx.font = font(34, true)
  ctx.fillText('白小纯 × 青稚 · 纯稚小报', 86, 235)

  // The reflective edge stops outside the opaque reading surface.
  ctx.save()
  const rim = ctx.createLinearGradient(30, 304, 1050, 1412)
  rim.addColorStop(0, '#ffffff')
  rim.addColorStop(0.45, '#cce5eb')
  rim.addColorStop(0.68, '#f9feff')
  rim.addColorStop(1, '#88acb4')
  roundBox(ctx, 30, 306, 1020, 1106, 50)
  ctx.fillStyle = rim
  ctx.shadowColor = '#1a586137'
  ctx.shadowBlur = 24
  ctx.shadowOffsetX = 5
  ctx.shadowOffsetY = 10
  ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.lineWidth = 4
  ctx.strokeStyle = '#ffffff'
  ctx.stroke()
  roundBox(ctx, 44, 320, 992, 1078, 36)
  ctx.fillStyle = '#fcfeff'
  ctx.fill()
  ctx.strokeStyle = '#c6e1e5'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.fillStyle = '#c6e1e5'
  ctx.fillRect(left, 1037, width, 2)
  ctx.restore()
}

function badgeLabel(t) {
  if (t.category === '二创') return '同担二创'
  if (t.category === '新糖') return '双人互动'
  if (t.category === '补课') return '考古补课'
  return '公开动态'
}

function dateline(ctx, t) {
  const tag = badgeLabel(t)
  ctx.font = font(31, true)
  const tagW = Math.ceil(ctx.measureText(tag).width)
  const pillW = tagW + 44
  roundBox(ctx, left, 362, pillW, 54, 14)
  ctx.fillStyle = '#def5f6'
  ctx.fill()
  ctx.fillStyle = accent
  ctx.fillText(tag, left + 22, 390)

  const last = latest(t)
  const newest = t.links.find((l) => l.at === last)
  const label = (t.links.length > 1 ? '最近一帖' : '原帖') + (newest.basis === '编辑' ? '编辑于' : '')
  const date = bj(newest.at).replace(/-/g, '.').replace('T', '  ')
  ctx.textAlign = 'right'
  ctx.fillStyle = muted
  ctx.font = font(30)
  ctx.fillText(label + '  ' + date + '  北京时间', 1080 - left, 390)
  ctx.textAlign = 'left'
}

function footer(ctx, t) {
  const names = [...new Set(t.links.map((l) => source(l.url)))]
  const allIndex = t.links.every((l) => l.basis === '索引')
  const hasIndex = t.links.some((l) => l.basis === '索引')
  ctx.font = font(42, true)
  ctx.fillStyle = accent
  ctx.fillText('扫码，和我一起看 →', left, 1138)
  const credits = names.join('、') + ' · ' + t.links.length + ' 条原帖'
  let size = 34
  ctx.font = font(size, true)
  while (size > 24 && ctx.measureText(credits).width > 524) ctx.font = font(--size, true)
  ctx.fillStyle = ink
  ctx.fillText(credits, left, 1232, 524)
  ctx.font = font(28)
  ctx.fillStyle = muted
  ctx.fillText(
    allIndex
      ? '仅核公开文案，完整画面请看原帖'
      : hasIndex
        ? '部分来自公开文案，记得去原帖点赞'
        : '打开话题页看原帖，把喜欢留给原作者',
    left,
    1298,
  )
  // Keep square, high-contrast modules and at least four blank modules on each side.
  const matrix = qrMatrix(linkFor(t))
  const unit = Math.floor(348 / (matrix.length + 8))
  const x = Math.round(825 - (matrix.length * unit) / 2)
  const y = Math.round(1218 - (matrix.length * unit) / 2)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(651, 1044, 348, 348)
  ctx.fillStyle = '#092c36'
  matrix.forEach((row, j) =>
    row.forEach((dark, i) => {
      if (dark) ctx.fillRect(x + i * unit, y + j * unit, unit, unit)
    }),
  )
}

/** Local-only portrait PNG. Supply the full story, not a filtered view of its links. */
export async function makePoster(t) {
  const art = new Image(706, 306)
  await new Promise((resolve, reject) => {
    art.onload = resolve
    art.onerror = () => reject(Error('插画暂时没加载出来，请重试'))
    art.src = new URL('./spring.svg', import.meta.url).href
  })
  const canvas = document.createElement('canvas')
  canvas.width = 1080
  canvas.height = 1440
  // A one-shot export immediately reads the pixels back. Avoid a GPU round trip.
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!ctx) throw Error('浏览器暂时不能生成图片')
  ctx.textBaseline = 'middle'
  ctx.fontKerning = 'none'
  page(ctx, art)
  dateline(ctx, t)
  typeset(ctx, t)
  footer(ctx, t)
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('生成图片失败，请重试'))), 'image/png')
  })
}
