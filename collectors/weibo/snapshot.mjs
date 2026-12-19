import { joinSamples, updateBoard, chinaDay } from '../../news/weibo.js'

// Read-only replay and scheduled collection share the same time window and freshness rules.
export async function collectWeibo({ previous, now = Date.now(), request = fetch, progress } = {}) {
  let base = joinSamples(previous ? [previous] : [], now)
  let loaded = 0
  for (let n = 0; n < 7; n++) {
    const date = chinaDay(now - n * 86400000)
    const run = await updateBoard({ base, now, date, request, timeout: 45000 })
    base = run.pack
    loaded += run.loaded
    progress?.({ date, loaded: run.loaded, failed: run.failed })
  }
  const min = chinaDay(now - 6 * 86400000)
  base.samples = base.samples.filter(
    s => chinaDay(s.at) >= min || ['2026-12-11', '2026-12-16'].includes(chinaDay(s.at)),
  )
  if (!loaded || !base.samples.some(s => s.kind === 'hour' && now - s.at < 6 * 3600000))
    throw Error('没有读到近六小时内的完整榜单，请保留旧文件。')
  return base
}
