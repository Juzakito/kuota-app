import React from 'react';
import { X } from 'lucide-react';

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

const FALLBACK_FAQ: FaqItem[] = [
  {
    id: 'f1',
    question: '¿El Validador lee mis chats personales?',
    answer: 'No. Solo escucha notificaciones de Yape, Plin y bancos peruanos en lista blanca para confirmar pagos reales.'
  },
  {
    id: 'f2',
    question: '¿Cuándo necesito RUC?',
    answer: 'Puedes usar el Validador y el Agente QR solo con tu DNI. Cuando quieras cobrar con tarjeta al 1% y emitir boletas automáticas, formalizas en 2 minutos desde Cuenta.'
  },
  {
    id: 'f3',
    question: '¿Quién emite las boletas electrónicas?',
    answer: 'Kuota Payments las genera automáticamente en cada cobro confirmado para comercios formales. Las encuentras en Ventas → Boletas.'
  }
];

export const ProfileFaqModal: React.FC<{ items: FaqItem[]; onClose: () => void }> = ({ items, onClose }) => (
  <div className="space-y-3">
    <div className="flex items-center justify-between">
      <h4 className="text-base font-black text-[#0b2545]">Preguntas frecuentes</h4>
      <button type="button" onClick={onClose} className="w-7 h-7 rounded-full bg-[#eff3ff] flex items-center justify-center cursor-pointer">
        <X size={16} />
      </button>
    </div>
    <div className="space-y-2.5 text-xs text-[#4a5f7e]">
      {(items.length > 0 ? items : FALLBACK_FAQ).map((item) => (
        <div key={item.id} className="p-3 rounded-2xl bg-[#eff3ff]">
          <p className="font-bold text-[#0b2545]">{item.question}</p>
          <p className="mt-1">{item.answer}</p>
        </div>
      ))}
    </div>
  </div>
);
