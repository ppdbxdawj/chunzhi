#!/usr/bin/env node
// Standalone static site bundler for Chunzhi (《春至》).
// Assembles a self-contained, publish-ready dist/ directory containing only
// static pages, traced runtime assets, public data/RSS/ICS/SEO files, and
// skins/pets subsites (with read-only git HEAD fallback when omitted by
// local sparse-checkout). Never mutates repository source or data files.

import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, extname, isAbsolute, join, normalize, parse, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import {
  DECLARED_RUNTIME_DIR_RULES,
  DECLARED_RUNTIME_FILES,
  DEFAULT_MODULE_DIRS,
  DEFAULT_OLD_PAGES,
  MUSIC_DERIVED_DIR,
  NEWS_DATA_FILES,
  PERMANENT_WISH,
  PROTECTED_REPO_DIRS,
  ROOT_STATIC_FILES,
  SPARSE_FALLBACK_DIRS,
  SUBSITE_HTML_ENTRYPOINTS,
  WISH_REQUIRED_PAGES,
  isAllowedDataOverlayPath,
  isAllowedMusicDerivedSitePath,
  isAllowedMusicDerivedSubpath,
  isForbiddenSitePath,
} from '../config/site-assets.mjs'

const DEFAULT_ROOT = fileURLToPath(new URL('../', import.meta.url))
const SITE_ORIGIN = 'https://chunzhi.local'
const HTML_LINK_ASSET_RELS = new Set([
  'stylesheet',
  'icon',
  'apple-touch-icon',
  'preload',
  'modulepreload',
  'manifest',
  'alternate',
  'sitemap',
])
const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'in',
  'instanceof',
  'typeof',
  'void',
  'delete',
  'new',
  'of',
  'await',
  'yield',
  'else',
  'do',
])

