import { describe, expect, it, vi } from 'vitest';
import {
  findPartnerUserIdsByEmail,
  getPartnerUserById,
  getPartnerUsersByIds,
  verifyUserEmailIfUnset,
  type IdentityExecutor,
  type IdentityTransaction,
} from '../index';

describe('partner-users helpers', () => {
  it('updates emailVerified and updatedAt when unset on the provided transaction', async () => {
    const where = vi.fn().mockResolvedValue(undefined);
    const set = vi.fn(() => ({ where }));
    const update = vi.fn(() => ({ set }));
    const tx = { update } as unknown as IdentityTransaction;
    const verifiedAt = new Date('2026-10-14T10:00:00Z');

    await verifyUserEmailIfUnset(tx, 7, verifiedAt);

    expect(update).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith({ emailVerified: verifiedAt, updatedAt: verifiedAt });
    expect(where).toHaveBeenCalledTimes(1);
  });

  it('selects partner user summary fields by id', async () => {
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

  it('returns undefined when no user matches the id', async () => {
    const where = vi.fn().mockResolvedValue([]);
    const from = vi.fn(() => ({ where }));
    const select = vi.fn(() => ({ from }));
    const executor = { select } as unknown as IdentityExecutor;

    await expect(getPartnerUserById(executor, 404)).resolves.toBeUndefined();
  });

  it('returns an empty list without querying when userIds is empty', async () => {
    const select = vi.fn();
    const executor = { select } as unknown as IdentityExecutor;

    await expect(getPartnerUsersByIds(executor, [])).resolves.toEqual([]);
    expect(select).not.toHaveBeenCalled();
  });

  it('selects batched partner user profiles by ids', async () => {
    const rows = [
      { id: 7, email: 'a@example.com', firstName: 'A', lastName: 'One' },
      { id: 8, email: 'b@example.com', firstName: null, lastName: 'Two' },
    ];
    const where = vi.fn().mockResolvedValue(rows);
    const from = vi.fn(() => ({ where }));
    const select = vi.fn(() => ({ from }));
    const executor = { select } as unknown as IdentityExecutor;

    await expect(getPartnerUsersByIds(executor, [7, 8])).resolves.toEqual(rows);
    expect(select).toHaveBeenCalledTimes(1);
    expect(where).toHaveBeenCalledTimes(1);
  });

  it('finds matching user ids by normalized email', async () => {
    const where = vi.fn().mockResolvedValue([{ id: 7 }, { id: 12 }]);
    const from = vi.fn(() => ({ where }));
    const select = vi.fn(() => ({ from }));
    const executor = { select } as unknown as IdentityExecutor;

    await expect(findPartnerUserIdsByEmail(executor, 'Teacher@Example.com ')).resolves.toEqual([
      7, 12,
    ]);
    expect(select).toHaveBeenCalledTimes(1);
    expect(where).toHaveBeenCalledTimes(1);
  });
});
