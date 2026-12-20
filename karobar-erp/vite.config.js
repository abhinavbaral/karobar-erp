import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { tallyHandler } from './server/tally/handler.js'

// The Tally link runs inside the dev server too, so `npm run dev` is all you need.
const tally = () => ({
  name: 'karobar-tally',
  configureServer(server) { server.middlewares.use((req, res, next) => tallyHandler(req, res).then(done => done || next()).catch(next)) },
  configurePreviewServer(server) { server.middlewares.use((req, res, next) => tallyHandler(req, res).then(done => done || next()).catch(next)) },
})

export default defineConfig({ plugins: [react(), tally()], base: './' })
