// Kuota v4.5 · Carga diferida de features de animación (domMax: animaciones + layout/layoutId + gestos)
// para que no formen parte del JS crítico de arranque del APK.
export const loadMotionFeatures = () => import('./motionDomMax').then((mod) => mod.default);
