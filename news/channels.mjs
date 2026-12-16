import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { validateChannel, makeCalendar } from './channels.js'
export * from './channels.js'

async function main([cmd, events, archive, ...extra]) {
  if (!events || extra.length || !((cmd === 'check' && archive) || (cmd === 'ical' && !archive)))
    throw Error(
      '用法 node channels.mjs check events.json archive.json 或 node channels.mjs ical events.json',
    )
  const data = JSON.parse(await readFile(events, 'utf8'))
  if (cmd === 'ical') return process.stdout.write(makeCalendar(data))
  const a = validateChannel(JSON.parse(await readFile(archive, 'utf8')), 'archive')
  console.log('日历', validateChannel(data, 'events').items.length, '条，资料库', a.items.length, '条。')
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message)
    process.exitCode = 1
  })