function toPosixPath(p) {
  return p.replace(/\\/g, '/')
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function isSubpathOrSame(parentDir, targetDir) {
  const rel = relative(parentDir, targetDir)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function isExternalOrSpecialRef(raw) {
  const trimmed = raw.trim()
  if (!trimmed) return true
  if (trimmed.startsWith('#') || trimmed.startsWith('//')) return true
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
}

function resolveLocalSitePath(rawRef, baseUrl) {
  if (typeof rawRef !== 'string') return null
  const trimmed = rawRef.trim()
  if (isExternalOrSpecialRef(trimmed)) return null
  let resolved
  try {
    resolved = new URL(trimmed, baseUrl)
  } catch {
    return null
  }
  if (resolved.origin !== SITE_ORIGIN) return null
  let pathname = decodeURIComponent(resolved.pathname)
  if (pathname.startsWith('/')) pathname = pathname.slice(1)
  if (!pathname || pathname.endsWith('/')) return null
  if (pathname.split('/').some((seg) => !seg || seg === '.' || seg === '..')) return null
  return pathname
}

function resolveBaseUrl(sitePath, baseHref = null) {
  const pageUrl = new URL('/' + sitePath, SITE_ORIGIN)
  if (!baseHref) return pageUrl
  const trimmed = baseHref.trim()
  if (!trimmed || isExternalOrSpecialRef(trimmed)) return pageUrl
  try {
    const resolved = new URL(trimmed, pageUrl)
    if (resolved.origin !== SITE_ORIGIN) return pageUrl
    return resolved
  } catch {
    return pageUrl
  }
}

function parseTagAttributes(attrText) {
  const attrs = new Map()
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  let m
  while ((m = re.exec(attrText))) {
    const name = m[1].toLowerCase()
    const value = m[2] ?? m[3] ?? m[4] ?? ''
    if (!attrs.has(name)) attrs.set(name, value)
  }
  return attrs
}

function parseSrcsetUrls(srcset) {
  const urls = []
  for (const part of srcset.split(',')) {
    const candidate = part.trim()
    if (!candidate) continue
    const url = candidate.split(/\s+/)[0]
    if (url) urls.push(url)
  }
  return urls
}

export function parseCssAssetRefs(cssText, sitePath) {
  const refs = new Set()
  const baseUrl = resolveBaseUrl(sitePath)
  const stripped = cssText.replace(/\/\*[\s\S]*?\*\//g, '')

  const importRe = /@import\s+(?:url\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s"']+))\s*\)|"([^"]+)"|'([^']+)')/gi
  let m
  while ((m = importRe.exec(stripped))) {
    const raw = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? ''
    const resolved = resolveLocalSitePath(raw, baseUrl)
    if (resolved) refs.add(resolved)
  }

  const urlRe = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s"']+))\s*\)/gi
  while ((m = urlRe.exec(stripped))) {
    const raw = m[1] ?? m[2] ?? m[3] ?? ''
    const resolved = resolveLocalSitePath(raw, baseUrl)
    if (resolved) refs.add(resolved)
  }

  return [...refs].sort()
}

export function parseHtmlAssetRefs(htmlText, sitePath) {
  const refs = new Set()
  const withoutComments = htmlText.replace(/<!--[\s\S]*?-->/g, '')
  const inlineStyles = []

  // Strip <script> bodies (keep open tag so src="..." is parsed) and collect <style> bodies.
  const sanitized = withoutComments
    .replace(/<script\b([^>]*)>[\s\S]*?<\/script\s*>/gi, '<script$1></script>')
    .replace(/<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi, (_full, attrs, body) => {
      if (body && body.trim()) inlineStyles.push(body)
      return `<style${attrs}></style>`
    })

  // Discover <base href="..."> first (without treating <base> itself as an asset).
  let baseHref = null
  const baseMatch = sanitized.match(/<base\b([^>]*)>/i)
  if (baseMatch) {
    const baseAttrs = parseTagAttributes(baseMatch[1])
    if (baseAttrs.has('href')) baseHref = baseAttrs.get('href')
  }
  const baseUrl = resolveBaseUrl(sitePath, baseHref)

  const addRef = (raw) => {
    const resolved = resolveLocalSitePath(raw, baseUrl)
    if (resolved) refs.add(resolved)
  }

  const tagRe = /<(script|link|img|source|use)\b([^>]*)>/gi
  let m
  while ((m = tagRe.exec(sanitized))) {
    const tag = m[1].toLowerCase()
    const attrs = parseTagAttributes(m[2])
    if (tag === 'script') {
      if (attrs.has('src')) addRef(attrs.get('src'))
    } else if (tag === 'link') {
      const relTokens = (attrs.get('rel') || '')
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean)
      if (attrs.has('href') && relTokens.some((tok) => HTML_LINK_ASSET_RELS.has(tok))) {
        addRef(attrs.get('href'))
      }
    } else if (tag === 'img' || tag === 'source') {
      if (attrs.has('src')) addRef(attrs.get('src'))
      if (attrs.has('srcset')) {
        for (const u of parseSrcsetUrls(attrs.get('srcset'))) addRef(u)
      }
    } else if (tag === 'use') {
      if (attrs.has('href')) addRef(attrs.get('href'))
      if (attrs.has('xlink:href')) addRef(attrs.get('xlink:href'))
    }
  }

  for (const styleBody of inlineStyles) {
    const cssUrlBase = baseUrl
    const stripped = styleBody.replace(/\/\*[\s\S]*?\*\//g, '')
    const urlRe = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s"']+))\s*\)/gi
    let um
    while ((um = urlRe.exec(stripped))) {
      const raw = um[1] ?? um[2] ?? um[3] ?? ''
      const resolved = resolveLocalSitePath(raw, cssUrlBase)
      if (resolved) refs.add(resolved)
    }
  }

  return [...refs].sort()
}

function unescapeJsString(raw) {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (ch !== '\\' || i + 1 >= raw.length) {
      out += ch
      continue
    }
    const next = raw[++i]
    if (next === 'n') out += '\n'
    else if (next === 'r') out += '\r'
    else if (next === 't') out += '\t'
    else if (next === '\\' || next === '\'' || next === '"' || next === '`') out += next
    else out += next
  }
  return out
}

function tokenizeJs(code) {
  const tokens = []
  const len = code.length
  let i = 0

  const canStartRegex = () => {
    if (!tokens.length) return true
    const prev = tokens[tokens.length - 1]
    if (prev.type === 'ident') return REGEX_PRECEDING_KEYWORDS.has(prev.value)
    if (prev.type === 'string' || prev.type === 'template' || prev.type === 'number' || prev.type === 'regex') {
      return false
    }
    if (prev.type === 'punct') {
      return prev.value !== ')' && prev.value !== ']' && prev.value !== '++' && prev.value !== '--'
    }
    return true
  }

  while (i < len) {
    const ch = code[i]

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v') {
      i++
      continue
    }

    // Comments or regex or division
    if (ch === '/') {
      const next = code[i + 1]
      if (next === '/') {
        i += 2
        while (i < len && code[i] !== '\n' && code[i] !== '\r') i++
        continue
      }
      if (next === '*') {
        i += 2
        while (i < len && !(code[i] === '*' && code[i + 1] === '/')) i++
        i = Math.min(len, i + 2)
        continue
      }
      if (canStartRegex()) {
        let j = i + 1
        let inClass = false
        let closed = false
        while (j < len) {
          const c = code[j]
          if (c === '\n' || c === '\r') break
          if (c === '\\') {
            j += 2
            continue
          }
          if (c === '[') inClass = true
          else if (c === ']') inClass = false
          else if (c === '/' && !inClass) {
            j++
            while (j < len && /[a-zA-Z]/.test(code[j])) j++
            closed = true
            break
          }
          j++
        }
        if (closed) {
          tokens.push({ type: 'regex', value: code.slice(i, j) })
          i = j
          continue
        }
      }
      tokens.push({ type: 'punct', value: '/' })
      i++
      continue
    }

    // Single or double quoted string
    if (ch === '\'' || ch === '"') {
      const quote = ch
      let j = i + 1
      while (j < len && code[j] !== quote) {
        if (code[j] === '\\') j += 2
        else j++
      }
      const raw = code.slice(i + 1, j)
      tokens.push({ type: 'string', value: unescapeJsString(raw) })
      i = Math.min(len, j + 1)
      continue
    }

    // Template literal (preserve static-only template value; handle nested ${...} cleanly)
    if (ch === '`') {
      let j = i + 1
      let hasExpr = false
      let depth = 0
      while (j < len) {
        const c = code[j]
        if (c === '\\') {
          j += 2
          continue
        }
        if (depth === 0) {
          if (c === '`') {
            j++
            break
          }
          if (c === '$' && code[j + 1] === '{') {
            hasExpr = true
            depth = 1
            j += 2
            continue
          }
        } else {
          if (c === '{') depth++
          else if (c === '}') depth--
          else if (c === '\'' || c === '"') {
            const q = c
            j++
            while (j < len && code[j] !== q) {
              if (code[j] === '\\') j += 2
              else j++
            }
          }
        }
        j++
      }
      const raw = code.slice(i + 1, Math.max(i + 1, j - 1))
      tokens.push({
        type: 'template',
        static: !hasExpr,
        value: hasExpr ? '' : unescapeJsString(raw),
      })
      i = j
      continue
    }

    // Identifier / keyword
    if (/[a-zA-Z_$]/.test(ch)) {
      let j = i + 1
      while (j < len && /[a-zA-Z0-9_$]/.test(code[j])) j++
      tokens.push({ type: 'ident', value: code.slice(i, j) })
      i = j
      continue
    }

    // Number
    if (/[0-9]/.test(ch)) {
      let j = i + 1
      while (j < len && /[0-9a-fA-FxXoObBn._eE+-]/.test(code[j])) {
        if ((code[j] === '+' || code[j] === '-') && code[j - 1] !== 'e' && code[j - 1] !== 'E') break
        j++
      }
      tokens.push({ type: 'number', value: code.slice(i, j) })
      i = j
      continue
    }

    // Multi-char punctuation we care about
    if ((ch === '+' && code[i + 1] === '+') || (ch === '-' && code[i + 1] === '-')) {
      tokens.push({ type: 'punct', value: code.slice(i, i + 2) })
      i += 2
      continue
    }

    tokens.push({ type: 'punct', value: ch })
    i++
  }

  return tokens
}

function tokenStringValue(tok) {
  if (!tok) return null
  if (tok.type === 'string') return tok.value
  if (tok.type === 'template' && tok.static) return tok.value
  return null
}

function isPropertyAccess(tokens, idx) {
  return idx > 0 && tokens[idx - 1].type === 'punct' && tokens[idx - 1].value === '.'
}

function isImportMetaUrl(tokens, idx) {
  return (
    tokens[idx]?.type === 'ident' &&
    tokens[idx].value === 'import' &&
    tokens[idx + 1]?.type === 'punct' &&
    tokens[idx + 1].value === '.' &&
    tokens[idx + 2]?.type === 'ident' &&
    tokens[idx + 2].value === 'meta' &&
    tokens[idx + 3]?.type === 'punct' &&
    tokens[idx + 3].value === '.' &&
    tokens[idx + 4]?.type === 'ident' &&
    tokens[idx + 4].value === 'url'
  )
}

export function parseJsAssetRefs(jsText, sitePath) {
  const refs = new Set()
  const baseUrl = resolveBaseUrl(sitePath)
  const tokens = tokenizeJs(jsText)

  const addSpec = (spec) => {
    if (!spec) return
    const trimmed = spec.trim()
    // Only trace local relative/root-relative URLs (ignore bare package specifiers or directory-only URLs).
    if (!trimmed.startsWith('./') && !trimmed.startsWith('../') && !trimmed.startsWith('/')) return
    const resolved = resolveLocalSitePath(trimmed, baseUrl)
    if (resolved) refs.add(resolved)
  }

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]
    if (tok.type !== 'ident') continue

    // 1. import ... (side-effect import, dynamic import(), or static import ... from '...')
    if (tok.value === 'import' && !isPropertyAccess(tokens, i)) {
      const next = tokens[i + 1]
      if (!next) continue
      // import.meta -> skip here (handled under new URL)
      if (next.type === 'punct' && next.value === '.') continue
      // Side-effect import: import './foo.js'
      const sideSpec = tokenStringValue(next)
      if (sideSpec != null) {
        addSpec(sideSpec)
        continue
      }
      // Dynamic import: import('./foo.js')
      if (next.type === 'punct' && next.value === '(') {
        const argSpec = tokenStringValue(tokens[i + 2])
        if (argSpec != null) addSpec(argSpec)
        continue
      }
      // Static import clause: import ... from './foo.js'
      let j = i + 1
      let braceDepth = 0
      while (j < tokens.length) {
        const t = tokens[j]
        if (t.type === 'punct' && t.value === '{') braceDepth++
        else if (t.type === 'punct' && t.value === '}') braceDepth = Math.max(0, braceDepth - 1)
        else if (braceDepth === 0 && t.type === 'punct' && t.value === ';') break
        else if (braceDepth === 0 && t.type === 'ident' && t.value === 'from') {
          const fromSpec = tokenStringValue(tokens[j + 1])
          if (fromSpec != null) addSpec(fromSpec)
          break
        }
        j++
      }
      continue
    }

    // 2. Re-exports: export * from './foo.js' or export { a } from './foo.js'
    if (tok.value === 'export' && !isPropertyAccess(tokens, i)) {
      const next = tokens[i + 1]
      if (!next) continue
      if (next.type === 'punct' && (next.value === '*' || next.value === '{')) {
        let j = i + 1
        let braceDepth = 0
        while (j < tokens.length) {
          const t = tokens[j]
          if (t.type === 'punct' && t.value === '{') braceDepth++
          else if (t.type === 'punct' && t.value === '}') braceDepth = Math.max(0, braceDepth - 1)
          else if (braceDepth === 0 && t.type === 'punct' && t.value === ';') break
          else if (braceDepth === 0 && t.type === 'ident' && t.value === 'from') {
            const fromSpec = tokenStringValue(tokens[j + 1])
            if (fromSpec != null) addSpec(fromSpec)
            break
          }
          // Stop if export isn't a re-export (e.g., export { a } followed by another statement)
          if (
            braceDepth === 0 &&
            j > i + 1 &&
            t.type === 'ident' &&
            t.value !== 'as' &&
            t.value !== 'from' &&
            tokens[j - 1]?.value !== 'as'
          ) {
            break
          }
          j++
        }
      }
      continue
    }

    // 3. new URL('./asset.webp', import.meta.url)
    if (
      tok.value === 'new' &&
      !isPropertyAccess(tokens, i) &&
      tokens[i + 1]?.type === 'ident' &&
      tokens[i + 1].value === 'URL' &&
      tokens[i + 2]?.type === 'punct' &&
      tokens[i + 2].value === '('
    ) {
      const firstArg = tokenStringValue(tokens[i + 3])
      if (
        firstArg != null &&
        tokens[i + 4]?.type === 'punct' &&
        tokens[i + 4].value === ',' &&
        isImportMetaUrl(tokens, i + 5)
      ) {
        addSpec(firstArg)
      }
    }
  }

  return [...refs].sort()
}

