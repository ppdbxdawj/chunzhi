import { legacyTarget } from './routes.js'

function redirect() {
  const next = legacyTarget(new URL(location.href))
  if (next) location.replace(next)
}

redirect()
// Following an old #journal link from the homepage is a same-document visit.
window.addEventListener('hashchange', redirect)
