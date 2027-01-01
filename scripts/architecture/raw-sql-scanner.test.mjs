import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scanRepositoryRawSql, scanSourceForRawSql } from './raw-sql-scanner.mjs';

test('static raw-SQL scanner passes across packages/*/src, backend/src, and frontend/*/src', () => {
  const result = scanRepositoryRawSql();
  assert.ok(result.fileCount > 100, `expected repository source files, got ${result.fileCount}`);
  assert.deepEqual(result.violations, [], JSON.stringify(result.violations, null, 2));
});

test('flags cross-schema raw SQL inside a non-owning context and in apps/backend', () => {
  const ordersHits = scanSourceForRawSql(
    'export const q = sql`SELECT * FROM identity.users WHERE id = 1`;',
    'packages/orders/src/features/bad/index.ts',
  );
  assert.ok(
    ordersHits.some((v) => v.kind === 'cross_schema_sql' && v.message.includes('identity.users')),
    JSON.stringify(ordersHits),
  );
  assert.ok(
    ordersHits.some(
      (v) => v.kind === 'raw_table_reference' && v.message.includes('identity.users'),
    ),
    JSON.stringify(ordersHits),
  );

  const frontendHits = scanSourceForRawSql(
    "export const run = (tx: any) => tx.execute('SELECT * FROM orders.orders');",
    'frontend/storefront/src/data/bad.ts',
  );
  assert.ok(
    frontendHits.some((v) => v.kind === 'cross_schema_sql' && v.message.includes('orders.orders')),
    JSON.stringify(frontendHits),
  );
});

test('flags retired schema raw SQL in templates, execute calls, and standalone SQL strings', () => {
  for (const code of [
    'export const q = sql`SELECT * FROM sales.orders`;',
    "export const run = (tx: any) => tx.execute('SELECT * FROM school_engine.school_supply_lists');",
    "export const query = 'UPDATE system.audit_log SET actor = null';",
    "export const q = sql.raw('DELETE FROM sales.order_items');",
  ]) {
    const hits = scanSourceForRawSql(code, 'packages/orders/src/features/bad/index.ts');
    assert.ok(
      hits.some((v) => v.kind === 'retired_schema_sql'),
      `expected retired_schema_sql for: ${code} -> ${JSON.stringify(hits)}`,
    );
  }
});

test('flags raw FROM, JOIN, INTO, UPDATE, and DELETE FROM table names inside sql template literals', () => {
  for (const [code, expected] of [
    ['sql`SELECT * FROM products WHERE id = 1`', 'products'],
    [
      'sql`SELECT * FROM ${orders} JOIN order_items ON order_items.order_id = ${orders.id}`',
      'order_items',
    ],
    ["sql`INSERT INTO order_notes (body) VALUES ('hi')`", 'order_notes'],
    ["sql`UPDATE orders SET status = 'paid'`", 'orders'],
    ['sql`DELETE FROM product_variants WHERE id = 1`', 'product_variants'],
  ]) {
    const hits = scanSourceForRawSql(code, 'packages/orders/src/features/bad/index.ts');
    assert.ok(
      hits.some((v) => v.kind === 'raw_table_reference' && v.message.includes(expected)),
      `expected raw_table_reference (${expected}) for: ${code} -> ${JSON.stringify(hits)}`,
    );
  }
});

test('permits typed column/expression fragments, interpolated Drizzle tables, CTEs, and SQL modifiers', () => {
  const validCode = `
    export const name = sql<string>\`coalesce(\${products.localizedName}->>'en', 'Unknown Product')\`;
    export const sold = sql<number>\`sum(\${orderItems.quantity})::int\`;
    export const lower = sql\`lower(\${users.email}) = \${normalized}\`;
    export const trend = sql\`
      with dates as (
        select generate_series(1, 7)::date as date
      ),
      totals as (
        select dates.date, coalesce(sum(\${orders.totalAmount}), 0) as rev
        from dates
        left join \${orders} on \${orders.createdAt} >= dates.date
        group by dates.date
      )
      select * from totals
    \`;
    export const exprs = sql\`
      extract(epoch from \${orders.createdAt}) +
      case when \${orders.id} is not distinct from \${otherId} then 1 else 0 end
    \`;
    // JS comment mentioning from products and sales.orders is ignored by the AST parser.
    export const label = 'system.error occurred while loading settings';
    export const lock = sql\`for update\`;
    export const upsert = sql\`do update set updated_at = now()\`;
  `;
  const hits = scanSourceForRawSql(validCode, 'packages/orders/src/features/ok/helpers.ts');
  assert.deepEqual(hits, [], JSON.stringify(hits, null, 2));
});
