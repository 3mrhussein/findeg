import { describe, expect, it, vi } from 'vitest';
import {
  getPartnerUserById,
  verifyUserEmailIfUnset,
  type IdentityExecutor,
} from '../partner-users';

describe('partner-users helpers', () => {
  it('updates emailVerified and updatedAt on the provided executor', async () => {
    const where = vi.fn().mockResolvedValue(undefined);
    const set = vi.fn(() => ({ where }));
    const update = vi.fn(() => ({ set }));
    const executor = { update } as unknown as IdentityExecutor;
    const verifiedAt = new Date('2026-10-14T10:00:00Z');

    await verifyUserEmailIfUnset(executor, 7, verifiedAt);

    expect(update).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith({ emailVerified: verifiedAt, updatedAt: verifiedAt });
    expect(where).toHaveBeenCalledTimes(1);
  });

  it('selects the partner user fields from the provided executor', async () => {
    const row = {
      id: 7,
      email: 'partner@example.com',
      isActive: true,
      authorizationVersion: 3,
    };
    const where = vi.fn().mockResolvedValue([row]);
    const from = vi.fn(() => ({ where }));
    const select = vi.fn(() => ({ from }));
    const executor = { select } as unknown as IdentityExecutor;

    await expect(getPartnerUserById(executor, 7)).resolves.toEqual(row);
    expect(select).toHaveBeenCalledTimes(1);
    expect(from).toHaveBeenCalledTimes(1);
    expect(where).toHaveBeenCalledTimes(1);
  });

  it('returns undefined when no user matches', async () => {
    const where = vi.fn().mockResolvedValue([]);
    const from = vi.fn(() => ({ where }));
    const select = vi.fn(() => ({ from }));
    const executor = { select } as unknown as IdentityExecutor;

    await expect(getPartnerUserById(executor, 999)).resolves.toBeUndefined();
  });
});
