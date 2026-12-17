import { register } from './sources.js'

export const sourceKey = 'chunzhi-source-follow-v1'
export const cleanFollows = (value, extraIds = []) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const allowed = new Set([...register.map(({ id }) => id), ...extraIds])
  const out = {}
  for (const [id, rev] of Object.entries(value)) {
    if (Object.hasOwn(Object.prototype, id)) continue
    if (allowed.has(id) && Number.isSafeInteger(rev) && rev > 0 && rev <= 1000000) {
      out[id] = rev
    }
  }
  return out
}
export function getAuthors(extraIds = []) {
  try {
    return cleanFollows(JSON.parse(localStorage.getItem(sourceKey)), extraIds)
  } catch {
    return {}
  }
}
export function mergeAuthors(incoming, extraIds = []) {
  const authors = cleanFollows(incoming, extraIds)
  if (!Object.keys(authors).length) return 0
  try {
    const existing = getAuthors(extraIds)
    for (const [id, rev] of Object.entries(authors)) existing[id] = Math.max(existing[id] || 0, rev)
    localStorage.setItem(sourceKey, JSON.stringify(existing))
    return 0
  } catch {
    return Object.keys(authors).length
  }
}
