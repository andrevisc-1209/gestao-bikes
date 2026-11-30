/**
 * Content-Security-Policy for the built site, added to index.html as a meta
 * tag at build time (GitHub Pages cannot send headers). It limits scripts to
 * our own files and network calls to our Supabase project, so injected HTML
 * cannot load an attacker's script or send data elsewhere.
 *
 * Not used in `vite dev`: the dev server injects inline scripts for hot reload.
 * frame-ancestors is ignored in a meta tag, so it is left out.
 */
export function buildCsp(supabaseUrl: string | undefined): string {
  let api = 'https://*.supabase.co';
  let ws = 'wss://*.supabase.co';
  try {
    if (supabaseUrl) {
      const { host } = new URL(supabaseUrl);
      api = `https://${host}`;
      ws = `wss://${host}`;
    }
  } catch {
    // keep the wildcard fallback
  }

  return [
    "default-src 'self'",
    "script-src 'self'",
    // Libraries (QR scanner) set style attributes; styles cannot run code.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    'font-src https://fonts.gstatic.com',
    // data: and blob: for photo previews and generated QR codes.
    `img-src 'self' data: blob: ${api}`,
    `connect-src 'self' ${api} ${ws}`,
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}
