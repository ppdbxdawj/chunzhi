import { qrMatrix } from './qr.js'
import { covers, cardKey, cardLink, cardTitle } from './cards.js?v=2'
const ink = '#0c3342'
export async function drawCard(cover, items) {
  const art = new Image()
  art.src = './postcards.webp'
  await art.decode()
  const q = qrMatrix(cardLink(cardKey(cover, items)))
  const canvas = document.createElement('canvas')
  canvas.width = 1080
  canvas.height = 1440
  const c = canvas.getContext('2d')
  const design = covers[cover],
    color = design.color
  const font = (n, weight = 600) => {
    c.font = weight + ' ' + n + 'px "PingFang SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif'
  }
  const txt = (s, x, y, n, weight = 600, fill = ink, max = 999) => {
    font(n, weight)
    let chars = Array.from(s)
    while (chars.length && c.measureText(chars.join('')).width > max) chars.pop()
    c.fillStyle = fill
    c.fillText(chars.join('') + (chars.length < Array.from(s).length ? '…' : ''), x, y)
  }
  const rect = (x, y, w, h, fill) => {
    c.fillStyle = fill
    c.fillRect(x, y, w, h)
  }
  const w = art.naturalWidth / 2,
    h = art.naturalHeight / 2
  rect(0, 0, 1080, 1440, '#fffcf4')
  c.drawImage(art, (cover % 2) * w + 4, Math.floor(cover / 2) * h + 4, w - 8, h - 8, 0, 0, 1080, 720)
  rect(0, 720, 1080, 10, color)
  txt('春至   /   纯稚片单', 60, 809, 32, 700, color)
  txt('NO. 0' + (cover + 1) + '    ' + design.name, 740, 809, 30, 700, color)
  const title = cardTitle(items)
  let headingSize = 81
  font(headingSize, 820)
  while (headingSize > 33 && c.measureText(title).width > 951) font(--headingSize, 820)
  txt(title, 56, 923, headingSize, 820, ink, 951)
  c.beginPath()
  c.setLineDash([10, 9])
  c.moveTo(56, 979)
  c.lineTo(1024, 979)
  c.strokeStyle = '#a6b2a9'
  c.lineWidth = 2
  c.stroke()
  const top = items.length < 3 ? 1130 : items.length === 3 ? 1087 : 1057
  for (const [i, item] of items.entries()) {
    const y = top + i * (items.length === 4 ? 77 : 87)
    txt('0' + (i + 1), 56, y, 30, 750, color)
    let n = 34
    while (n > 27) {
      font(n)
      if (c.measureText(item.name).width <= 540) break
      n--
    }
    txt(item.name, 121, y, n, 630, ink, 516)
  }
  txt('扫右边的码，按顺序一起补。', 56, 1380, 28, 550, color)
  const size = Math.floor(364 / (q.length + 8)),
    x = Math.round(844 - (q.length * size) / 2),
    y = Math.round(1204 - (q.length * size) / 2)
  rect(662, 1022, 364, 364, 'white')
  q.forEach((row, j) =>
    row.forEach((dark, i) => {
      if (dark) rect(x + i * size, y + j * size, size, size, ink)
    }),
  )
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('无法保存'))), 'image/png'),
  )
}
