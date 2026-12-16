// Run from site/ with Node, Playwright, @sparticuz/chromium and Python (Pillow, libzbar).
// POSTER_OUT=/tmp/posters node news/postertest.cjs retains PNGs for visual inspection.
const { chromium } = require('playwright')
const binary = require('@sparticuz/chromium')
const { strict: assert } = require('node:assert')
const { spawnSync } = require('node:child_process')
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const feed = require('./feed.json')
const origin = 'https://poster.test/'
const output = process.env.POSTER_OUT || mkdtempSync(join(tmpdir(), 'spring-posters-'))
const examples = [
  ...feed.items,
  {
    ...feed.items[0],
    id: 'a'.repeat(50),
    title: '兔子和刺猬那张照片，原来还有另一面。'.repeat(3).slice(0, 46),
    note: '想看小纯和青稚一起看过的那场雨，雨落下来时，最先伸手的那个人到底是谁呢？'
      .repeat(4)
      .slice(0, 140),
    links: [
      {
        url: 'https://www.douyin.com/video/7719399976740146459',
        basis: '索引',
        at: '2026-12-15T13:34+08:00',
      },
      {
        url: 'https://www.xiaohongshu.com/explore/0123456789abcdef01234567',
        basis: '原帖',
        at: '2026-12-15T08:34+08:00',
      },
      { url: 'https://www.douban.com/group/topic/123456/', basis: '编辑', at: '2026-12-17T23:59+08:00' },
    ],
  },
]
const decode = String.raw`
from ctypes import CDLL, c_void_p, c_char_p, c_uint, c_ulong, c_int
from ctypes.util import find_library
from io import BytesIO
import json,sys,os
from PIL import Image
lib = CDLL(find_library('zbar') or 'libzbar.so.0')
def bind(name, result, *args):
    fn = getattr(lib, 'zbar_' + name)
    fn.argtypes = args
    fn.restype = result
    return fn
pointer = c_void_p
scan = bind('scan_image',c_int,pointer,pointer)
first = bind('image_first_symbol',pointer,pointer)
value = bind('symbol_get_data',c_char_p,pointer)
new = bind('image_create',pointer)
format_ = bind('image_set_format',None,pointer,c_ulong)
size = bind('image_set_size',None,pointer,c_uint,c_uint)
data = bind('image_set_data',None,pointer,c_char_p,c_ulong,pointer)
destroy = bind('image_destroy',None,pointer)
scanner = bind('image_scanner_create',pointer)()
config = bind('image_scanner_set_config',c_int,pointer,c_int,c_int,c_int)
config(scanner,0,0,0)
config(scanner,64,0,1)
def read(bitmap):
    im = new()
    try:
        buf = bitmap.convert('L').tobytes()
        format_(im,int.from_bytes(b'Y800', 'little'))
        size(im, *bitmap.size)
        data(im,buf,len(buf),None)
        return value(first(im)).decode() if scan(scanner, im)>0 else None
    finally:
        destroy(im)
urls = json.load(sys.stdin)
bad=[]
for key, expected in urls.items():
    img = Image.open(os.path.join(sys.argv[1], key + '.png'))
    assert img.format == 'PNG' and img.size == (1080,1440)
    for width in (1080,540,390,320):
        if width==1080:
            bitmap = img
        else:
            stream = BytesIO()
            img.resize((width, round(width*4/3)), Image.Resampling.LANCZOS).convert('RGB').save(stream, format='JPEG', quality=70)
            stream.seek(0)
            bitmap = Image.open(stream)
        if read(bitmap) != expected:
            bad.append((key,width))
bind('image_scanner_destroy',None,pointer)(scanner)
print('Decoded %d / %d QR images. Mismatches: %s' % (len(urls)*4-len(bad), len(urls)*4, bad))
sys.exit(1 if bad else 0)
`
async function test() {
  mkdirSync(output, { recursive: true })
  const b = await chromium.launch({ executablePath: await binary.executablePath(), args: binary.args })
  const matches = {}
  try {
    const page = await b.newPage({
      locale: 'zh-CN',
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', async (route) => {
      const link = route.request().url()
      if (link === origin)
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &apos;self&apos;; img-src &apos;self&apos; blob:"><title>海报</title>',
        })
      const path = link.slice(origin.length)
      if (link.startsWith(origin) && ['poster.js', 'qr.js', 'core.js', 'spring.svg'].includes(path))
        return route.fulfill({ path: join(__dirname, path) })
      errors.push('Unknown or external request: ' + link)
      return route.abort()
    })
    await page.goto(origin)
    for (const item of examples) {
      const result = await page.evaluate(async (t) => {
        const { makePoster } = await import('./poster.js')
        const proto = CanvasRenderingContext2D.prototype
        const original = proto.fillText
        const rows = []
        proto.fillText = function (text, x, y) {
          const { width } = this.measureText(text)
          const matrix = this.getTransform()
          const x0 = x + matrix.e - (this.textAlign === 'right' ? width : 0)
          rows.push({ text, x: x0, x2: x0 + width, y: y + matrix.f })
          return original.apply(this, arguments)
        }
        try {
          const started = performance.now()
          const blob = await makePoster(t)
          const data = await new Promise((resolve) => {
            const reader = new FileReader()
            reader.onload = () => resolve(reader.result)
            reader.readAsDataURL(blob)
          })
          return { data, rows, time: performance.now() - started }
        } finally {
          proto.fillText = original
        }
      }, item)
      const { data, rows } = result
      assert.ok(data.startsWith('data:image/png;base64,'))
      const main = rows.filter((r) => r.y > 430 && r.y < 1038)
      const strip = (s) => s.replace(/\s/g, '')
      assert.equal(
        strip(main.map((row) => row.text).join('')),
        strip(item.title + item.note),
        item.id + ' lost text',
      )
      assert.ok(
        rows.every((r) => r.x >= 0 && r.x2 <= 1080),
        JSON.stringify(rows),
      )
      assert.ok(
        main.every((r) => r.x >= 100 && r.x2 <= 979),
        JSON.stringify(rows),
      )
      const footer = rows.filter((r) => r.y > 1038)
      assert.ok(
        footer.every((r) => r.x2 <= 653),
        JSON.stringify(footer),
      )
      const file = Buffer.from(data.split(',')[1], 'base64')
      writeFileSync(join(output, item.id + '.png'), file)
      matches[item.id] = 'https://ppdbxdawj.github.io/chunzhi/news/?id=' + item.id
      if (['picturebook', 'teamcut', 'score', examples.at(-1).id].includes(item.id))
        console.log(
          item.id,
          Math.round(result.time) + ' ms',
          Math.round(file.length / 1024) + ' KiB',
          main.map((row) => row.text).join(' / '),
        )
    }
    assert.deepEqual(errors, [])
    console.log(
      examples.length + ' full texts rendered on a 390px mobile viewport, no third-party requests.',
    )
  } finally {
    await b.close()
  }
  const r = spawnSync('python', ['-c', decode, output], {
    input: JSON.stringify(matches),
    encoding: 'utf8',
  })
  console.log(r.stdout)
  assert.equal(r.status, 0, r.stderr || 'QR decode mismatch')
}
test()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => {
    if (!process.env.POSTER_OUT) rmSync(output, { recursive: true, force: true })
  })
