import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
// APK-072: excluir demo.html y mocks del bundle en builds de Android y producción.
export default defineConfig(({ mode }) => {
  const includeDemo = mode === 'development' || process.env.KUOTA_INCLUDE_DEMO === '1'
  const input: Record<string, string> = includeDemo
    ? { main: 'index.html', demo: 'demo.html' }
    : { main: 'index.html' }
  return {
    plugins: [react()],
    build: {
      rollupOptions: {
        input,
      },
    },
  }
})
