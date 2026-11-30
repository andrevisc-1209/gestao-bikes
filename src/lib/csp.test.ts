import { describe, it, expect } from 'vitest';
import { buildCsp } from './csp';

describe('buildCsp', () => {
  it('allows only our own scripts', () => {
    expect(buildCsp('https://proj.supabase.co')).toContain("script-src 'self';");
  });
  it('limits network calls to this Supabase project', () => {
    const csp = buildCsp('https://proj.supabase.co');
    expect(csp).toContain("connect-src 'self' https://proj.supabase.co wss://proj.supabase.co");
    expect(csp).toContain('img-src \'self\' data: blob: https://proj.supabase.co');
  });
  it('falls back to any Supabase host when the URL is missing or broken', () => {
    expect(buildCsp(undefined)).toContain('https://*.supabase.co');
    expect(buildCsp('not a url')).toContain('https://*.supabase.co');
  });
  it('blocks plugins and base-tag hijacking', () => {
    const csp = buildCsp('https://proj.supabase.co');
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
  });
});
