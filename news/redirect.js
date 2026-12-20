import { legacyTarget } from './routes.js'

function redirect() {
  if (location.href === 'https://ppdbxdawj.github.io/chunzhi/#playlist') {
    location.replace('https://chunzhi.pages.dev/#playlist')
    return
  }
  const next = legacyTarget(new URL(location.href))
  if (next && next !== location.href) location.replace(next)
}

redirect()
// Following an old #journal link from the homepage is a same-document visit.
window.addEventListener('hashchange', redirect)
