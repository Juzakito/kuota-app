// ErrorBoundary global (APK-075): captura errores no controlados de render,
// reporta el evento sin PII (solo nombre/componente) y ofrece recuperación inmediata.
import React from 'react';
import { track } from '../lib/analytics';
import { reportFrontendError } from '../lib/errorReporter';

interface ErrorBoundaryState {
  hasError: boolean;
  errorName: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, errorName: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, errorName: error?.name || 'RenderError' };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    // Regla fintech: nunca enviar mensajes con posibles datos de usuario, solo tipo y primer componente.
    const firstFrame = (info.componentStack || '')
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.startsWith('at '))
      ?.slice(0, 60);
    track('app_crash', {
      error_name: error?.name || 'Error',
      component: firstFrame || 'unknown'
    });
    reportFrontendError(error, firstFrame || 'ErrorBoundary');
  }

  handleReload = () => {
    this.setState({ hasError: false, errorName: '' });
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <main
          role="alert"
          className="min-h-screen bg-[#f4f7ff] text-[#0b2545] flex items-center justify-center p-6"
        >
          <div className="max-w-sm w-full bg-white rounded-3xl border border-[#e1e8f8] shadow-md p-6 text-center space-y-4">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-[#eff3ff] text-[#1a3bb0] flex items-center justify-center font-black text-xl">
              K
            </div>
            <h1 className="text-lg font-black">Ocurrió un problema inesperado</h1>
            <p className="text-xs text-[#4a5f7e] leading-relaxed">
              Tus datos y pagos están seguros. Recarga la pantalla para continuar operando en Kuota.
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="w-full py-3 rounded-2xl bg-[#1a3bb0] text-white text-sm font-black cursor-pointer"
            >
              Recargar Kuota
            </button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}
