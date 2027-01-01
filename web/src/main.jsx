import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { StoreProvider } from '@shared/store/store.jsx';
import App from './App.jsx';
import { ogPersist } from './sync/ogBridge.jsx';
import './books.css';
import { applyTheme, getTheme } from './og/lib/theme.js';

applyTheme(getTheme()); // Light / Dark / Match device, as last chosen on this browser

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <StoreProvider persist={ogPersist}><App /></StoreProvider>
  </StrictMode>,
);
