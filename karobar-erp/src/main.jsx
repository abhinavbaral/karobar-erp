import { createRoot } from 'react-dom/client'
import { StoreProvider } from './store/store.jsx'
import App from './App.jsx'
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/inter-tight/latin-600.css'
import '@fontsource/inter-tight/latin-700.css'
import './styles.css'
import { startNative } from './lib/native.js'
import { applyTheme, getTheme } from './lib/theme.js'

applyTheme(getTheme())
startNative()

createRoot(document.getElementById('root')).render(<StoreProvider><App /></StoreProvider>)

// label stacked table cells on phones with their column header
new MutationObserver(() => {
  for (const c of document.querySelectorAll('.stack td:not([data-l])')) {
    let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan
    c.dataset.l = c.closest('table').rows[0].cells[i]?.textContent || ''
  }
}).observe(document, { childList: true, subtree: true })
