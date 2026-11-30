const PHOTO_PATH = '/storage/v1/object/public/bike-photos/';

/**
 * Returns `url` only when it is an https link into this project's own
 * bike-photos bucket; anything else (another host, javascript:, data:,
 * garbage) returns null. Photo URLs come from public registrations and
 * incident reports, so an attacker could otherwise point the admin's
 * browser at a server of their own.
 */
export function safePhotoUrl(
  url: string | null | undefined,
  supabaseUrl: string | undefined = import.meta.env.VITE_SUPABASE_URL
): string | null {
  if (!url || !supabaseUrl) return null;
  try {
    const parsed = new URL(url);
    const base = new URL(supabaseUrl);
    const ok =
      parsed.protocol === 'https:' &&
      parsed.origin === base.origin &&
      parsed.pathname.startsWith(PHOTO_PATH);
    return ok ? url : null;
  } catch {
    return null;
  }
}
