import { describe, it, expect } from 'vitest';
import { isRateLimited } from './rateLimit';

describe('isRateLimited', () => {
  it('detects the database rate-limit error', () => {
    expect(isRateLimited({ code: 'P0429', message: 'RATE_LIMITED' })).toBe(true);
    expect(isRateLimited({ message: 'RATE_LIMITED' })).toBe(true);
  });
  it('ignores other errors and no error', () => {
    expect(isRateLimited({ code: '23505', message: 'duplicate key' })).toBe(false);
    expect(isRateLimited(null)).toBe(false);
    expect(isRateLimited(undefined)).toBe(false);
  });
});
