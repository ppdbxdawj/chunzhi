// Run from news/ to prepare the portable, read-only fallback. Redirect stdout to a new file.
import { readFile } from 'node:fs/promises'
import { joinSamples, updateBoard, chinaDay } from './weibo.js'
const now = Date.now()
let base = { version: 1, samples: [] }
try {
  base = joinSamples(
    [JSON.parse(await readFile(new URL('./weibo-sample.json', import.meta.url), 'utf8'))],
    now,
  )
} catch {}
let loaded = 0
for (let n = 0; n < 7; n++) {
  const date = chinaDay(now - n * 86400000)
  const run = await updateBoard({ base, now, date, timeout: 45000 })
  base = run.pack
  loaded += run.loaded
  console.error(date, run.loaded, 'new,', run.failed, 'unavailable')
}
const min = chinaDay(now - 6 * 86400000)
base.samples = base.samples.filter(
  (s) => chinaDay(s.at) >= min || ['2026-12-11', '2026-12-16'].includes(chinaDay(s.at)),
)
if (!loaded || !base.samples.some((s) => s.kind === 'hour' && now - s.at < 6 * 3600000))
  throw Error('没有读到近六小时内的完整榜单，请保留旧文件。')
console.log(JSON.stringify(base))
