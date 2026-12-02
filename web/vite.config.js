import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { createAuthApi } from './server/auth.js'

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'trace-auth-api',
      configureServer(server) {
        const authApi = createAuthApi()
        server.middlewares.use(authApi.handle)
        server.httpServer?.once('close', () => authApi.close())
      },
    },
  ],
  worker: {
    format: 'es',
  },
})
