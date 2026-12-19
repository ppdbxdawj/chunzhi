// Run from news/ to prepare the portable, read-only fallback. Redirect stdout to a new file.
import { readFile } from 'node:fs/promises'
import { collectWeibo } from '../collectors/weibo/snapshot.mjs'
let previous
try {
  previous = JSON.parse(await readFile(new URL('./weibo-sample.json', import.meta.url), 'utf8'))
} catch (err) {
  if (err.code !== 'ENOENT') throw err
}
const pack = await collectWeibo({
  previous,
  progress: ({ date, loaded, failed }) => console.error(date, loaded, 'new,', failed, 'unavailable'),
})
console.log(JSON.stringify(pack))
