import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// After a deploy, the new service worker takes over and deletes the old version's files.
// A page still running the old version then can't load the company page's code (blank screen),
// so reload once onto the new version whenever that happens.
function reloadOnce(reason: string) {
  const key = 'mc:reloaded'
  const last = Number(sessionStorage.getItem(key) ?? 0)
  if (Date.now() - last < 30_000) return // don't loop if something else is wrong
  sessionStorage.setItem(key, String(Date.now()))
  console.warn(`Reloading: ${reason}`)
  window.location.reload()
}
window.addEventListener('vite:preloadError', (e) => {
  e.preventDefault()
  reloadOnce('app was updated')
})
if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
  navigator.serviceWorker.addEventListener('controllerchange', () => reloadOnce('new version installed'))
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
