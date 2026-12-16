import { day, home, source } from './core.js'
import { stepKey } from './discovery.js'

// Return only the previous publication day. No earlier post is counted or
// displayed as if it had just landed, including on filtered reports.
export function previousDay(feed, row, from, platform) {
  const topic = feed.items.find((t) => t.id === row.id)
  if (!topic || !from) return null
  let prior = 0
  for (const l of topic.links) {
    const time = Date.parse(l.at)
    if (time >= Date.parse(from) || time <= prior || row.links.some((x) => x.url === l.url)) continue
    if (platform && source(l.url) !== platform) continue
    prior = time
  }
  if (!prior) return null
  const date = day(prior)
  return { date, url: home + '?report=day&date=' + date }
}
export const snapshot = (scene) => scene.steps.map(stepKey)
export function readLog(input, saved) {
  const map = Object.create(null)
  for (const id of saved) {
    const value = input?.[id]
    if (
      Array.isArray(value) &&
      value.length &&
      value.length <= 15 &&
      value.every(
        (s) => typeof s === 'string' && /^(?:story|archive|event):[a-z0-9_-]{1,80}@[1-9]\d{0,9}$/.test(s),
      )
    )
      map[id] = value
  }
  return map
}
export function newSteps(m, seen) {
  if (!seen) return []
  return m.steps.filter((s) => {
    const [part, n] = stepKey(s).split('@')
    const rev = seen.find((k) => k.split('@')[0] === part)?.split('@')[1]
    return !rev || +n > +rev
  })
}
