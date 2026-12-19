import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { modules, oldPages } from './routes.js'

const root = new URL('../', import.meta.url)
const publicBase = 'https://ppdbxdawj.github.io/chunzhi/'
const generated = '<!-- 由 news/build.mjs 生成；主站模板见根目录 index.html。 -->'

export async function buildPages() {
  const source = await readFile(new URL('index.html', root), 'utf8')
  if (!source.includes('<base href="./news/" />')) throw Error('找不到主站资源基址')
  for (const [dir, [name, label]] of Object.entries(modules)) {
    if (!dir) continue
    const title = '春至 · ' + label
    const canonical = publicBase + dir
    const graph = {
      '@context': 'https://schema.org', '@type': 'CollectionPage',
      name: title, url: canonical, inLanguage: 'zh-CN',
      isPartOf: { '@id': publicBase + '#website' },
    }
    let html = source
      .replace('<html lang="zh-CN">', `${generated}\n<html lang="zh-CN">`)
      .replace('<base href="./news/"', '<base href="../news/"')
      .replace(/<title>.*?<\/title>/, `<title>${title}</title>`)
      .replace(/((?:property="og:title"|name="twitter:title") content=")[^"]+"/g, `$1${title}"`)
      .replace(/((?:rel="canonical" href|property="og:url" content)=")[^"]+"/g, `$1${canonical}"`)
      .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/,
        `<script type="application/ld+json">${JSON.stringify(graph)}</script>`)
    if (['cal', 'archive', 'mine', 'music'].includes(name)) {
      html = html
        .replace('<body data-page="home">', `<body data-page="${name}">`)
        .replace('<div id="homePage">', '<div id="homePage" hidden>')
        .replace(/    <link rel="preload" href="documents\/designs\/cloud-pair.webp".*\n/, '')
        // Keep the shared homepage available on Back, without eagerly decoding its five images.
        .replace(/<div id="homePage" hidden>[\s\S]*?(?=<section id="studio")/, home =>
          home.replace(/<img\b/g, '<img loading="lazy"').replace('fetchpriority="high"', 'fetchpriority="auto"'))
        .replace('data-page="home" aria-current="page"', 'data-page="home"')
      const selected = name === 'music' ? 'home' : name
      html = html.replace(new RegExp(`(<a [^>]*data-page="${selected}")`), '$1 aria-current="page"')
    }
    if (name === 'music') {
      html = html
        .replace('</head>', `<link rel="modulepreload" href="music-view.js" />
    <link rel="modulepreload" href="music-react.js" />
    <link rel="preload" href="music.css" as="style" />
  </head>`)
        .replace('aria-label="纯稚听歌记" hidden></section>', 'aria-label="纯稚听歌记"><p>正在打开纯稚听歌记…</p></section>')
        .replace(/((?:name="description"|property="og:description"|name="twitter:description")\s+content=")[^"]*"/g,
          '$1从白小纯与青稚的公开歌单回看每次顺延，读双人歌单呼应、单曲解读与原始出处。"')
    }
    await mkdir(new URL(dir, root), { recursive: true })
    await writeFile(new URL(dir + 'index.html', root), html)
  }

  // Only these HTML entrypoints move. RSS, API data, ICS and the news/ assets stay put.
  for (const [file, path] of Object.entries({ 'news/index.html': '', ...oldPages })) {
    const prefix = '../'.repeat(file.split('/').length - 1)
    const fallback = path ? '' : '<h1 id="slogan">但愿来年春至，同篇再写双星。</h1>'
    await writeFile(new URL(file, root), `<!doctype html>
${generated}
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,follow">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'self';base-uri 'none'">
<title>春至 · 正在打开新版页面</title>
<link rel="canonical" href="${publicBase + path}">
<script type="module" src="${prefix}news/redirect.js"></script>
</head><body>${fallback}<noscript><p>旧版页面地址已迁移至新版正式入口，未启用脚本时无法自动保留网址中的具体定位参数，请手动点击下方链接进入：</p></noscript><a href="${prefix + path}">打开春至新版页面</a></body></html>
`)
  }
  const pages = [...Object.keys(modules), ...Object.values(oldPages), 'skins/', 'pets/', 'pets/guide.html']
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map(page => `  <url><loc>${publicBase + page}</loc></url>`).join('\n')}
</urlset>
`
  for (const name of ['sitemap.xml', 'news/sitemap.xml']) await writeFile(new URL(name, root), sitemap)
}
