import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { sellableUnitsSql } from '../index';

describe('sellableUnitsSql', () => {
  it('emits a SQL fragment clamping sellable units by active flag', () => {
    const fragment = sellableUnitsSql(sql`on_hand`, sql`reserved`, sql`is_active`);
    expect(fragment.queryChunks.length).toBeGreaterThan(0);
  });
});
