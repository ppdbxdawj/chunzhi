// Offline tests for the standalone Chunzhi static site bundler (scripts/build-site.mjs),
// whitelist config (config/site-assets.mjs), Pages workflow, and routes-qa summary contract.

import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  PERMANENT_WISH,
  WISH_REQUIRED_PAGES,
  isAllowedDataOverlayPath,
  isAllowedMusicDerivedSubpath,
  isForbiddenSitePath,
} from '../config/site-assets.mjs'
import {
  buildSite,
  checkSite,
  parseCssAssetRefs,
  parseHtmlAssetRefs,
  parseJsAssetRefs,
  validateOutDir,
} from '../scripts/build-site.mjs'

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url))
const BUILD_SCRIPT = join(REPO_ROOT, 'scripts/build-site.mjs')

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

async function listAllFiles(dir, prefix = '') {
  const out = []
  const entries = await readdir(dir, { withFileTypes: true })
  entries.sort((a, b) => a.name.localeCompare(b.name))
  for (const e of entries) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name
    const abs = join(dir, e.name)
    if (e.isDirectory()) out.push(...(await listAllFiles(abs, rel)))
    else out.push(rel)
  }
  return out
}

async function withTempDir(prefix, fn) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('HTML / CSS / JS 静态与动态依赖解析器覆盖 <base>、注释、正则与 minified ESM', () => {
  const html = `
    <!doctype html>
    <!-- <script src="commented-out.js"></script> -->
    <html><head>
      <base href="./news/">
      <link rel="canonical" href="https://ppdbxdawj.github.io/chunzhi/">
      <link rel="stylesheet" href="front.css?v=3">
      <link rel="icon" href="mark.svg">
      <link rel="alternate" type="application/rss+xml" href="rss.xml">
      <script type="module" src="front.js#hash"></script>
      <script>const fake = '<img src="not-an-asset.png">';</script>
    </head><body>
      <img src="summer-frame.webp" srcset="summer-preview.webp 1x, summer.webp 2x">
      <picture><source srcset="window-sky.webp 1x, https://example.com/x.webp 2x"></picture>
      <svg><use href="icons.svg#spark"></use><use href="#local-only"></use></svg>
    </body></html>
  `
  assert.deepEqual(parseHtmlAssetRefs(html, 'index.html'), [
    'news/front.css',
    'news/front.js',
    'news/icons.svg',
    'news/mark.svg',
    'news/rss.xml',
    'news/summer-frame.webp',
    'news/summer-preview.webp',
    'news/summer.webp',
    'news/window-sky.webp',
  ])

  const css = `
    /* @import "./ignored.css"; background: url("./ignored.webp"); */
    @import "./cloud-materials.css";
    .a { background-image: url('./postcard-0.webp?v=2'); }
    .b { background: url(data:image/svg+xml;utf8,abc), url("https://cdn.example/a.png"), url(../news/window-sky.webp#frag); }
  `
  assert.deepEqual(parseCssAssetRefs(css, 'news/about.css'), [
    'news/cloud-materials.css',
    'news/postcard-0.webp',
    'news/window-sky.webp',
  ])

  const js = `
    // import './commented.js'
    /* export * from './block-commented.js' */
    const s = "import './in-string.js'; new URL('./in-string.webp', import.meta.url)"
    const re = /import\\s+from\\s+'\\.\\/in-regex\\.js'/g
    import{a as x}from"./playlist.js";import*as R from"./music-react.js";
    export{b}from'./music-data.js'
    import('./card-art.js?v=4')
    const p1 = new URL('./summer-cover.webp', import.meta.url)
    const dirOnly = new URL('../', import.meta.url)
    const bare = import('node:fs')
    const ratio = 10 / 2 / 1
  `
  assert.deepEqual(parseJsAssetRefs(js, 'news/music-view.js'), [
    'news/card-art.js',
    'news/music-data.js',
    'news/music-react.js',
    'news/playlist.js',
    'news/summer-cover.webp',
  ])
})

