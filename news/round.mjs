import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { getSource, validateSources, applyExtraSources, isDue } from './sources.js'
import { parseListing, apply } from '../collectors/sources/listing.mjs'
export { parseListing, apply }

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, a, b] = process.argv.slice(2),
    read = (p) => JSON.parse(readFileSync(p, 'utf8'))
  try {
    const cfg = read(new URL('./site-config.json', import.meta.url))
    if (Array.isArray(cfg?.extraSources)) applyExtraSources(cfg.extraSources)
  } catch (e) {
    if (e?.code !== 'ENOENT') throw e
  }
  if (cmd === 'parse') console.log(JSON.stringify(parseListing(a, readFileSync(b, 'utf8'))))
  else if (cmd === 'plan')
    console.log(
      JSON.stringify(
        validateSources(read('sources.json'))
          .items.filter((t) => isDue(t, Date.now()))
          .map(({ id, mark, source }) => ({ ...(getSource(id) || source), mark })),
      ),
    )
  else if (cmd === 'apply')
    writeFileSync(b, JSON.stringify(apply(read('sources.json'), read(a)), null, 2) + '\n', { flag: 'wx' })
  else throw Error('用法 node round.mjs plan | parse id page.txt | apply batch.json new.json')
}
