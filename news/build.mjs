// Precompile Pages entrypoints. Search shares the journal data but never loads its UI.
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { buildPages } from './build-pages.mjs'
const newsDir = fileURLToPath(new URL('.', import.meta.url))
const shared = {
  absWorkingDir: newsDir,
  bundle: true,
  minify: true,
  charset: 'utf8',
  target: ['es2021', 'safari15'],
  legalComments: 'inline',
  logLevel: 'info',
  sourcemap: false,
}
// Keep the tiny teaser and request helper inside front.js. A reader asset
// failing to load must not stop the homepage or the legacy redirects.
await build({ ...shared, entryPoints: ['../src/web/app.js'], outfile: 'front.js', format: 'esm',
  external: ['./poster.js', './music-view.js', './music-data.js'] })
await build({ ...shared, entryPoints: ['../src/features/music/music.js'], outfile: 'music-view.js', format: 'esm',
  external: ['./music-react.js', './playlist.js*', './music-data.js'] })
await build({ ...shared, entryPoints: ['../src/features/sources/source-page.js'], outfile: 'source-view.js', format: 'esm' })
await build({ ...shared, entryPoints: ['../src/features/extras/extras-live.js'], outfile: 'extras-view.js', format: 'esm' })
await build({
  ...shared,
  stdin: {
    contents: ['cloud-materials', 'style', 'reading', 'desk', 'comfort', 'coast', 'discovery', 'celadon']
      .map((file) => '@import "./' + file + '.css";')
      .join('\n'),
    resolveDir: newsDir,
    loader: 'css',
  },
  external: ['./postcard-0.webp', './window-sky.webp'],
  outfile: 'front.css',
})
await buildPages()
