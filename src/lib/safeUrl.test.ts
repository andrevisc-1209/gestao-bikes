import { describe, it, expect } from 'vitest';
import { safePhotoUrl } from './safeUrl';

const BASE = 'https://proj.supabase.co';
const PHOTO = `${BASE}/storage/v1/object/public/bike-photos/bikes/a.jpg`;

describe('safePhotoUrl', () => {
  it("accepts a photo in this project's bucket", () => {
    expect(safePhotoUrl(PHOTO, BASE)).toBe(PHOTO);
  });
  it('rejects another host', () => {
    expect(safePhotoUrl('https://evil.example/storage/v1/object/public/bike-photos/a.jpg', BASE)).toBeNull();
  });
  it('rejects another Supabase project', () => {
    expect(safePhotoUrl(PHOTO.replace('proj', 'attacker'), BASE)).toBeNull();
  });
  it('rejects other paths on the same host', () => {
    expect(safePhotoUrl(`${BASE}/rest/v1/bikes`, BASE)).toBeNull();
  });
  it('rejects http', () => {
    expect(safePhotoUrl(PHOTO.replace('https:', 'http:'), BASE)).toBeNull();
  });
  it('rejects javascript: and data: URLs', () => {
    expect(safePhotoUrl('javascript:alert(1)', BASE)).toBeNull();
    expect(safePhotoUrl('data:text/html,<script>alert(1)</script>', BASE)).toBeNull();
  });
  it('rejects garbage without throwing', () => {
    expect(safePhotoUrl('not a url', BASE)).toBeNull();
  });
  it('returns null for null, undefined, empty, or no project URL', () => {
    expect(safePhotoUrl(null, BASE)).toBeNull();
    expect(safePhotoUrl(undefined, BASE)).toBeNull();
    expect(safePhotoUrl('', BASE)).toBeNull();
    expect(safePhotoUrl(PHOTO, undefined)).toBeNull();
  });
});
