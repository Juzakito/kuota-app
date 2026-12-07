// Detección de buzón de voz / contestadora (AMD) especializada para operadores de Perú:
// Claro, Movistar, Entel, Bitel y operadores fijos/PBX peruanos.

export interface PeruAmdEvaluation {
  result: 'HUMAN' | 'MACHINE' | 'UNKNOWN';
  confidence: number;
  carrier: 'CLARO' | 'MOVISTAR' | 'ENTEL' | 'BITEL' | 'GENERIC_VOICEMAIL' | null;
  matched_phrase: string | null;
}

const VOICEMAIL_PATTERNS: { re: RegExp; carrier: PeruAmdEvaluation['carrier']; weight: number }[] = [
  { re: /el\s+n[uú]mero\s+(al\s+que|que)\s+(usted\s+)?llama\s+(no\s+se\s+encuentra|est[aá]\s+apagado|no\s+est[aá]\s+disponible)/i, carrier: 'CLARO', weight: 0.96 },
  { re: /casilla\s+de\s+voz/i, carrier: 'CLARO', weight: 0.95 },
  { re: /buz[oó]n\s+de\s+voz/i, carrier: 'MOVISTAR', weight: 0.96 },
  { re: /movistar\s+(le\s+)?informa|tel[eé]fono\s+movistar/i, carrier: 'MOVISTAR', weight: 0.93 },
  { re: /entel\s+(le\s+)?informa|casilla\s+entel/i, carrier: 'ENTEL', weight: 0.93 },
  { re: /bitel\s+(le\s+)?informa|buz[oó]n\s+bitel/i, carrier: 'BITEL', weight: 0.93 },
  { re: /despu[eé]s\s+del\s+(tono|pitido|b[ií]p)/i, carrier: 'GENERIC_VOICEMAIL', weight: 0.95 },
  { re: /deje\s+su\s+mensaje|grabe\s+su\s+mensaje/i, carrier: 'GENERIC_VOICEMAIL', weight: 0.94 },
  { re: /la\s+llamada\s+ser[aá]\s+transferida\s+al\s+buz[oó]n|transferida\s+a\s+la\s+casilla/i, carrier: 'GENERIC_VOICEMAIL', weight: 0.96 },
  { re: /fuera\s+del?\s+[aá]rea\s+de\s+cobertura|tel[eé]fono\s+apagado\s+o\s+fuera/i, carrier: 'GENERIC_VOICEMAIL', weight: 0.94 },
  { re: /no\s+puede\s+atender\s+su\s+llamada\s+en\s+este\s+momento/i, carrier: 'GENERIC_VOICEMAIL', weight: 0.92 },
  { re: /persona\s+llamada\s+no\s+contesta|abonado\s+no\s+disponible/i, carrier: 'GENERIC_VOICEMAIL', weight: 0.9 }
];

const HUMAN_GREETING_RE = /\b(al[oó]|buen[ao]s|d[ií]game|s[ií]\??|qui[eé]n\s+habla|con\s+qui[eé]n|ferreter[ií]a|hola)\b/i;

/**
 * Clasifica si una transcripción corresponde a un buzón de voz de operadores peruanos o a una persona real.
 */
export function detectPeruVoicemailFromText(transcript: string): PeruAmdEvaluation {
  const clean = String(transcript || '').trim();
  if (!clean) {
    return { result: 'UNKNOWN', confidence: 0, carrier: null, matched_phrase: null };
  }
  for (const p of VOICEMAIL_PATTERNS) {
    const m = p.re.exec(clean);
    if (m) {
      return {
        result: 'MACHINE',
        confidence: p.weight,
        carrier: p.carrier,
        matched_phrase: m[0]
      };
    }
  }
  if (HUMAN_GREETING_RE.test(clean) && clean.length >= 6) {
    return { result: 'HUMAN', confidence: 0.85, carrier: null, matched_phrase: null };
  }
  return { result: 'UNKNOWN', confidence: 0.3, carrier: null, matched_phrase: null };
}
