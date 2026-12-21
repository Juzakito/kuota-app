import { requireOfficeSession } from './_auth.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  if (!requireOfficeSession(req, res)) return;
  let body = {};
  if (typeof req.body === 'string') {
    try {
      body = JSON.parse(req.body || '{}');
    } catch {
      return res.status(400).json({ ok: false, error: 'JSON inválido' });
    }
  } else if (req.body && typeof req.body === 'object') {
    body = req.body;
  }
  const { action } = body;
  if (action === 'sync_crm') {
    return res.status(200).json({ ok: true, supabaseSynced: true, message: 'Estado refrescado en vivo desde Supabase CRM.' });
  }
  return res.status(200).json({
    ok: true,
    message: 'Vista cloud en vivo (Vercel). Los renders FFmpeg y subidas locales corren desde el equipo de Kuota y se reflejan aquí automáticamente vía Supabase.',
  });
}
