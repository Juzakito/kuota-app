import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/plus-jakarta-sans/latin-400.css'
import '@fontsource/plus-jakarta-sans/latin-500.css'
import '@fontsource/plus-jakarta-sans/latin-600.css'
import '@fontsource/plus-jakarta-sans/latin-700.css'
import '@fontsource/plus-jakarta-sans/latin-800.css'
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/inter/latin-700.css'
import './index.css'
import { ErrorBoundary } from './components/ErrorBoundary.tsx'
import { Root } from './Root.tsx'
import { applyThemePreference, getThemePreference } from './services/appSettings'
import { initVault } from './services/secureVault'
import { initFrontendErrorReporter } from './lib/errorReporter'

initFrontendErrorReporter()

// v4.1 · Aplicar tema (Claro / Oscuro OLED / Automático) antes del primer pintado para evitar destello blanco.
applyThemePreference()
if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (getThemePreference() === 'system') applyThemePreference('system')
  })
}

// Los tokens se leen de la bóveda cifrada antes de pintar la app (si falla, se pide iniciar sesión).
void initVault()
  .catch(() => {})
  .finally(() => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <ErrorBoundary>
          <Root />
        </ErrorBoundary>
      </StrictMode>,
    )
  })
