import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { forexHandler } from './server/forex.js'

// /api/forex (Nepal Rastra Bank rates) also works under `npm run dev` and `npm run preview`
const api = () => ({
  name: 'karobar-api',
  configureServer(server) { server.middlewares.use((req, res, next) => forexHandler(req, res).then(done => done || next()).catch(next)) },
  configurePreviewServer(server) { server.middlewares.use((req, res, next) => forexHandler(req, res).then(done => done || next()).catch(next)) },
})

export default defineConfig({ plugins: [react(), api()], base: './' })