function execGitBuffer(args, cwd) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn('git', ['-c', 'core.quotepath=false', ...args], {
      cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const outChunks = []
    const errChunks = []
    child.stdout.on('data', (chunk) => outChunks.push(chunk))
    child.stderr.on('data', (chunk) => errChunks.push(chunk))
    child.on('error', rejectPromise)
    child.on('close', (code) => {
      if (code === 0) {
        resolvePromise(Buffer.concat(outChunks))
      } else {
        const stderr = Buffer.concat(errChunks).toString('utf8').trim()
        const err = new Error(`git ${args.join(' ')} exited with code ${code}${stderr ? `: ${stderr}` : ''}`)
        err.code = code
        rejectPromise(err)
      }
    })
  })
}

function splitNullStrings(buf) {
  if (!buf.length) return []
  return buf
    .toString('utf8')
    .split('\0')
    .filter((entry) => entry.length > 0)
}

async function statOrNull(filePath) {
  try {
    return await lstat(filePath)
  } catch (err) {
    if (err?.code === 'ENOENT') return null
    throw err
  }
}

async function resolveSparseDirs(rootDir) {
  const result = new Map()
  for (const dir of SPARSE_FALLBACK_DIRS) {
    const absDir = join(rootDir, dir)
    const st = await statOrNull(absDir)
    if (st) {
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw new Error(`源目录 ${dir}/ 不是普通目录，拒绝打包`)
      }
      result.set(dir, { mode: 'disk', files: null })
      continue
    }

    // Whole directory is absent on disk: allow read-only git HEAD fallback ONLY when
    // verified as a clean git sparse-checkout exclusion (skip-worktree on all HEAD entries,
    // zero staged/unstaged deletions in git status).
    let headFiles
    let lsFilesRaw
    let statusRaw
    try {
      const [treeBuf, lsBuf, statusBuf] = await Promise.all([
        execGitBuffer(['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', dir], rootDir),
        execGitBuffer(['ls-files', '-v', '-z', '--', dir], rootDir),
        execGitBuffer(['status', '--porcelain', '-z', '--', dir], rootDir),
      ])
      headFiles = splitNullStrings(treeBuf).map(toPosixPath)
      lsFilesRaw = splitNullStrings(lsBuf)
      statusRaw = statusBuf
    } catch (err) {
      throw new Error(
        `目录 ${dir}/ 不存在于工作树且无法验证 git sparse-checkout 状态（${err.message}）`,
      )
    }

    if (!headFiles.length) {
      throw new Error(`目录 ${dir}/ 在工作树与 git HEAD 中均不存在`)
    }
    if (statusRaw.length > 0) {
      throw new Error(
        `目录 ${dir}/ 存在未提交的删除或变更（git status 非空），拒绝回退到 git HEAD`,
      )
    }

    const skipWorktreeSet = new Set()
    for (const record of lsFilesRaw) {
      if (record.length >= 3 && record[0] === 'S' && record[1] === ' ') {
        skipWorktreeSet.add(toPosixPath(record.slice(2)))
      }
    }
    const missingSkip = headFiles.filter((f) => !skipWorktreeSet.has(f))
    if (missingSkip.length) {
      throw new Error(
        `目录 ${dir}/ 缺失于工作树且并非完整的 sparse-checkout skip-worktree 排除（示例：${missingSkip[0]}）`,
      )
    }

    result.set(dir, { mode: 'git-head', files: new Set(headFiles) })
  }
  return result
}

