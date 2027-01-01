import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionPayload } from '@findeg/identity';

const mocks = vi.hoisted(() => ({
  getProfile: vi.fn(),
  listForCustomer: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/session', () => ({ getSession: vi.fn() }));
vi.mock('@findeg/backend/features/outbox', () => ({
  enqueue: vi.fn(),
  requireGuestAccessSecret: vi.fn(),
}));
vi.mock('@findeg/backend/features/core', () => ({
  createGuestOrderTokens: vi.fn(),
}));
vi.mock('@findeg/identity', () => ({
  createIdentityServices: () => ({
    userService: { getProfile: mocks.getProfile },
  }),
}));
vi.mock('@findeg/orders', () => ({
  GUEST_ORDER_COOKIE: 'guest_order',
  createGuestAccessService: vi.fn(),
  createOrders: () => ({
    listForCustomer: mocks.listForCustomer,
    latestShippingAddress: vi.fn(),
    get: vi.fn(),
  }),
}));

import { getCustomerAccount } from './queries';

describe('getCustomerAccount', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('composes profile from Identity and orders from Orders in the storefront seam', async () => {
    const user = { id: 7, email: 'customer@example.com', firstName: 'Nadia', lastName: 'Ali' };
    const orders = [{ id: 101, status: 'confirmed' }];
    mocks.getProfile.mockResolvedValue(user);
    mocks.listForCustomer.mockResolvedValue(orders);

    const session = { userId: 7 } as SessionPayload;
    await expect(getCustomerAccount(session)).resolves.toEqual({ user, orders });
    expect(mocks.getProfile).toHaveBeenCalledWith(7);
    expect(mocks.listForCustomer).toHaveBeenCalledWith(7);
  });
});
