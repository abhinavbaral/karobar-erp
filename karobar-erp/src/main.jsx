import { createRoot } from 'react-dom/client'
import { StoreProvider } from './store/store.jsx'
import App from './App.jsx'
import './styles.css'

createRoot(document.getElementById('root')).render(<StoreProvider><App /></StoreProvider>)

// label stacked table cells on phones with their column header
new MutationObserver(() => {
  for (const c of document.querySelectorAll('.stack td:not([data-l])')) {
    let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan
    c.dataset.l = c.closest('table').rows[0].cells[i]?.textContent || ''
  }
}).observe(document, { childList: true, subtree: true })
