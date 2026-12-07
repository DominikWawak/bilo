import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { readInterfaceStateSync } from './features/interfaceState/store'

// Design AD-9 "Read before first paint": read and clamp the
// Interface_State_Store synchronously, before the first `render()` call, and
// apply it directly to `documentElement` so the very first style resolution
// — not a post-mount effect — already reflects the restored Sidebar state
// (R12 C5, C6).
const bootInterfaceState = readInterfaceStateSync()

const root = document.documentElement
root.style.setProperty('--sidebar-width', `${bootInterfaceState.sidebarWidth}px`)
root.setAttribute('data-sidebar-open', String(bootInterfaceState.sidebarOpen))
root.setAttribute('data-sidebar-pinned', String(bootInterfaceState.sidebarPinned))
// Suppresses the open/close transition for the very first frame only, so
// restoring an open/pinned Sidebar doesn't visibly animate in from closed.
root.setAttribute('data-boot', '1')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Clear the boot flag after the first real paint has happened (double rAF:
// the first callback runs before the next paint, the second runs after it),
// so transitions are suppressed only for the initial restored frame.
requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    root.removeAttribute('data-boot')
  })
})
