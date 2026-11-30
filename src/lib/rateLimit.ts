// The database refuses public registrations, incident reports and bike
// lookups past a per-IP limit (enforce_rate_limit in supabase/schema.sql),
// raising RATE_LIMITED with SQLSTATE P0429.

export const RATE_LIMIT_MESSAGE =
  'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.';

export function isRateLimited(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  return error.code === 'P0429' || (error.message ?? '').includes('RATE_LIMITED');
}
