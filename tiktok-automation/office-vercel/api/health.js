export default function handler(_req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    status: 'ok',
    app: 'kuota-growth-office',
    supabaseConfigured: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY),
    authConfigured: Boolean(process.env.OFFICE_PASSWORD || process.env.DASHBOARD_PASSWORD),
    timestamp: new Date().toISOString()
  });
}
