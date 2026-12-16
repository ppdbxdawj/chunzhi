import { bj, latest, linkFor, source } from './core.js'
import { qrMatrix } from './qr.js'

const serif = '"Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", serif'
const sans = '"PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif'
const green = '#096756',
  ink = '#173f37',
  coral = '#d64c36'
const font = (size, bold = false, family = sans) => (bold ? '700 ' : '400 ') + size + 'px ' + family
const left = 102,
  width = 1080 - left * 2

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
    ctx.font = font(size, true, serif)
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
  ctx.font = font(size, true, serif)
  for (const row of heading) {
    ctx.fillText(row, left, y + size / 2, width)
    y += step
  }
  y += size - step + space
  ctx.fillStyle = '#314a40'
  ctx.font = font(body)
  for (const row of lines) {
    ctx.fillText(row, left, y + body / 2, width)
    y += lead
  }
}

function page(ctx, art) {
  ctx.fillStyle = '#fff0cc'
  ctx.fillRect(0, 0, 1080, 1440)
  ctx.fillStyle = '#efdcb4'
  for (let x = 0; x < 1080; x += 42) ctx.fillRect(x + 15, 0, 1.5, 1440)
  for (let y = 0; y < 1440; y += 42) ctx.fillRect(0, y + 6, 1080, 1.5)
  ctx.drawImage(art, 286, 4, 798, 346)
  ctx.fillStyle = green
  ctx.font = font(121, true, serif)
  ctx.fillText('春至', 78, 133)
  ctx.lineWidth = 8
  ctx.lineCap = 'round'
  ctx.strokeStyle = '#ed8060'
  ctx.stroke(new Path2D('M83 208Q223 190 319 202M172 216Q224 209 285 213'))
  ctx.font = font(40, true)
  ctx.fillText('纯稚小报', 93, 259)
  ctx.fillStyle = '#fffef8'
  ctx.save()
  ctx.shadowColor = '#82531a26'
  ctx.shadowBlur = 20
  ctx.shadowOffsetY = 8
  ctx.beginPath()
  // A ticket edge makes the source and QR read as part of the same clipping.
  ctx.moveTo(74, 322)
  ctx.arcTo(1038, 322, 1038, 354, 32)
  ctx.lineTo(1038, 1016)
  ctx.arc(1038, 1038, 22, -Math.PI / 2, Math.PI / 2, true)
  ctx.arcTo(1038, 1398, 1006, 1398, 32)
  ctx.arcTo(42, 1398, 42, 1366, 32)
  ctx.lineTo(42, 1060)
  ctx.arc(42, 1038, 22, Math.PI / 2, -Math.PI / 2, true)
  ctx.arcTo(42, 322, 74, 322, 32)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
  ctx.save()
  ctx.setLineDash([13, 15])
  ctx.lineWidth = 3
  ctx.strokeStyle = '#dacbac'
  ctx.stroke(new Path2D('M85 1038H995'))
  ctx.restore()
}

function dateline(ctx, t) {
  ctx.save()
  ctx.translate(left - 10, 393)
  ctx.rotate(-0.04)
  ctx.fillStyle = '#ffddac'
  ctx.fill(new Path2D('M2 -32L154 -32 146 -17 154 -6 148 9 154 28 0 28 9 16 2 0 8 -11Z'))
  ctx.font = font(37, true)
  ctx.fillStyle = '#913d22'
  ctx.fillText(t.category, 39, -2)
  ctx.restore()
  const last = latest(t)
  const newest = t.links.find((l) => l.at === last)
  const label = (t.links.length > 1 ? '最近一帖' : '原帖') + (newest.basis === '编辑' ? '编辑于' : '')
  const date = bj(newest.at).replace(/-/g, '.').replace('T', '  ')
  ctx.textAlign = 'right'
  ctx.fillStyle = '#536f62'
  ctx.font = font(32)
  ctx.fillText(label + '  ' + date + '  北京时间', 1080 - left, 390)
  ctx.textAlign = 'left'
}

function footer(ctx, t) {
  const names = [...new Set(t.links.map((l) => source(l.url)))]
  const allIndex = t.links.every((l) => l.basis === '索引')
  const hasIndex = t.links.some((l) => l.basis === '索引')
  ctx.font = font(44, true)
  ctx.fillStyle = green
  ctx.fillText('扫码，和我一起看', left, 1140)
  ctx.lineWidth = 6
  ctx.strokeStyle = coral
  ctx.stroke(
    new Path2D('M494 1145C529 1158 562 1104 543 1105S528 1174 613 1132M596 1121L619 1130 609 1153'),
  )
  ctx.font = font(35, true)
  ctx.fillStyle = ink
  ctx.fillText(names.join('、') + ' · ' + t.links.length + ' 条原帖', left, 1237)
  ctx.font = font(31)
  ctx.fillStyle = '#57695f'
  ctx.fillText(
    allIndex
      ? '只查到索引，内容以原帖为准'
      : hasIndex
        ? '部分内容来自公开索引'
        : '打开话题页，点进去看原帖',
    left,
    1303,
  )
  // Keep square, high-contrast modules and at least four blank modules on each side.
  const matrix = qrMatrix(linkFor(t))
  const unit = Math.floor(344 / (matrix.length + 8))
  const size = matrix.length * unit
  const x = Math.round(825 - size / 2)
  const y = Math.round(1218 - size / 2)
  ctx.fillStyle = '#fff'
  ctx.fillRect(653, 1046, 344, 344)
  ctx.fillStyle = '#0c3129'
  matrix.forEach((row, j) =>
    row.forEach((dark, i) => {
      if (dark) ctx.fillRect(x + i * unit, y + j * unit, unit, unit)
    }),
  )
}

/** Local-only portrait PNG. Supply the full story, not a filtered view of its links. */
export async function makePoster(t) {
  const art = new Image(798, 346)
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