test('news/music/ 与 --data-dir 白名单校验严格拒绝越权、未知目录与 .. 穿越', () => {
  assert.equal(isAllowedMusicDerivedSubpath('latest.json'), true)
  assert.equal(isAllowedMusicDerivedSubpath('timeline/2026-12.json'), true)
  assert.equal(
    isAllowedMusicDerivedSubpath('snapshots/bai/2026-12/bai_baseline_2026-12-18T12-47-49.json'),
    true,
  )
  assert.equal(
    isAllowedMusicDerivedSubpath('snapshots/qing/2026-12/qing_2026-12-18.json'),
    true,
  )
  assert.equal(isAllowedMusicDerivedSubpath('diffs/2026-12/2026-12-15T23-11-47.json'), true)

  for (const bad of [
    '',
    'README.md',
    'other.json',
    'timeline/2026-13.json',
    'timeline/2026-12.txt',
    'snapshots/other/2026-12/abc.json',
    'snapshots/bai/2026-12/a..b.json',
    'snapshots/bai/2026-12/.hidden.json',
    'diffs/2026-12/sub/abc.json',
    'diffs/2026-12/bad:id.json',
    '../music-index.json',
  ]) {
    assert.equal(isAllowedMusicDerivedSubpath(bad), false, `应拒绝 ${bad}`)
  }

  assert.equal(isAllowedDataOverlayPath('music-index.json'), true)
  assert.equal(isAllowedDataOverlayPath('weibo-sample.json'), true)
  assert.equal(isAllowedDataOverlayPath('music-snapshots/2026-12.json'), true)
  assert.equal(isAllowedDataOverlayPath('music/latest.json'), true)
  assert.equal(isAllowedDataOverlayPath('music/diffs/2026-12/abc_1.json'), true)
  assert.equal(isAllowedDataOverlayPath('agent/wechat-invite.png'), true)
  for (const bad of ['front.js', 'build.mjs', 'README.md', 'music/evil.json', '../index.html']) {
    assert.equal(isAllowedDataOverlayPath(bad), false, `应拒绝覆盖 ${bad}`)
  }

  for (const forbidden of [
    '.git/HEAD',
    '.github/workflows/chunzhi-pages.yml',
    'AGENTS.md',
    'package.json',
    'news/package-lock.json',
    'news/build.mjs',
    'news/routes-qa.cjs',
    'news/connectors/collect.py',
    'news/edge/worker.mjs',
    'news/docs/plans/a.md',
    'news/documents/designs/soft-altitude.jpg',
    'news/documents/designs/home-desktop.webp',
    'news/documents/designs/home-mobile.webp',
    'src/web/app.js',
    'scripts/build-site.mjs',
    'config/site-assets.mjs',
    'tests/site-build.test.mjs',
  ]) {
    assert.equal(isForbiddenSitePath(forbidden), true, `应禁止发布 ${forbidden}`)
  }
})

