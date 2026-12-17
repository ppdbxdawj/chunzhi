// Apply saved reading preferences before the first paint.
;(() => {
  // Freeze the shell's relative asset base before pushState changes directory.
  const base = document.querySelector('base[href]')
  if (base) base.href = document.baseURI
  const el = document.documentElement
  function restore() {
    try {
      for (const [key, on] of [
        ['size', 'large'],
        ['theme', 'night'],
      ]) {
        if (localStorage.getItem('cz1.' + key) === JSON.stringify(on)) el.dataset[key] = on
        else delete el.dataset[key]
      }
    } catch {}
  }
  restore()
  window.addEventListener('storage', (e) => {
    if (e.key === 'cz1.size' || e.key === 'cz1.theme' || e.key === null) restore()
  })
})()
