import { beforeEach, describe, expect, it, vi } from 'vitest';

const platformMocks = vi.hoisted(() => ({
  record: vi.fn(),
  enqueue: vi.fn(),
}));

vi.mock('@findeg/platform', () => ({
  audit: { record: platformMocks.record },
  outbox: { enqueue: platformMocks.enqueue },
}));

import {
  CATALOG_CHANGED_KIND,
  catalogChangedId,
  enqueueCatalogChanged,
  recordCatalogMutation,
} from '../index';

describe('catalog.changed v1 events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uses the canonical catalog.changed kind and deterministic ids', () => {
    expect(CATALOG_CHANGED_KIND).toBe('catalog.changed');
    expect(catalogChangedId('products', 'audit-42')).toBe('catalog.changed:products:audit-42');
    expect(catalogChangedId('taxonomy', 'rev-1')).toBe('catalog.changed:taxonomy:rev-1');
    expect(catalogChangedId('all', 'seed')).toBe('catalog.changed:all:seed');
  });

  it('enqueues deduplicated, sorted productIds in platform.outbox', async () => {
    const fakeTx = {} as Parameters<typeof enqueueCatalogChanged>[0];
    platformMocks.enqueue.mockResolvedValueOnce({ enqueued: true });

    await enqueueCatalogChanged(fakeTx, {
      scope: 'products',
      productIds: [9, 2, 9, 5],
      eventKey: 'audit-7',
    });

    expect(platformMocks.enqueue).toHaveBeenCalledWith(fakeTx, {
      id: 'catalog.changed:products:audit-7',
      kind: 'catalog.changed',
      payload: {
        scope: 'products',
        productIds: [2, 5, 9],
      },
    });
  });

  it('records audit_log and enqueues catalog.changed keyed by audit id when eventKey is omitted', async () => {
    const fakeTx = {} as Parameters<typeof recordCatalogMutation>[0];
    const now = new Date('2027-01-01T10:00:00.000Z');
    platformMocks.record.mockResolvedValueOnce({ id: 99 });
    platformMocks.enqueue.mockResolvedValueOnce({ enqueued: true });

    await recordCatalogMutation(fakeTx, {
      actor: { userId: 7 },
      entityType: 'product',
      entityId: '12',
      action: 'update',
      oldValues: { isActive: false },
      newValues: { isActive: true },
      scope: 'products',
      productIds: [12],
      now,
    });

    expect(platformMocks.record).toHaveBeenCalledWith(fakeTx, {
      adminUserId: 7,
      entityType: 'product',
      entityId: '12',
      action: 'update',
      oldValues: { isActive: false },
      newValues: { isActive: true },
      createdAt: now,
    });
    expect(platformMocks.enqueue).toHaveBeenCalledWith(fakeTx, {
      id: 'catalog.changed:products:audit-99',
      kind: 'catalog.changed',
      payload: {
        scope: 'products',
        productIds: [12],
      },
    });
  });

  it('prefers caller-supplied actor.eventKey for idempotent retries', async () => {
    const fakeTx = {} as Parameters<typeof recordCatalogMutation>[0];
    platformMocks.record.mockResolvedValueOnce({ id: 101 });
    platformMocks.enqueue.mockResolvedValueOnce({ enqueued: true });

    await recordCatalogMutation(fakeTx, {
      actor: { userId: 7, eventKey: 'req-abc' },
      entityType: 'category',
      entityId: '3',
      action: 'create',
      newValues: { slug: 'pens' },
      scope: 'taxonomy',
      productIds: [],
      now: new Date('2027-01-01T10:00:00.000Z'),
    });

    expect(platformMocks.enqueue).toHaveBeenCalledWith(fakeTx, {
      id: 'catalog.changed:taxonomy:req-abc',
      kind: 'catalog.changed',
      payload: {
        scope: 'taxonomy',
        productIds: [],
      },
    });
  });
});
