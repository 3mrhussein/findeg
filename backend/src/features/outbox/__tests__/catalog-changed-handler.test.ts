import { describe, expect, it, vi } from 'vitest';
import { CATALOG_CHANGED_KIND } from '@findeg/catalog';
import { createCatalogChangedHandler } from '../infrastructure/catalog-changed-handler';

describe('catalog.changed v1 outbox handler', () => {
  it('POSTs JSON payload with x-revalidate-secret to storefront internal URL', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ revalidated: true }), { status: 200 }));
    const writeLog = vi.fn();

    const handler = createCatalogChangedHandler({
      storefrontUrl: 'http://127.0.0.1:3000/',
      revalidateSecret: 'test-revalidate-secret-at-least-32-chars',
      appEnv: 'local',
      fetchFn,
      writeLog,
    });

    const outcome = await handler(
      { scope: 'products', productIds: [7, 8] },
      { rowId: 'row-1', attempt: 1 },
    );
    expect(outcome).toBe('delivered');
    expect(fetchFn).toHaveBeenCalledWith('http://127.0.0.1:3000/api/internal/revalidate', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-revalidate-secret': 'test-revalidate-secret-at-least-32-chars',
      },
      body: JSON.stringify({ scope: 'products', productIds: [7, 8] }),
    });
    expect(writeLog).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(writeLog.mock.calls[0]![0] as string);
    expect(logged).toEqual({
      event: 'catalog.revalidated',
      eventId: 'row-1',
      kind: CATALOG_CHANGED_KIND,
      scope: 'products',
      productCount: 2,
      attempt: 1,
    });
  });

  it('adds Authorization: Basic header on staging when STAGING_BASIC_AUTH_PASSWORD is set', async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));

    const handler = createCatalogChangedHandler({
      storefrontUrl: 'http://127.0.0.1:3000',
      revalidateSecret: 'test-revalidate-secret-at-least-32-chars',
      appEnv: 'staging',
      stagingBasicAuthPassword: 'secret-password',
      fetchFn,
      writeLog: vi.fn(),
    });

    await handler({ scope: 'all', productIds: [] }, { rowId: 'row-2', attempt: 1 });
    const expectedAuth = `Basic ${Buffer.from('staging:secret-password', 'utf8').toString('base64')}`;
    expect(fetchFn).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/api/internal/revalidate',
      expect.objectContaining({
        headers: expect.objectContaining({
          authorization: expectedAuth,
        }),
      }),
    );
  });

  it('throws on non-2xx responses so platform.outbox retries', async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response('bad gateway', { status: 502 }));

    const handler = createCatalogChangedHandler({
      storefrontUrl: 'http://127.0.0.1:3000',
      revalidateSecret: 'test-revalidate-secret-at-least-32-chars',
      fetchFn,
      writeLog: vi.fn(),
    });

    await expect(handler({ scope: 'taxonomy' }, { rowId: 'row-3', attempt: 2 })).rejects.toThrow(
      /502/,
    );
  });

  it('throws on invalid payload schema', async () => {
    const fetchFn = vi.fn();
    const handler = createCatalogChangedHandler({
      storefrontUrl: 'http://127.0.0.1:3000',
      revalidateSecret: 'test-revalidate-secret-at-least-32-chars',
      fetchFn,
      writeLog: vi.fn(),
    });

    await expect(handler({ scope: 'invalid' }, { rowId: 'row-4', attempt: 1 })).rejects.toThrow(
      /Invalid catalog\.changed payload/,
    );
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
