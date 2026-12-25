// Hermes has no structuredClone everywhere; the shared store only clones plain JSON data
if (typeof globalThis.structuredClone !== 'function') globalThis.structuredClone = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)))
import { registerRootComponent } from 'expo'
import App from './App'
registerRootComponent(App)
