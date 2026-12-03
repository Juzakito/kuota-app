import { lazy, Suspense } from 'react';
import { LazyMotion } from 'framer-motion';
import App from './App';
import { loadMotionFeatures } from './lib/motionFeatures';

// /pay/<código>: pantalla del cliente que paga (link o QR de cobro); el resto es la app.
const PayPage = lazy(() => import('./screens/pay/PayPage').then((m) => ({ default: m.PayPage })));
const PAY_PATH = /^\/pay\/([A-Za-z0-9_.-]{1,64})\/?$/;

export function Root() {
  const payCode = window.location.pathname.match(PAY_PATH)?.[1];
  return (
    <LazyMotion features={loadMotionFeatures} strict>
      {!payCode ? (
        <App />
      ) : (
        <Suspense fallback={null}>
          <PayPage code={payCode} />
        </Suspense>
      )}
    </LazyMotion>
  );
}
