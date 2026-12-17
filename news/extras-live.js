// Progressive dynamic renderer for /milestones/ and /watch/.
// Preserves static HTML for Wave-1 SEO & no-JS reading, and injects validated
// extraMilestones / extraWatch entries from site-config.json without redeploying HTML.
import { fetchDataJson } from './data-client.js'
import { legacyTarget } from './routes.js'
import { validateSiteConfig } from './site-config.js'

const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )

export function chineseCount(n) {
  const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十']
  if (n <= 10) return digits[n] || String(n)
  if (n < 20) return '十' + (n % 10 ? digits[n % 10] : '')
  if (n < 100 && n % 10 === 0) return digits[Math.floor(n / 10)] + '十'
  if (n < 100) return digits[Math.floor(n / 10)] + '十' + digits[n % 10]
  return String(n)
}

export function formatBodyWithHighlights(body, highlights = []) {
  const tokens = [...new Set((highlights || []).filter(Boolean))].sort((a, b) => b.length - a.length)
  if (!tokens.length) return esc(body)
  let parts = [{ text: String(body), bold: false }]
  for (const token of tokens) {
    parts = parts.flatMap((part) => {
      if (part.bold || !part.text.includes(token)) return [part]
      const split = part.text.split(token)
      const next = []
      split.forEach((chunk, idx) => {
        if (chunk) next.push({ text: chunk, bold: false })
        if (idx < split.length - 1) next.push({ text: token, bold: true })
      })
      return next
    })
  }
  return parts.map((p) => (p.bold ? `<b>${esc(p.text)}</b>` : esc(p.text))).join('')
}

// Config links are relative to news/, not the page displaying the entry.
const outletBase = new URL('./', import.meta.url)
function renderOutlets(outlets) {
  return outlets
    .map(([label, href]) => {
      const external = href.startsWith('https://')
      const target = legacyTarget(new URL(href, outletBase)) || href
      const suffix = /[↗→↓]$/.test(label) ? '' : external ? ' ↗' : ' →'
      const attrs = external ? ' target="_blank" rel="noopener noreferrer"' : ''
      return `<a href="${esc(target)}"${attrs}>${esc(label + suffix)}</a>`
    })
    .join('')
}

export function applyExtrasToDom(rawConfig, doc = document, { enforceClock = true } = {}) {
  const cfg = validateSiteConfig(rawConfig, { enforceClock })
  const timeline = doc.querySelector('.timeline')
  const shelf = doc.querySelector('.shelf')
  const jump = doc.querySelector('nav.jump')
  let mutated = false
  const targetId = typeof location !== 'undefined' && location.hash ? location.hash.slice(1) : ''

  if (timeline) {
    const prevExtra = timeline.querySelectorAll('[data-extra="1"]')
    if (prevExtra.length) {
      prevExtra.forEach((n) => n.remove())
      mutated = true
    }
    jump?.querySelectorAll('[data-extra-milestone="1"]').forEach((n) => n.remove())

    const sorted = [...(cfg.extraMilestones || [])].sort(
      (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
    )
    for (const m of sorted) {
      const article = doc.createElement('article')
      article.id = m.id
      article.dataset.extra = '1'
      const dotDate = m.date.replaceAll('-', '.')
      article.innerHTML =
        `<time datetime="${esc(m.date)}">${esc(dotDate)}</time><span>${esc(m.badge)}</span>` +
        `<h2>${esc(m.title)}</h2>` +
        `<p>${formatBodyWithHighlights(m.body, m.highlights)}</p>` +
        `<div class="outlets">${renderOutlets(m.outlets)}</div>`

      const nextNode = [...timeline.querySelectorAll('article')].find((el) => {
        const dt = el.querySelector('time')?.getAttribute('datetime') || ''
        return dt > m.date
      })
      if (nextNode) timeline.insertBefore(article, nextNode)
      else timeline.append(article)
      mutated = true

      if (jump && m.navLabel) {
        const link = doc.createElement('a')
        link.href = '#' + m.id
        link.dataset.extra = '1'
        link.dataset.extraMilestone = '1'
        link.textContent = m.navLabel
        const nextJump = [...jump.querySelectorAll('a')].find((a) => {
          const id = (a.getAttribute?.('href') || a.href || '').replace(/^.*#/, '')
          const dt = doc.getElementById?.(id)?.querySelector?.('time')?.getAttribute?.('datetime') || ''
          return dt > m.date
        })
        if (nextJump) jump.insertBefore(link, nextJump)
        else jump.append(link)
      }
    }

    if (mutated) {
      const total = timeline.querySelectorAll('article').length
      const countHeading = doc.querySelector('aside .record h2')
      if (countHeading) countHeading.textContent = chineseCount(total) + '个日子'
    }
  }

  if (shelf) {
    const prevExtra = shelf.querySelectorAll('[data-extra="1"]')
    if (prevExtra.length) {
      prevExtra.forEach((n) => n.remove())
      mutated = true
    }
    jump?.querySelectorAll('[data-extra-watch="1"]').forEach((n) => n.remove())
    const others = shelf.querySelector('#others')
    const studyJump = jump?.querySelector('a[href="#study"]')

    for (const w of cfg.extraWatch || []) {
      const article = doc.createElement('article')
      article.id = w.id
      article.dataset.extra = '1'
      article.innerHTML =
        `<span>${esc(w.eyebrow)}</span>` +
        `<h2>${esc(w.title)}</h2>` +
        `<p>${esc(w.body)}</p>` +
        `<div class="outlets">${renderOutlets(w.outlets)}</div>`
      if (others) shelf.insertBefore(article, others)
      else shelf.append(article)
      mutated = true

      if (jump && w.navLabel) {
        const link = doc.createElement('a')
        link.href = '#' + w.id
        link.dataset.extra = '1'
        link.dataset.extraWatch = '1'
        link.textContent = w.navLabel
        if (studyJump) jump.insertBefore(link, studyJump)
        else jump.append(link)
      }
    }
  }

  if (mutated && targetId) {
    doc.getElementById?.(targetId)?.scrollIntoView?.({ block: 'start' })
  }
}

async function boot() {
  if (typeof document === 'undefined') return
  if (!document.querySelector('.timeline, .shelf')) return
  try {
    const raw = await fetchDataJson('./site-config.json', { signal: AbortSignal.timeout?.(10000) })
    applyExtrasToDom(raw, document, { enforceClock: false })
  } catch {
    /* Static HTML stays intact if site-config.json is unreachable. */
  }
}

boot()