async function loadRoutesTable(rootDir) {
  const routesPath = join(rootDir, 'news', 'routes.js')
  const st = await statOrNull(routesPath)
  if (!st || !st.isFile()) {
    return {
      modules: Object.fromEntries(DEFAULT_MODULE_DIRS.map((d) => [d, d || 'home'])),
      oldPages: { ...DEFAULT_OLD_PAGES },
    }
  }
  const mod = await import(pathToFileURL(routesPath).href)
  if (!mod?.modules || !mod?.oldPages) {
    throw new Error('news/routes.js 缺少 modules 或 oldPages 导出')
  }
  return { modules: mod.modules, oldPages: mod.oldPages }
}

function deriveHtmlEntrypoints(routes) {
  const modulePages = Object.keys(routes.modules).map((dir) => `${dir}index.html`)
  const independentPages = Object.values(routes.oldPages).map((dir) => `${dir}index.html`)
  const legacyRedirectPages = ['news/index.html', ...Object.keys(routes.oldPages)]
  const subsitePages = [...SUBSITE_HTML_ENTRYPOINTS]
  const all = [
    ...new Set([...modulePages, ...independentPages, ...legacyRedirectPages, ...subsitePages]),
  ].sort()
  return { modulePages, independentPages, legacyRedirectPages, subsitePages, all }
}

async function walkRealFiles(baseDir, relPrefix = '') {
  const out = []
  const entries = await readdir(baseDir, { withFileTypes: true })
  entries.sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    const absPath = join(baseDir, entry.name)
    const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
    const st = await lstat(absPath)
    if (st.isSymbolicLink()) {
      throw new Error(`发现符号链接，拒绝处理：${relPath}`)
    }
    if (st.isDirectory()) {
      out.push(...(await walkRealFiles(absPath, relPath)))
    } else if (st.isFile()) {
      out.push({ relPath: toPosixPath(relPath), absPath })
    } else {
      throw new Error(`发现不支持的文件类型：${relPath}`)
    }
  }
  return out
}

async function loadDataOverlay(dataDir) {
  const overlay = new Map()
  if (!dataDir) return overlay
  const absDataDir = resolve(dataDir)
  const st = await statOrNull(absDataDir)
  if (!st || st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`--data-dir 不存在或不是普通目录：${absDataDir}`)
  }
  const files = await walkRealFiles(absDataDir)
  for (const { relPath, absPath } of files) {
    if (!isAllowedDataOverlayPath(relPath)) {
      throw new Error(`--data-dir 包含未列入数据白名单的文件：${relPath}`)
    }
    overlay.set(`news/${relPath}`, { source: 'data-dir', absPath })
  }
  return overlay
}

function getAllowedTopLevelNames(routes) {
  const names = new Set(['news', ...SPARSE_FALLBACK_DIRS, ...ROOT_STATIC_FILES])
  for (const dir of Object.keys(routes.modules)) {
    if (!dir) names.add('index.html')
    else names.add(dir.split('/')[0])
  }
  for (const dir of Object.values(routes.oldPages)) {
    if (dir) names.add(dir.split('/')[0])
  }
  return names
}

