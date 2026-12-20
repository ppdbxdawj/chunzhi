import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Script } from 'node:vm'
import { legacyTarget } from './routes.js'

const site = new URL('https://ppdbxdawj.github.io/chunzhi/')
const target = 'https://chunzhi.pages.dev/#playlist'
const source = readFileSync(new URL('./redirect.js', import.meta.url), 'utf8')
const entry = new Script(source.replace(/^import \{ legacyTarget \} from '\.\/routes\.js'\r?\n/, ''))

function navigate(start) {
  const destinations = []
  const listeners = new Map()
  const location = {
    href: new URL(start, site).href,
    replace: (next) => destinations.push(next),
  }
  entry.runInNewContext({
    URL,
    location,
    legacyTarget: (url) => legacyTarget(url, site),
    window: { addEventListener: (type, listener) => listeners.set(type, listener) },
  })
  return {
    destinations,
    changeHash(hash) {
      const url = new URL(location.href)
      url.hash = hash
      location.href = url.href
      listeners.get('hashchange')()
    },
  }
}

test('only the complete old playlist share link opens the new playlist anchor', () => {
  assert.deepEqual(navigate('#playlist').destinations, [target])

  for (const [start, oldDestination] of [
    ['', null],
    ['#journal/spring', 'music/#journal/spring'],
    ['#playlist/qingzhi', 'music/#playlist/qingzhi'],
    ['?from=share#playlist', 'music/?from=share#playlist'],
    ['index.html#playlist', 'music/#playlist'],
    ['news/#playlist', 'music/#playlist'],
    ['music/#playlist', null],
    ['#Playlist', null],
    ['https://another.example/chunzhi/#playlist', null],
  ]) {
    const expected = oldDestination === null ? [] : [new URL(oldDestination, site).href]
    assert.deepEqual(navigate(start).destinations, expected, start)
  }
})

test('hashchange follows the same exact match and preserves other old routes', () => {
  const homepage = navigate('')
  homepage.changeHash('#playlist')
  assert.deepEqual(homepage.destinations, [target])

  const journal = navigate('')
  journal.changeHash('#journal/spring')
  assert.deepEqual(journal.destinations, [new URL('music/#journal/spring', site).href])
})
