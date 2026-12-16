import { register } from './sources.js'

export const sourceKey = 'chunzhi-source-follow-v1'
export const cleanFollows = (value) =>
  Object.fromEntries(
    register
      .filter(({ id }) => Number.isSafeInteger(value?.[id]) && value[id] > 0 && value[id] <= 1000000)
      .map(({ id }) => [id, value[id]]),
  )
export function getAuthors() {
  try {
    return cleanFollows(JSON.parse(localStorage.getItem(sourceKey)))
  } catch {
    return {}
  }
}
export function mergeAuthors(incoming) {
  const authors = cleanFollows(incoming)
  if (!Object.keys(authors).length) return 0
  try {
    const existing = getAuthors()
    for (const [id, rev] of Object.entries(authors)) existing[id] = Math.max(existing[id] || 0, rev)
    localStorage.setItem(sourceKey, JSON.stringify(existing))
    return 0
  } catch {
    return Object.keys(authors).length
  }
}