export async function validateOutDir(outDir, rootDir, { dataDir = null, routes = null } = {}) {
  if (!outDir || typeof outDir !== 'string') {
    throw new Error('--out 必须为非空目录路径')
  }
  const absRoot = resolve(rootDir)
  const absOut = resolve(absRoot, outDir)
  const parsedOut = parse(absOut)

  if (absOut === parsedOut.root) {
    throw new Error(`拒绝使用文件系统根目录作为 --out：${absOut}`)
  }
  if (absOut === resolve(homedir()) || absOut === resolve(tmpdir())) {
    throw new Error(`拒绝使用用户主目录或系统临时根目录作为 --out：${absOut}`)
  }
  if (absOut === absRoot) {
    throw new Error(`拒绝使用仓库根目录作为 --out：${absOut}`)
  }
  if (isSubpathOrSame(absOut, absRoot)) {
    throw new Error(`拒绝使用仓库祖先目录作为 --out：${absOut}`)
  }

  for (const protectedName of PROTECTED_REPO_DIRS) {
    const protectedAbs = join(absRoot, protectedName)
    if (isSubpathOrSame(protectedAbs, absOut)) {
      throw new Error(`拒绝覆盖仓库受保护目录 ${protectedName}/：${absOut}`)
    }
  }

  if (dataDir) {
    const absData = resolve(dataDir)
    if (isSubpathOrSame(absData, absOut) || isSubpathOrSame(absOut, absData)) {
      throw new Error(`--out 与 --data-dir 路径重叠：${absOut} <-> ${absData}`)
    }
  }

  const st = await statOrNull(absOut)
  if (st) {
    if (st.isSymbolicLink()) {
      throw new Error(`拒绝写入符号链接目标 --out：${absOut}`)
    }
    if (!st.isDirectory()) {
      throw new Error(`--out 已存在且不是目录：${absOut}`)
    }
    const entries = await readdir(absOut)
    if (entries.length > 0) {
      const activeRoutes = routes || (await loadRoutesTable(absRoot))
      const allowedTop = getAllowedTopLevelNames(activeRoutes)
      for (const name of entries) {
        if (!allowedTop.has(name)) {
          throw new Error(
            `--out 包含未知外部条目 "${name}"，疑似非春至静态产物目录，已中止以避免误删：${absOut}`,
          )
        }
      }
      const existingFiles = await walkRealFiles(absOut)
      for (const { relPath } of existingFiles) {
        if (isForbiddenSitePath(relPath)) {
          throw new Error(
            `--out 包含受禁文件 "${relPath}"，疑似非独立静态产物目录，已中止：${absOut}`,
          )
        }
      }
    }
  }

  return absOut
}

async function listDirFilesFromSource(dir, rootDir, sparseDirs, dataOverlay, { recursive = false } = {}) {
  const found = new Set()
  const topDir = dir.split('/')[0]
  const sparseInfo = sparseDirs.get(topDir)

  if (sparseInfo?.mode === 'git-head') {
    const prefix = dir + '/'
    for (const f of sparseInfo.files) {
      if (!f.startsWith(prefix)) continue
      const rest = f.slice(prefix.length)
      if (!recursive && rest.includes('/')) continue
      found.add(f)
    }
  } else {
    const absDir = join(rootDir, dir)
    const st = await statOrNull(absDir)
    if (st) {
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw new Error(`目录 ${dir}/ 不是普通目录`)
      }
      if (recursive) {
        const files = await walkRealFiles(absDir)
        for (const { relPath } of files) found.add(`${dir}/${relPath}`)
      } else {
        const entries = await readdir(absDir, { withFileTypes: true })
        for (const entry of entries) {
          const entryAbs = join(absDir, entry.name)
          const est = await lstat(entryAbs)
          if (est.isSymbolicLink()) {
            throw new Error(`发现符号链接：${dir}/${entry.name}`)
          }
          if (est.isFile()) found.add(`${dir}/${entry.name}`)
        }
      }
    }
  }

  const prefix = dir + '/'
  for (const key of dataOverlay.keys()) {
    if (!key.startsWith(prefix)) continue
    const rest = key.slice(prefix.length)
    if (!recursive && rest.includes('/')) continue
    found.add(key)
  }

  return [...found].sort()
}

