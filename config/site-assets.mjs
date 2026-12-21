// Declarative publish whitelist for the standalone Chunzhi static site (dist/).
// Published paths are site-relative POSIX URLs (frontend assets remain under news/*)
// without requiring source files to live exclusively inside news/.

export const SITE_PUBLIC_BASE = 'https://ppdbxdawj.github.io/chunzhi/'
export const PERMANENT_WISH = '但愿来年春至，同篇再写双星。'
export const WISH_REQUIRED_PAGES = ['index.html', 'about/index.html', 'news/index.html']

// Directories that may be omitted locally via git sparse-checkout but exist in git HEAD.
// Fallback only applies when the entire directory is absent due to sparse-checkout
// (never for an individual deleted file inside an existing working-tree directory).
export const SPARSE_FALLBACK_DIRS = ['skins', 'pets']

export const SUBSITE_HTML_ENTRYPOINTS = [
  'skins/index.html',
  'pets/index.html',
  'pets/guide.html',
]

// Default route table fallback (always cross-checked against news/routes.js when present).
export const DEFAULT_MODULE_DIRS = [
  '',
  'calendar/',
  'archive/',
  'following/',
  'music/',
  'moments/',
  'highlights/',
  'reports/',
  'search/',
]

export const DEFAULT_OLD_PAGES = {
  'news/milestones.html': 'milestones/',
  'news/watch.html': 'watch/',
  'news/hot.html': 'weibo/',
  'news/postcard.html': 'postcard/',
  'news/sources.html': 'sources/',
  'news/about.html': 'about/',
  'news/agent/index.html': 'agent/',
  'news/agent/push.html': 'agent/push/',
}

// Root-level SEO, AI protocol, verification, and compatibility files.
export const ROOT_STATIC_FILES = [
  'robots.txt',
  'llms.txt',
  'sitemap.xml',
  'c8e1e5a9b4d2471096f30812ac75be4d.txt',
  'edition.json',
]

// Public data, RSS, ICS, SEO, and Agent files hosted under news/*.
// All of these may also be overridden via --data-dir (relative to news/).
export const NEWS_DATA_FILES = [
  'news/feed.json',
  'news/checks.json',
  'news/events.json',
  'news/archive.json',
  'news/moments.json',
  'news/sources.json',
  'news/issues.json',
  'news/site-config.json',
  'news/weibo-sample.json',
  'news/music-index.json',
  'news/music-notes.json',
  'news/rss.xml',
  'news/daily.xml',
  'news/weekly.xml',
  'news/monthly.xml',
  'news/music.xml',
  'news/calendar.ics',
  'news/sitemap.xml',
  'news/llms.txt',
  'news/openapi.json',
  'news/agent/reader.txt',
  'news/agent/invites.json',
]

const NEWS_DATA_REL_SET = new Set(NEWS_DATA_FILES.map((p) => p.slice('news/'.length)))

// Runtime assets referenced via meta tags, template literals, or JS fetch
// (in addition to all HTML/CSS/JS dependencies traced automatically).
export const DECLARED_RUNTIME_FILES = [
  'news/og-cover.jpg',
  'news/icons.svg',
  'news/stickers.svg',
  'skins/themes.json',
  'pets/themes.json',
]

// Strict per-directory filename whitelist rules (non-recursive within each dir).
export const DECLARED_RUNTIME_DIR_RULES = [
  { dir: 'news/covers', pattern: /^[a-z0-9-]+\.svg$/, required: true, dataOverlay: false },
  {
    dir: 'news/prints',
    pattern: /^(?:bxc|qzz|bxc-qzz)-(?:chibi|film|gouache)\.webp$/,
    required: true,
    dataOverlay: false,
  },
  { dir: 'skins/assets', pattern: /^[a-z0-9-]+\.(?:png|webp)$/, required: true, dataOverlay: false },
  { dir: 'pets/assets', pattern: /^[a-z0-9-]+\.(?:png|webp)$/, required: true, dataOverlay: false },
  {
    dir: 'news/agent',
    pattern: /^(?:wechat|douyin|feishu|wecom)-invite\.png$/,
    required: false,
    dataOverlay: true,
  },
  {
    dir: 'news/music-snapshots',
    pattern: /^\d{4}-(?:0[1-9]|1[0-2])\.json$/,
    required: true,
    dataOverlay: true,
  },
]

export const MUSIC_DERIVED_DIR = 'news/music'

const YEAR_MONTH_RE = /^\d{4}-(?:0[1-9]|1[0-2])$/
const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

export function isValidSafeId(value) {
  return typeof value === 'string' && SAFE_ID_RE.test(value) && !value.includes('..')
}

