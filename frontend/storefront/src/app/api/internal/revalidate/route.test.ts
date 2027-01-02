import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  revalidateTag: vi.fn(),
  env: {
    REVALIDATE_SECRET: 'test-revalidate-secret-at-least-32-chars',
  },
}));

vi.mock('next/cache', () => ({
  revalidateTag: mocks.revalidateTag,
}));

vi.mock('@findeg/env/backend', () => ({
  env: mocks.env,
}));

import { POST, resolveRevalidateTags, verifyRevalidateSecret } from './route';

describe('POST /api/internal/revalidate', () => {
  beforeEach(() => {
    mocks.revalidateTag.mockReset();
  });

  it('verifies x-revalidate-secret with zero-padded constant-time check', () => {
    expect(verifyRevalidateSecret(null, mocks.env.REVALIDATE_SECRET)).toBe(false);
    expect(verifyRevalidateSecret('', mocks.env.REVALIDATE_SECRET)).toBe(false);
    expect(verifyRevalidateSecret('short', mocks.env.REVALIDATE_SECRET)).toBe(false);
    expect(
      verifyRevalidateSecret(`${mocks.env.REVALIDATE_SECRET}x`, mocks.env.REVALIDATE_SECRET),
    ).toBe(false);
    expect(verifyRevalidateSecret(mocks.env.REVALIDATE_SECRET, mocks.env.REVALIDATE_SECRET)).toBe(
      true,
    );
  });

  it('maps scopes to canonical catalog cache tags', () => {
    expect(resolveRevalidateTags({ scope: 'products', productIds: [1, 2] })).toEqual([
      'catalog:products',
      'catalog:product:1',
      'catalog:product:2',
    ]);
    expect(resolveRevalidateTags({ scope: 'taxonomy' })).toEqual([
      'catalog:taxonomy',
      'catalog:products',
    ]);
    expect(resolveRevalidateTags({ scope: 'all', productIds: [9] })).toEqual([
      'catalog:products',
      'catalog:taxonomy',
      'catalog:product:9',
    ]);
  });

  it('returns 401 when secret header is missing or invalid', async () => {
    const req = new Request('http://localhost:3000/api/internal/revalidate', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-revalidate-secret': 'wrong' },
      body: JSON.stringify({ scope: 'all' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });

  it('returns 400 on invalid JSON or schema payload', async () => {
    const badJson = new Request('http://localhost:3000/api/internal/revalidate', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-revalidate-secret': mocks.env.REVALIDATE_SECRET,
      },
      body: '{invalid',
    });
    expect((await POST(badJson)).status).toBe(400);

    const badScope = new Request('http://localhost:3000/api/internal/revalidate', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-revalidate-secret': mocks.env.REVALIDATE_SECRET,
      },
      body: JSON.stringify({ scope: 'unknown' }),
    });
    expect((await POST(badScope)).status).toBe(400);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });

  it('revalidates mapped tags immediately with { expire: 0 }', async () => {
    const req = new Request('http://localhost:3000/api/internal/revalidate', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-revalidate-secret': mocks.env.REVALIDATE_SECRET,
      },
      body: JSON.stringify({ scope: 'products', productIds: [42] }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      revalidated: true,
      tags: ['catalog:products', 'catalog:product:42'],
    });
    expect(mocks.revalidateTag).toHaveBeenCalledWith('catalog:products', { expire: 0 });
    expect(mocks.revalidateTag).toHaveBeenCalledWith('catalog:product:42', { expire: 0 });
  });
});