export async function planSiteManifest({ rootDir = DEFAULT_ROOT, dataDir = null } = {}) {
  const absRoot = resolve(rootDir)
  const routes = await loadRoutesTable(absRoot)
  const htmlEntrypoints = deriveHtmlEntrypoints(routes)
  const sparseDirs = await resolveSparseDirs(absRoot)
  const dataOverlay = await loadDataOverlay(dataDir)

  const bytesCache = new Map()

  async function readSiteFile(sitePath, referrer = 'manifest') {
    if (isForbiddenSitePath(sitePath)) {
      throw new Error(`禁止将非公开文件打入静态站：${sitePath}（引用来源：${referrer}）`)
    }
    if (bytesCache.has(sitePath)) return bytesCache.get(sitePath)

    let record
    if (dataOverlay.has(sitePath)) {
      const { absPath } = dataOverlay.get(sitePath)
      const bytes = await readFile(absPath)
      record = { source: 'data-dir', bytes, hash: sha256(bytes) }
    } else {
      const topDir = sitePath.split('/')[0]
      const sparseInfo = sparseDirs.get(topDir)
      if (sparseInfo?.mode === 'git-head') {
        if (!sparseInfo.files.has(sitePath)) {
          throw new Error(`缺失文件（git HEAD）：${sitePath}（引用来源：${referrer}）`)
        }
        const bytes = await execGitBuffer(['cat-file', 'blob', `HEAD:${sitePath}`], absRoot)
        record = { source: 'git-head', bytes, hash: sha256(bytes) }
      } else {
        const absPath = join(absRoot, sitePath)
        const st = await statOrNull(absPath)
        if (!st) {
          throw new Error(`缺失文件：${sitePath}（引用来源：${referrer}）`)
        }
        if (st.isSymbolicLink() || !st.isFile()) {
          throw new Error(`非普通文件，拒绝打包：${sitePath}（引用来源：${referrer}）`)
        }
        const bytes = await readFile(absPath)
        record = { source: 'disk', bytes, hash: sha256(bytes) }
      }
    }

    bytesCache.set(sitePath, record)
    return record
  }

  const queue = []
  const queued = new Map() // sitePath -> first referrer

  function enqueue(sitePath, referrer) {
    const clean = toPosixPath(normalize(sitePath)).replace(/^\.\//, '')
    if (isForbiddenSitePath(clean)) {
      throw new Error(`发现受禁路径：${clean}（引用来源：${referrer}）`)
    }
    if (!queued.has(clean)) {
      queued.set(clean, referrer)
      queue.push(clean)
    }
  }

  // 1. All 29 HTML entrypoints
  for (const page of htmlEntrypoints.all) enqueue(page, 'html-entrypoint')

  // 2. Root static files, news public data/RSS/ICS/SEO files, declared runtime files
  for (const f of ROOT_STATIC_FILES) enqueue(f, 'root-static')
  for (const f of NEWS_DATA_FILES) enqueue(f, 'news-data')
  for (const f of DECLARED_RUNTIME_FILES) enqueue(f, 'declared-runtime')

  // 3. Declared runtime directory rules (strict filename patterns)
  for (const rule of DECLARED_RUNTIME_DIR_RULES) {
    const candidates = await listDirFilesFromSource(rule.dir, absRoot, sparseDirs, dataOverlay, {
      recursive: false,
    })
    const matched = candidates.filter((full) => rule.pattern.test(full.slice(rule.dir.length + 1)))
    if (rule.required && matched.length === 0) {
      throw new Error(`声明资源目录 ${rule.dir}/ 未匹配到任何白名单文件`)
    }
    for (const f of matched) enqueue(f, `dir-rule:${rule.dir}`)
  }

  // 4. Optional layered music derived projections under news/music/ (strict whitelist; absent dir is OK)
  const musicDerivedCandidates = await listDirFilesFromSource(
    MUSIC_DERIVED_DIR,
    absRoot,
    sparseDirs,
    dataOverlay,
    { recursive: true },
  )
  for (const f of musicDerivedCandidates) {
    const subpath = f.slice(MUSIC_DERIVED_DIR.length + 1)
    if (isAllowedMusicDerivedSubpath(subpath)) {
      enqueue(f, 'music-derived')
    }
  }

  // 5. BFS trace HTML -> CSS -> JS -> local static assets
  const manifest = new Map()
  while (queue.length > 0) {
    const sitePath = queue.shift()
    if (manifest.has(sitePath)) continue
    const referrer = queued.get(sitePath) || 'manifest'
    const record = await readSiteFile(sitePath, referrer)
    manifest.set(sitePath, record)

    const ext = extname(sitePath).toLowerCase()
    if (ext === '.html') {
      const refs = parseHtmlAssetRefs(record.bytes.toString('utf8'), sitePath)
      for (const ref of refs) enqueue(ref, sitePath)
    } else if (ext === '.css') {
      const refs = parseCssAssetRefs(record.bytes.toString('utf8'), sitePath)
      for (const ref of refs) enqueue(ref, sitePath)
    } else if (ext === '.js') {
      const refs = parseJsAssetRefs(record.bytes.toString('utf8'), sitePath)
      for (const ref of refs) enqueue(ref, sitePath)
    }
  }

  // 6. When --data-dir overrides music-index.json or music-notes.json, derive dist/edition.json
  // in memory so legacy compatibility stays consistent without touching repo edition.json.
  if (dataOverlay.has('news/music-index.json') || dataOverlay.has('news/music-notes.json')) {
    const musicCorePath = join(absRoot, 'news', 'music-core.js')
    const st = await statOrNull(musicCorePath)
    if (st?.isFile()) {
      const { deriveLegacyEdition } = await import(pathToFileURL(musicCorePath).href)
      const indexDoc = JSON.parse(manifest.get('news/music-index.json').bytes.toString('utf8'))
      const notesDoc = JSON.parse(manifest.get('news/music-notes.json').bytes.toString('utf8'))
      const derivedBytes = Buffer.from(
        JSON.stringify(deriveLegacyEdition(indexDoc, notesDoc)) + '\n',
        'utf8',
      )
      manifest.set('edition.json', {
        source: 'derived-memory',
        bytes: derivedBytes,
        hash: sha256(derivedBytes),
      })
    }
  }

  // Sort deterministically by sitePath
  const sortedManifest = new Map([...manifest.entries()].sort(([a], [b]) => a.localeCompare(b)))

  const sparseFallbackUsed = []
  for (const [dir, info] of sparseDirs.entries()) {
    if (info.mode === 'git-head') sparseFallbackUsed.push(dir)
  }

  return {
    rootDir: absRoot,
    routes,
    htmlEntrypoints,
    manifest: sortedManifest,
    sparseFallbackUsed,
    dataOverlayCount: dataOverlay.size,
  }
}

function assertLegacyRedirectShell(sitePath, html) {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '')
  if (/http-equiv\s*=\s*["']?refresh/i.test(withoutComments)) {
    throw new Error(`旧链接跳转壳不得包含 meta refresh：${sitePath}`)
  }
  const scriptSrcs = []
  const scriptRe = /<script\b([^>]*)>/gi
  let m
  while ((m = scriptRe.exec(withoutComments))) {
    const attrs = parseTagAttributes(m[1])
    if (attrs.has('src')) scriptSrcs.push(attrs.get('src'))
  }
  if (!scriptSrcs.length || !scriptSrcs.every((src) => /(?:^|\/)redirect\.js(?:[?#].*)?$/.test(src))) {
    throw new Error(`旧链接跳转壳必须仅加载 redirect.js：${sitePath}（实际：${scriptSrcs.join(', ') || '无'}）`)
  }
  if (scriptSrcs.some((src) => /front\.js/i.test(src))) {
    throw new Error(`旧链接跳转壳不得加载 front.js：${sitePath}`)
  }
  const noscriptMatch = withoutComments.match(/<noscript\b[^>]*>([\s\S]*?)<\/noscript\s*>/i)
  if (!noscriptMatch || !noscriptMatch[1].trim()) {
    throw new Error(`旧链接跳转壳缺少 <noscript> 提示：${sitePath}`)
  }
  if (!/<a\b[^>]*\bhref\s*=\s*["'][^"']+["']/i.test(withoutComments)) {
    throw new Error(`旧链接跳转壳缺少手动 <a href> 跳转链接：${sitePath}`)
  }
}

export async function verifySiteIntegrity(siteDir, { routes = null, expectedManifest = null } = {}) {
  const absSite = resolve(siteDir)
  const st = await statOrNull(absSite)
  if (!st || st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`静态站产物目录不存在或不是普通目录：${absSite}`)
  }

  const actualFiles = await walkRealFiles(absSite)
  const actualMap = new Map(actualFiles.map((f) => [f.relPath, f.absPath]))

  // 1. Zero forbidden files anywhere in dist/
  for (const relPath of actualMap.keys()) {
    if (isForbiddenSitePath(relPath)) {
      throw new Error(`产物目录包含禁止发布的文件：${relPath}`)
    }
    if (relPath.startsWith('news/music/') && !isAllowedMusicDerivedSitePath(relPath)) {
      throw new Error(`产物目录 news/music/ 包含未列入白名单的文件：${relPath}`)
    }
  }

  // 2. Exact 1-to-1 file set + SHA-256 check when expectedManifest is supplied
  if (expectedManifest) {
    const missing = []
    const unexpected = []
    const modified = []
    for (const key of expectedManifest.keys()) {
      if (!actualMap.has(key)) missing.push(key)
    }
    for (const key of actualMap.keys()) {
      if (!expectedManifest.has(key)) unexpected.push(key)
    }
    if (missing.length || unexpected.length) {
      const parts = []
      if (missing.length) parts.push(`缺失 ${missing.length} 项（如 ${missing.slice(0, 5).join(', ')}）`)
      if (unexpected.length) parts.push(`多余 ${unexpected.length} 项（如 ${unexpected.slice(0, 5).join(', ')}）`)
      throw new Error(`产物目录与预期清单不一致：${parts.join('；')}`)
    }
    for (const [key, expected] of expectedManifest.entries()) {
      const actualBytes = await readFile(actualMap.get(key))
      if (sha256(actualBytes) !== expected.hash) {
        modified.push(key)
      }
    }
    if (modified.length) {
      throw new Error(
        `产物文件内容与预期校验和不一致（${modified.length} 项，如 ${modified.slice(0, 5).join(', ')}）`,
      )
    }
  }

  // 3. Verify all 29 HTML entrypoints
  const activeRoutes = routes || {
    modules: Object.fromEntries(DEFAULT_MODULE_DIRS.map((d) => [d, d || 'home'])),
    oldPages: { ...DEFAULT_OLD_PAGES },
  }
  const entrypoints = deriveHtmlEntrypoints(activeRoutes)
  for (const page of entrypoints.all) {
    if (!actualMap.has(page)) {
      throw new Error(`产物目录缺少必需 HTML 入口页：${page}`)
    }
  }

  // 4. Verify permanent wish on required pages
  for (const page of WISH_REQUIRED_PAGES) {
    const html = await readFile(actualMap.get(page), 'utf8')
    if (!html.includes(PERMANENT_WISH)) {
      throw new Error(`页面 ${page} 缺少永久保留祝福句：${PERMANENT_WISH}`)
    }
  }

  // 5. Verify all 9 legacy redirect shells
  for (const shell of entrypoints.legacyRedirectPages) {
    const html = await readFile(actualMap.get(shell), 'utf8')
    assertLegacyRedirectShell(shell, html)
  }

  // 6. Verify every HTML / CSS / JS local asset reference resolves inside dist/
  for (const [relPath, absPath] of actualMap.entries()) {
    const ext = extname(relPath).toLowerCase()
    if (ext === '.html') {
      const text = await readFile(absPath, 'utf8')
      for (const ref of parseHtmlAssetRefs(text, relPath)) {
        if (!actualMap.has(ref)) {
          throw new Error(`HTML 本地资源断链：${relPath} -> ${ref}`)
        }
      }
    } else if (ext === '.css') {
      const text = await readFile(absPath, 'utf8')
      for (const ref of parseCssAssetRefs(text, relPath)) {
        if (!actualMap.has(ref)) {
          throw new Error(`CSS 本地资源断链：${relPath} -> ${ref}`)
        }
      }
    } else if (ext === '.js') {
      const text = await readFile(absPath, 'utf8')
      for (const ref of parseJsAssetRefs(text, relPath)) {
        if (!actualMap.has(ref)) {
          throw new Error(`JS 本地模块/资源断链：${relPath} -> ${ref}`)
        }
      }
    } else if (ext === '.json') {
      const text = await readFile(absPath, 'utf8')
      try {
        JSON.parse(text)
      } catch (err) {
        throw new Error(`JSON 文件解析失败：${relPath}（${err.message}）`)
      }
    }
  }

  // 7. Verify data cross-references (music-index -> music-snapshots, music/latest -> derived files, skins/pets themes)
  if (actualMap.has('news/music-index.json')) {
    const musicIndex = JSON.parse(await readFile(actualMap.get('news/music-index.json'), 'utf8'))
    const snapFiles = new Set()
    for (const pl of Object.values(musicIndex.playlists || {})) {
      if (pl?.baselineFile) snapFiles.add(`news/${pl.baselineFile}`)
    }
    for (const snap of musicIndex.snapshots || []) {
      if (snap?.snapshotFile) snapFiles.add(`news/${snap.snapshotFile}`)
    }
    for (const sf of snapFiles) {
      if (!actualMap.has(sf)) {
        throw new Error(`music-index.json 引用的快照文件缺失于产物：${sf}`)
      }
    }
  }

  if (actualMap.has('news/music/latest.json')) {
    const latest = JSON.parse(await readFile(actualMap.get('news/music/latest.json'), 'utf8'))
    if (latest?.schema !== 2 || !Array.isArray(latest.snapshots)) {
      throw new Error('news/music/latest.json 结构不合法（需 schema === 2 且含 snapshots 数组）')
    }
    for (const snap of latest.snapshots) {
      for (const key of ['timelinePath', 'snapshotPath', 'diffPath']) {
        if (snap?.[key]) {
          const target = `news/${snap[key]}`
          if (!actualMap.has(target)) {
            throw new Error(`news/music/latest.json 引用的派生文件缺失：${target}`)
          }
        }
      }
    }
  }

  for (const subsite of SPARSE_FALLBACK_DIRS) {
    const themesPath = `${subsite}/themes.json`
    if (!actualMap.has(themesPath)) {
      throw new Error(`子站缺少主题清单：${themesPath}`)
    }
    const themesDoc = JSON.parse(await readFile(actualMap.get(themesPath), 'utf8'))
    const assetMatches = JSON.stringify(themesDoc).match(/assets\/[a-z0-9-]+\.(?:png|webp)/g) || []
    for (const relAsset of new Set(assetMatches)) {
      const target = `${subsite}/${relAsset}`
      if (!actualMap.has(target)) {
        throw new Error(`${themesPath} 引用的子站图片缺失：${target}`)
      }
    }
  }

  let totalBytes = 0
  for (const absPath of actualMap.values()) {
    const fst = await lstat(absPath)
    totalBytes += fst.size
  }

  return {
    fileCount: actualMap.size,
    totalBytes,
    htmlCount: entrypoints.all.length,
  }
}

export async function buildSite({ rootDir = DEFAULT_ROOT, outDir = 'dist', dataDir = null } = {}) {
  const absRoot = resolve(rootDir)
  const plan = await planSiteManifest({ rootDir: absRoot, dataDir })
  const absOut = await validateOutDir(outDir, absRoot, { dataDir, routes: plan.routes })

  const parentDir = dirname(absOut)
  await mkdir(parentDir, { recursive: true })
  const token = `${process.pid}-${randomUUID().slice(0, 8)}`
  const stageDir = join(parentDir, `.chunzhi-site-stage-${token}`)
  const backupDir = join(parentDir, `.chunzhi-site-prev-${token}`)

  let movedExisting = false
  try {
    await mkdir(stageDir, { recursive: true })

    for (const [sitePath, record] of plan.manifest.entries()) {
      const targetPath = join(stageDir, sitePath)
      await mkdir(dirname(targetPath), { recursive: true })
      await writeFile(targetPath, record.bytes)
    }

    // Full integrity & hash check on staged output BEFORE touching the target outDir.
    const stats = await verifySiteIntegrity(stageDir, {
      routes: plan.routes,
      expectedManifest: plan.manifest,
    })

    // Re-check target safety immediately before atomic directory swap.
    await validateOutDir(absOut, absRoot, { dataDir, routes: plan.routes })

    const existing = await statOrNull(absOut)
    if (existing) {
      await rename(absOut, backupDir)
      movedExisting = true
    }
    await rename(stageDir, absOut)

    if (movedExisting) {
      await rm(backupDir, { recursive: true, force: true })
      movedExisting = false
    }

    return {
      mode: 'build',
      outDir: absOut,
      fileCount: stats.fileCount,
      htmlCount: stats.htmlCount,
      totalBytes: stats.totalBytes,
      sparseFallbackUsed: plan.sparseFallbackUsed,
      dataOverlayCount: plan.dataOverlayCount,
    }
  } catch (err) {
    if (movedExisting) {
      const outNow = await statOrNull(absOut)
      if (!outNow) {
        await rename(backupDir, absOut).catch(() => {})
      }
    }
    await rm(stageDir, { recursive: true, force: true }).catch(() => {})
    throw err
  }
}

export async function checkSite({ rootDir = DEFAULT_ROOT, outDir = 'dist', dataDir = null } = {}) {
  const absRoot = resolve(rootDir)
  const plan = await planSiteManifest({ rootDir: absRoot, dataDir })
  const absOut = resolve(absRoot, outDir)
  const stats = await verifySiteIntegrity(absOut, {
    routes: plan.routes,
    expectedManifest: plan.manifest,
  })
  return {
    mode: 'check',
    outDir: absOut,
    fileCount: stats.fileCount,
    htmlCount: stats.htmlCount,
    totalBytes: stats.totalBytes,
    sparseFallbackUsed: plan.sparseFallbackUsed,
    dataOverlayCount: plan.dataOverlayCount,
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: 'string', default: 'dist' },
      check: { type: 'boolean', default: false },
      'data-dir': { type: 'string' },
      root: { type: 'string', default: DEFAULT_ROOT },
      json: { type: 'boolean', default: false },
    },
    strict: true,
  })

  const opts = {
    rootDir: values.root,
    outDir: values.out,
    dataDir: values['data-dir'] || null,
  }

  const result = values.check ? await checkSite(opts) : await buildSite(opts)

  if (values.json) {
    console.log(JSON.stringify(result, null, 2))
    return
  }

  const mb = (result.totalBytes / (1024 * 1024)).toFixed(2)
  const sparseNote = result.sparseFallbackUsed.length
    ? ` · sparse HEAD 回退: ${result.sparseFallbackUsed.join(', ')}`
    : ''
  const overlayNote = result.dataOverlayCount
    ? ` · data-dir 覆盖: ${result.dataOverlayCount} 文件`
    : ''
  const prefix = result.mode === 'check' ? 'PASS 静态站产物校验通过' : 'PASS 静态站已构建并校验'
  console.log(
    `${prefix} · ${result.outDir} · ${result.fileCount} 文件（${result.htmlCount} HTML，${mb} MB）${sparseNote}${overlayNote}`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`FAIL build-site: ${err?.message || err}`)
    process.exit(1)
  })
}
