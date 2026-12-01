import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
// APK-072: excluir demo.html y mocks del bundle en builds de Android y producción.
// v3.6: división explícita de chunks vendor para arranque más rápido en Android WebView.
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
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined
            if (id.includes('framer-motion')) return 'vendor-motion'
            if (id.includes('lucide-react')) return 'vendor-icons'
            if (id.includes('@capacitor')) return 'vendor-capacitor'
            if (id.includes('posthog-js')) return 'vendor-analytics'
            if (id.includes('react-dom') || id.includes('react')) return 'vendor-react'
            return undefined
          },
        },
      },
    },
  }
})
