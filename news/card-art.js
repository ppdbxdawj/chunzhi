import { qrMatrix } from './qr.js'
import { covers, cardKey, cardLink, cardTitle } from './cards.js?v=2'
const ink = '#123943'
const accent = '#00636d'

// Fit the full title or scene name, including a single-scene card's long title.
function textBlock(c, text, x, center, width, height, size, weight) {
  const chars = typeof Intl.Segmenter === 'function'
    ? [...new Intl.Segmenter('zh').segment(text)].map((part) => part.segment)
    : Array.from(text)
  for (; size > 0; size--) {
    c.font = `${weight} ${size}px "PingFang SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif`
    const lines = []
    let row = ''
    for (const ch of chars) {
      if (row && c.measureText(row + ch).width > width) {
        lines.push(row)
        row = ''
      }
      row += ch
    }
    lines.push(row)
    const step = size * 1.24
    if (step * lines.length > height) continue
    c.fillStyle = ink
    lines.forEach((line, i) => c.fillText(line, x, center + (i - (lines.length - 1) / 2) * step, width))
    return
  }
}

export async function drawCard(cover, items) {
  const art = new Image()
  art.src = new URL('./postcards.webp', import.meta.url).href
  await art.decode()
  const q = qrMatrix(cardLink(cardKey(cover, items)))
  const canvas = document.createElement('canvas')
  canvas.width = 1080
  canvas.height = 1440
  const c = canvas.getContext('2d')
  if (!c) throw Error('浏览器暂时不能生成图片')
  c.textBaseline = 'middle'
  const txt = (s, x, y, n, weight = 600) => {
    c.font = `${weight} ${n}px "PingFang SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif`
    c.fillStyle = accent
    c.fillText(s, x, y)
  }
  const rect = (x, y, w, h, fill) => {
    c.fillStyle = fill
    c.fillRect(x, y, w, h)
  }
  const w = art.naturalWidth / 2,
    h = art.naturalHeight / 2
  const sky = c.createLinearGradient(0, 0, 570, 1440)
  sky.addColorStop(0, '#f9feff')
  sky.addColorStop(0.42, '#aee5e9')
  sky.addColorStop(1, '#e2f8fa')
  rect(0, 0, 1080, 1440, sky)
  const rim = c.createLinearGradient(28, 28, 1052, 724)
  rim.addColorStop(0, '#ffffff')
  rim.addColorStop(0.32, '#aac9d2')
  rim.addColorStop(0.68, '#f9feff')
  rim.addColorStop(1, '#88acb4')
  c.save()
  c.shadowColor = '#1a586138'
  c.shadowOffsetY = 9
  c.shadowBlur = 18
  rect(28, 28, 1024, 696, rim)
  c.restore()
  rect(37, 37, 1006, 678, '#fff')
  rect(46, 46, 988, 660, '#88acb4')
  // Each quadrant is already a complete 3:2 illustration. Keep the frame outside it.
  c.drawImage(art, (cover % 2) * w, Math.floor(cover / 2) * h, w, h, 48, 48, 984, 656)

  const label = new Path2D('M54 740H1008L1052 784V1386Q1052 1412 1026 1412H54Q28 1412 28 1386V766Q28 740 54 740Z')
  c.fillStyle = '#fcfeff'
  c.fill(label)
  c.strokeStyle = '#ffffff'
  c.lineWidth = 4
  c.stroke(label)
  txt('春至   /   纯稚片单', 68, 792, 32, 700)
  c.textAlign = 'right'
  txt('NO. 0' + (cover + 1) + '    ' + covers[cover].name, 990, 792, 30)
  c.textAlign = 'left'
  textBlock(c, cardTitle(items), 66, 896, 948, 148, 76, 750)
  rect(66, 984, 948, 2, '#c6e1e5')
  const spacing = Math.min(96, 336 / items.length)
  for (const [i, item] of items.entries()) {
    const y = 1164 + (i - (items.length - 1) / 2) * spacing
    txt('0' + (i + 1), 66, y, 28, 700)
    textBlock(c, item.name, 122, y, 510, spacing - 6, 34, 600)
  }
  txt('扫右边的码，按顺序一起补。', 66, 1360, 28)
  const size = Math.floor(364 / (q.length + 8)),
    x = Math.round(834 - (q.length * size) / 2),
    y = Math.round(1190 - (q.length * size) / 2)
  rect(652, 1008, 364, 364, '#ffffff')
  q.forEach((row, j) =>
    row.forEach((dark, i) => {
      if (dark) rect(x + i * size, y + j * size, size, size, '#092c36')
    }),
  )
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('无法保存'))), 'image/png'),
  )
}