test('真实仓库完整构建 dist/、重复构建幂等、--check 校验及篡改/多余文件检测', async () => {
  await withTempDir('chunzhi-site-real-', async (tmp) => {
    const outDir = join(tmp, 'dist')

    const first = await buildSite({ rootDir: REPO_ROOT, outDir })
    assert.equal(first.htmlCount, 29)
    assert.ok(first.fileCount >= 150)

    const files1 = await listAllFiles(outDir)
    const hashes1 = new Map()
    for (const rel of files1) {
      assert.equal(isForbiddenSitePath(rel), false, `dist 不应含禁止路径: ${rel}`)
      hashes1.set(rel, sha256(await readFile(join(outDir, rel))))
    }

    // Required pages, wish, subsites, layered music projection, and exclusions
    for (const page of WISH_REQUIRED_PAGES) {
      const html = await readFile(join(outDir, page), 'utf8')
      assert.ok(html.includes(PERMANENT_WISH), `${page} 必须保留固定祝福句`)
    }
    for (const expected of [
      'index.html',
      'music/index.html',
      'weibo/index.html',
      'agent/push/index.html',
      'news/index.html',
      'news/milestones.html',
      'news/front.js',
      'news/front.css',
      'news/music-view.js',
      'news/music-react.js',
      'news/cloud-materials.css',
      'news/documents/designs/cloud-pair.webp',
      'news/music/latest.json',
      'news/music/timeline/2026-12.json',
      'edition.json',
      'robots.txt',
      'sitemap.xml',
      'skins/index.html',
      'skins/make-package.js',
      'skins/themes.json',
      'skins/assets/bxc-chibi.png',
      'pets/index.html',
      'pets/guide.html',
      'pets/make-package.js',
      'pets/themes.json',
      'pets/assets/duet.png',
    ]) {
      assert.ok(hashes1.has(expected), `dist 缺少必需文件: ${expected}`)
    }
    for (const excluded of [
      'AGENTS.md',
      'README.md',
      'package.json',
      'news/style.css',
      'news/build.mjs',
      'news/routes-qa.cjs',
      'news/documents/designs/soft-altitude.jpg',
      'news/documents/designs/home-desktop.webp',
      'news/documents/designs/home-mobile.webp',
      'skins/README.md',
      'pets/README.md',
    ]) {
      assert.equal(hashes1.has(excluded), false, `dist 不应包含: ${excluded}`)
    }

    // Large binary PNG blobs (>1 MB) read cleanly via git cat-file streaming or disk
    const bigPng = await readFile(join(outDir, 'skins/assets/bxc-chibi.png'))
    assert.ok(bigPng.length > 1024 * 1024, 'skins PNG 应完整保留（>1MB）')
    assert.deepEqual([...bigPng.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

    // --check succeeds on clean output
    const checked = await checkSite({ rootDir: REPO_ROOT, outDir })
    assert.equal(checked.fileCount, first.fileCount)
    assert.equal(checked.totalBytes, first.totalBytes)

    // Repeated build onto the same outDir is byte-for-byte idempotent
    const second = await buildSite({ rootDir: REPO_ROOT, outDir })
    assert.equal(second.fileCount, first.fileCount)
    assert.equal(second.totalBytes, first.totalBytes)
    const files2 = await listAllFiles(outDir)
    assert.deepEqual(files2, files1)
    for (const rel of files2) {
      assert.equal(sha256(await readFile(join(outDir, rel))), hashes1.get(rel), `重复构建应幂等: ${rel}`)
    }

    // CLI invocation also passes
    const cliOut = execFileSync(process.execPath, [BUILD_SCRIPT, '--check', '--out', outDir, '--json'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    })
    const cliJson = JSON.parse(cliOut)
    assert.equal(cliJson.mode, 'check')
    assert.equal(cliJson.fileCount, first.fileCount)

    // Tampering a byte fails --check
    const origRobots = await readFile(join(outDir, 'robots.txt'))
    await writeFile(join(outDir, 'robots.txt'), Buffer.concat([origRobots, Buffer.from('\n')]))
    await assert.rejects(() => checkSite({ rootDir: REPO_ROOT, outDir }), /校验和不一致/)
    await writeFile(join(outDir, 'robots.txt'), origRobots)

    // Adding an unexpected file fails --check
    await writeFile(join(outDir, 'news/unexpected.json'), '{}\n')
    await assert.rejects(() => checkSite({ rootDir: REPO_ROOT, outDir }), /多余/)
    await rm(join(outDir, 'news/unexpected.json'))

    // Removing a required file fails --check
    await rm(join(outDir, 'news/front.js'))
    await assert.rejects(() => checkSite({ rootDir: REPO_ROOT, outDir }), /缺失/)
  })
})

test('--data-dir 覆盖生效、内存派生 dist/edition.json 且绝不改动仓库源文件，拒绝非白名单文件', async () => {
  await withTempDir('chunzhi-site-overlay-', async (tmp) => {
    const dataDir = join(tmp, 'staged-data')
    const outDir = join(tmp, 'dist')
    await mkdir(join(dataDir, 'music/diffs/2026-12'), { recursive: true })

    const origEdition = await readFile(join(REPO_ROOT, 'edition.json'), 'utf8')
    const origWeibo = await readFile(join(REPO_ROOT, 'news/weibo-sample.json'), 'utf8')
    const indexDoc = JSON.parse(await readFile(join(REPO_ROOT, 'news/music-index.json'), 'utf8'))
    const notesDoc = JSON.parse(await readFile(join(REPO_ROOT, 'news/music-notes.json'), 'utf8'))
    const latestDoc = JSON.parse(await readFile(join(REPO_ROOT, 'news/music/latest.json'), 'utf8'))

    const stagedChecked = '2026-12-18T13:05:00+08:00'
    const stagedLead = 'QA 临时覆盖验证导语（绝不回写仓库）'
    indexDoc.checked = stagedChecked
    indexDoc.updated = stagedChecked
    latestDoc.checked = stagedChecked
    latestDoc.updated = stagedChecked
    const origEditionDoc = JSON.parse(origEdition)
    const targetStoryKey = origEditionDoc.stories[0].key
    const targetNote = notesDoc.items.find((n) => n.key === targetStoryKey)
    assert.ok(targetNote, 'music-notes.json 应包含 edition.json 首条 story 对应条目')
    targetNote.lead = stagedLead

    const weiboDoc = JSON.parse(origWeibo)
    weiboDoc.checked = stagedChecked

    await writeFile(join(dataDir, 'music-index.json'), JSON.stringify(indexDoc, null, 2) + '\n')
    await writeFile(join(dataDir, 'music-notes.json'), JSON.stringify(notesDoc, null, 2) + '\n')
    await writeFile(join(dataDir, 'weibo-sample.json'), JSON.stringify(weiboDoc, null, 2) + '\n')
    await writeFile(join(dataDir, 'music/latest.json'), JSON.stringify(latestDoc, null, 2) + '\n')
    await writeFile(
      join(dataDir, 'music/diffs/2026-12/qa_staged_diff.json'),
      JSON.stringify({ schema: 2, id: 'qa:staged', ok: true }) + '\n',
    )

    const built = await buildSite({ rootDir: REPO_ROOT, outDir, dataDir })
    assert.equal(built.dataOverlayCount, 5)
    await checkSite({ rootDir: REPO_ROOT, outDir, dataDir })

    const distWeibo = JSON.parse(await readFile(join(outDir, 'news/weibo-sample.json'), 'utf8'))
    const distLatest = JSON.parse(await readFile(join(outDir, 'news/music/latest.json'), 'utf8'))
    const distEditionText = await readFile(join(outDir, 'edition.json'), 'utf8')
    const distDiff = JSON.parse(
      await readFile(join(outDir, 'news/music/diffs/2026-12/qa_staged_diff.json'), 'utf8'),
    )
    assert.equal(distWeibo.checked, stagedChecked)
    assert.equal(distLatest.checked, stagedChecked)
    assert.ok(distEditionText.includes(stagedLead), 'dist/edition.json 应在内存中基于覆盖数据重新派生')
    assert.notEqual(distEditionText, origEdition)
    assert.equal(distDiff.id, 'qa:staged')

    // Repo source files untouched
    assert.equal(await readFile(join(REPO_ROOT, 'edition.json'), 'utf8'), origEdition)
    assert.equal(await readFile(join(REPO_ROOT, 'news/weibo-sample.json'), 'utf8'), origWeibo)

    // Disallowed file in --data-dir is rejected immediately
    await writeFile(join(dataDir, 'evil.mjs'), 'export default 1\n')
    await assert.rejects(() => buildSite({ rootDir: REPO_ROOT, outDir, dataDir }), /未列入数据白名单/)
    await rm(join(dataDir, 'evil.mjs'))

    // Disallowed path inside --data-dir/music/ is rejected
    await writeFile(join(dataDir, 'music/not-allowed.json'), '{}\n')
    await assert.rejects(() => buildSite({ rootDir: REPO_ROOT, outDir, dataDir }), /未列入数据白名单/)
  })
})

test('--out 安全保护拒绝仓库根目录、受保护目录、符号链接与含未知外部文件的目录且不误删', async () => {
  await withTempDir('chunzhi-site-guard-', async (tmp) => {
    await assert.rejects(() => validateOutDir('.', REPO_ROOT), /仓库根目录/)
    await assert.rejects(() => validateOutDir('..', REPO_ROOT), /祖先目录/)
    await assert.rejects(() => validateOutDir('/', REPO_ROOT), /根目录/)
    await assert.rejects(() => validateOutDir(tmpdir(), REPO_ROOT), /系统临时根目录/)
    await assert.rejects(() => validateOutDir('news', REPO_ROOT), /受保护目录/)
    await assert.rejects(() => validateOutDir('scripts/sub', REPO_ROOT), /受保护目录/)
    await assert.rejects(() => validateOutDir('.git', REPO_ROOT), /受保护目录/)

    const realTarget = join(tmp, 'real-dir')
    const linkTarget = join(tmp, 'link-dir')
    await mkdir(realTarget)
    await symlink(realTarget, linkTarget)
    await assert.rejects(() => validateOutDir(linkTarget, REPO_ROOT), /符号链接/)

    const fileTarget = join(tmp, 'regular-file')
    await writeFile(fileTarget, 'keep me\n')
    await assert.rejects(() => validateOutDir(fileTarget, REPO_ROOT), /不是目录/)

    const foreignDir = join(tmp, 'my-other-project')
    await mkdir(foreignDir)
    await writeFile(join(foreignDir, 'important-notes.txt'), 'do not delete\n')
    await assert.rejects(
      () => buildSite({ rootDir: REPO_ROOT, outDir: foreignDir }),
      /未知外部条目/,
    )
    assert.equal(await readFile(join(foreignDir, 'important-notes.txt'), 'utf8'), 'do not delete\n')

    const overlapData = join(tmp, 'overlap')
    await mkdir(overlapData)
    await assert.rejects(
      () => validateOutDir(overlapData, REPO_ROOT, { dataDir: overlapData }),
      /路径重叠/,
    )
  })
})

test('隔离临时仓库验证：sparse-checkout 严禁单文件回退、严禁误删回退、缺失或含杂项的 news/music/ 行为正确', async () => {
  await withTempDir('chunzhi-site-isolated-', async (tmp) => {
    // Seed a complete standalone working copy from a real build output, then initialize a tiny git repo.
    const fakeRepo = join(tmp, 'repo')
    await buildSite({ rootDir: REPO_ROOT, outDir: fakeRepo })
    execFileSync('git', ['init', '-q'], { cwd: fakeRepo })
    execFileSync('git', ['config', 'user.email', 'qa@chunzhi.local'], { cwd: fakeRepo })
    execFileSync('git', ['config', 'user.name', 'Chunzhi QA'], { cwd: fakeRepo })
    execFileSync('git', ['add', '-A'], { cwd: fakeRepo })
    execFileSync('git', ['commit', '-q', '-m', 'seed'], { cwd: fakeRepo })

    // Case 1: news/music/ absent completely -> build must succeed without error
    await rm(join(fakeRepo, 'news/music'), { recursive: true, force: true })
    const outNoMusic = join(tmp, 'out-no-music')
    await buildSite({ rootDir: fakeRepo, outDir: outNoMusic })
    const noMusicFiles = await listAllFiles(outNoMusic)
    assert.equal(noMusicFiles.some((f) => f.startsWith('news/music/')), false)

    // Case 2: news/music/ has allowed files + disallowed junk -> only whitelisted files enter dist/
    await mkdir(join(fakeRepo, 'news/music/timeline'), { recursive: true })
    await mkdir(join(fakeRepo, 'news/music/snapshots/bai/2026-12'), { recursive: true })
    await mkdir(join(fakeRepo, 'news/music/snapshots/other/2026-12'), { recursive: true })
    await mkdir(join(fakeRepo, 'news/music/diffs/2026-12'), { recursive: true })
    await mkdir(join(fakeRepo, 'news/music/scratch'), { recursive: true })
    await writeFile(
      join(fakeRepo, 'news/music/latest.json'),
      JSON.stringify({ schema: 2, snapshots: [] }) + '\n',
    )
    await writeFile(join(fakeRepo, 'news/music/timeline/2026-12.json'), '{}\n')
    await writeFile(join(fakeRepo, 'news/music/snapshots/bai/2026-12/bai_snap_1.json'), '{}\n')
    await writeFile(join(fakeRepo, 'news/music/diffs/2026-12/diff_1.json'), '{}\n')
    // Disallowed entries under news/music/
    await writeFile(join(fakeRepo, 'news/music/README.md'), '# ignore\n')
    await writeFile(join(fakeRepo, 'news/music/extra.json'), '{}\n')
    await writeFile(join(fakeRepo, 'news/music/snapshots/other/2026-12/x.json'), '{}\n')
    await writeFile(join(fakeRepo, 'news/music/diffs/2026-12/bad..id.json'), '{}\n')
    await writeFile(join(fakeRepo, 'news/music/scratch/debug.json'), '{}\n')

    const outFiltered = join(tmp, 'out-filtered-music')
    await buildSite({ rootDir: fakeRepo, outDir: outFiltered })
    const musicOut = (await listAllFiles(outFiltered)).filter((f) => f.startsWith('news/music/'))
    assert.deepEqual(musicOut, [
      'news/music/diffs/2026-12/diff_1.json',
      'news/music/latest.json',
      'news/music/snapshots/bai/2026-12/bai_snap_1.json',
      'news/music/timeline/2026-12.json',
    ])

    // Case 3: skins/ exists on disk, delete ONE file -> MUST fail (never fall back to git HEAD)
    const savedThemes = await readFile(join(fakeRepo, 'skins/themes.json'))
    await rm(join(fakeRepo, 'skins/themes.json'))
    await assert.rejects(
      () => buildSite({ rootDir: fakeRepo, outDir: join(tmp, 'out-single-missing') }),
      /缺失文件：skins\/themes\.json/,
    )
    await writeFile(join(fakeRepo, 'skins/themes.json'), savedThemes)

    // Case 4: whole skins/ deleted in working tree (NOT sparse skip-worktree) -> MUST fail
    await cp(join(fakeRepo, 'skins'), join(tmp, 'skins-backup'), { recursive: true })
    await rm(join(fakeRepo, 'skins'), { recursive: true, force: true })
    await assert.rejects(
      () => buildSite({ rootDir: fakeRepo, outDir: join(tmp, 'out-deleted-dir') }),
      /git status 非空|拒绝回退/,
    )
  })
})

test('.github/workflows/chunzhi-pages.yml、.gitignore 与 news/routes-qa.cjs 满足全部集成与安全契约', async () => {
  const workflowPath = join(REPO_ROOT, '.github/workflows/chunzhi-pages.yml')
  const workflowText = await readFile(workflowPath, 'utf8')
  const workflowJson = execFileSync(
    'ruby',
    ['-ryaml', '-rjson', '-e', 'puts JSON.generate(YAML.safe_load(File.read(ARGV[0])))', workflowPath],
    { encoding: 'utf8' },
  )
  const wf = JSON.parse(workflowJson)
  const on = wf.on || wf[true]

  // A reusable call retains the caller's event_name, even for a manually triggered collection.
  assert.deepEqual(on.push.branches, ['main'])
  assert.ok(on.workflow_dispatch)
  assert.equal(on.workflow_dispatch.inputs.mode.default, 'check')
  assert.equal(on.workflow_dispatch.inputs.sync_source.default, 'auto')
  assert.ok(on.workflow_call !== undefined)
  assert.equal(on.workflow_call.inputs.mode.default, 'deploy')
  assert.equal(on.workflow_call.inputs.include_music.type, 'boolean')
  assert.equal(on.workflow_call.inputs.include_weibo.type, 'boolean')

  // Least privilege & zero git write / zero sparse-checkout
  assert.deepEqual(wf.permissions, { contents: 'read' })
  assert.deepEqual(wf.jobs.build.permissions, { contents: 'read' })
  assert.deepEqual(wf.jobs.deploy.permissions, {
    contents: 'read',
    pages: 'write',
    'id-token': 'write',
  })
  assert.doesNotMatch(workflowText, /contents:\s*write/)
  assert.doesNotMatch(workflowText, /sparse-checkout:/)
  assert.match(workflowText, /persist-credentials:\s*false/)
  assert.doesNotMatch(workflowText, /git\s+(commit|push|rebase|merge|stash|checkout)/)

  // Every uses: pinned to 40-char commit SHA
  const usesLines = [...workflowText.matchAll(/^\s*uses:\s*([^\s#]+)/gm)].map((m) => m[1])
  assert.ok(usesLines.length >= 5)
  for (const ref of usesLines) {
    assert.match(ref, /^actions\/[a-z0-9-]+@[0-9a-f]{40}$/, `Action 必须锁定 40 位 SHA: ${ref}`)
  }

  // Default-off switch & Edge staging contract
  assert.match(wf.jobs.build.if, /vars\.CHUNZHI_PAGES_ACTIONS == '1'/)
  assert.match(wf.jobs.deploy.if, /vars\.CHUNZHI_PAGES_ACTIONS == '1'/)
  assert.match(workflowText, /node-version:\s*['"]?22['"]?/)
  assert.match(workflowText, /npm ci && npm run build && npm run verify/)
  assert.match(workflowText, /CHUNZHI_MUSIC_WATCH/)
  assert.match(workflowText, /CHUNZHI_WEIBO_WATCH/)
  assert.match(workflowText, /CHUNZHI_EDGE_URL/)
  assert.match(workflowText, /node scripts\/stage-pages-data\.mjs --out "\$STAGE_OUT" --weibo\b/)
  assert.match(workflowText, /node scripts\/stage-pages-data\.mjs --out "\$STAGE_OUT" --weibo-only\b/)
  assert.match(workflowText, /node scripts\/stage-pages-data\.mjs --out "\$STAGE_OUT"\s*$/m)
  assert.match(workflowText, /node scripts\/build-site\.mjs --out dist --data-dir "\$DATA_DIR"/)
  assert.match(workflowText, /node scripts\/build-site\.mjs --check --out dist --data-dir "\$DATA_DIR"/)

  // Verify chunzhi-collect.yml calls chunzhi-pages.yml cleanly
  const collectText = await readFile(join(REPO_ROOT, '.github/workflows/chunzhi-collect.yml'), 'utf8')
  assert.match(collectText, /uses:\s*\.\/\.github\/workflows\/chunzhi-pages\.yml/)

  // .gitignore ignores /dist/
  const gitignore = await readFile(join(REPO_ROOT, '.gitignore'), 'utf8')
  assert.match(gitignore, /^\/dist\/$/m)

  // news/routes-qa.cjs contract
  const qaText = await readFile(join(REPO_ROOT, 'news/routes-qa.cjs'), 'utf8')
  assert.match(qaText, /process\.env\.CZ_QA_SITE/)
  assert.match(qaText, /\/news\/music\/latest\.json/)
  assert.match(qaText, /'music-index\.json',\s*'music-notes\.json'/)
  assert.match(qaText, /page\.route\('\*\*\/music\/latest\.json',\s*route\s*=>\s*route\.abort\(\),\s*\{\s*times:\s*1\s*\}\)/)
  assert.match(qaText, /page\.route\('\*\*\/music-index\.json',\s*route\s*=>\s*route\.abort\(\),\s*\{\s*times:\s*1\s*\}\)/)
  assert.match(qaText, /page\.route\('\*\*\/music\/latest\.json',\s*route\s*=>\s*route\.fulfill\(\{\s*json:\s*latestFromIndex\(\)\s*\}\)\)/)
})