// Strict whitelist for optional derived JSON files under news/music/:
// - catalog/index.json and catalog/{bai,qing}/YYYY-MM/<safeId>.json
// - latest.json
// - timeline/YYYY-MM.json
// - snapshots/{bai,qing}/YYYY-MM/<safeId>.json
// - diffs/YYYY-MM/<safeId>.json
export function isAllowedMusicDerivedSubpath(subpath) {
  if (typeof subpath !== 'string' || !subpath || subpath.includes('\\')) return false
  if (subpath === 'latest.json' || subpath === 'catalog/index.json') return true
  const parts = subpath.split('/')
  if (parts.some((p) => !p || p === '.' || p === '..')) return false
  if (parts.length === 2 && parts[0] === 'timeline') {
    if (!parts[1].endsWith('.json')) return false
    return YEAR_MONTH_RE.test(parts[1].slice(0, -'.json'.length))
  }
  if (parts.length === 4 && (parts[0] === 'snapshots' || parts[0] === 'catalog')) {
    const [, owner, ym, file] = parts
    if (owner !== 'bai' && owner !== 'qing') return false
    if (!YEAR_MONTH_RE.test(ym)) return false
    if (!file.endsWith('.json')) return false
    return isValidSafeId(file.slice(0, -'.json'.length))
  }
  if (parts.length === 3 && parts[0] === 'diffs') {
    const [, ym, file] = parts
    if (!YEAR_MONTH_RE.test(ym)) return false
    if (!file.endsWith('.json')) return false
    return isValidSafeId(file.slice(0, -'.json'.length))
  }
  return false
}

export function isAllowedMusicDerivedSitePath(sitePath) {
  if (typeof sitePath !== 'string' || !sitePath.startsWith('news/music/')) return false
  return isAllowedMusicDerivedSubpath(sitePath.slice('news/music/'.length))
}

export function isAllowedMusicSnapshotRelPath(relInNews) {
  return (
    typeof relInNews === 'string' &&
    /^music-snapshots\/\d{4}-(?:0[1-9]|1[0-2])\.json$/.test(relInNews)
  )
}

export function isAllowedDataOverlayPath(relInNews) {
  if (typeof relInNews !== 'string' || !relInNews || relInNews.includes('\\')) return false
  if (relInNews.startsWith('/') || relInNews.split('/').some((p) => !p || p === '.' || p === '..')) {
    return false
  }
  if (NEWS_DATA_REL_SET.has(relInNews)) return true
  if (isAllowedMusicSnapshotRelPath(relInNews)) return true
  if (/^agent\/(?:wechat|douyin|feishu|wecom)-invite\.png$/.test(relInNews)) return true
  if (relInNews.startsWith('music/')) {
    return isAllowedMusicDerivedSubpath(relInNews.slice('music/'.length))
  }
  return false
}

// Defense-in-depth denylist: none of these patterns may ever appear in dist/.
export const FORBIDDEN_SITE_PATTERNS = [
  /(?:^|\/)\.git(?:\/|$)/,
  /(?:^|\/)\.github(?:\/|$)/,
  /(?:^|\/)\.cursor(?:\/|$)/,
  /(?:^|\/)node_modules(?:\/|$)/,
  /^(?:collectors|config|docs|infra|scripts|services|src|tests)(?:\/|$)/,
  /^news\/(?:connectors|edge|docs)(?:\/|$)/,
  /^news\/documents\/designs\/(?:soft-altitude\.jpg|home-desktop\.webp|home-mobile\.webp)$/,
  /(?:^|\/)(?:package|package-lock)\.json$/,
  /(?:^|\/)\.(?:gitignore|gitattributes|DS_Store)$/,
  /\.(?:mjs|cjs|md|py|toml|ya?ml)$/i,
  /\.test\.[a-z]+$/i,
]

export function isForbiddenSitePath(sitePath) {
  if (typeof sitePath !== 'string' || !sitePath || sitePath.includes('\\')) return true
  if (sitePath.startsWith('/') || sitePath.split('/').some((p) => !p || p === '.' || p === '..')) {
    return true
  }
  return FORBIDDEN_SITE_PATTERNS.some((re) => re.test(sitePath))
}

// Top-level repository directories that must never be targeted by --out.
export const PROTECTED_REPO_DIRS = [
  '.git',
  '.github',
  '.cursor',
  'about',
  'agent',
  'archive',
  'calendar',
  'collectors',
  'config',
  'docs',
  'following',
  'highlights',
  'infra',
  'milestones',
  'moments',
  'music',
  'news',
  'pets',
  'postcard',
  'reports',
  'scripts',
  'search',
  'services',
  'skins',
  'sources',
  'src',
  'tests',
  'watch',
  'weibo',
]
