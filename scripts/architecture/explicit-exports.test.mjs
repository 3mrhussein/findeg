import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const configsRequire = createRequire(new URL('../../configs/package.json', import.meta.url));
const ts = configsRequire('typescript');

/**
 * Context and platform entry points that must expose explicit named exports only.
 * `packages/domain/src/index.ts` is intentionally excluded because `@findeg/domain`
 * is the shared pure L0 domain package rather than a bounded context package.
 */
const CONTEXT_ENTRY_POINTS = [
  'packages/catalog/src/index.ts',
  'packages/identity/src/index.ts',
  'packages/inventory/src/index.ts',
  'packages/orders/src/index.ts',
  'packages/partners/src/index.ts',
  'packages/payments/src/index.ts',
  'packages/pricing/src/index.ts',
  'packages/school-lists/src/index.ts',
  'packages/platform/src/index.ts',
  'packages/domain-errors/src/index.ts',
];

/**
 * Finds wildcard `export * from '...'` declarations (including `export type * from '...'`)
 * via the TypeScript AST. Namespace re-exports (`export * as ns from '...'`) are explicit
 * named bindings and therefore allowed.
 */
export function findWildcardExports(sourceText, relPath) {
  const sourceFile = ts.createSourceFile(relPath, sourceText, ts.ScriptTarget.Latest, true);
  const violations = [];
  for (const statement of sourceFile.statements) {
    if (ts.isExportDeclaration(statement) && !statement.exportClause) {
      const line =
        sourceFile.getLineAndCharacterOfPosition(statement.getStart(sourceFile)).line + 1;
      const specifier =
        statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)
          ? statement.moduleSpecifier.text
          : '<unknown>';
      violations.push({
        file: relPath,
        line,
        specifier,
        message: `Wildcard export "* from '${specifier}'" is forbidden on context src/index.ts; use explicit named exports.`,
      });
    }
  }
  return violations;
}

test('all bounded context and platform src/index.ts files use explicit named exports only', () => {
  const violations = [];
  for (const relPath of CONTEXT_ENTRY_POINTS) {
    const content = readFileSync(path.join(repoRoot, relPath), 'utf8');
    violations.push(...findWildcardExports(content, relPath));
  }
  assert.deepEqual(violations, [], JSON.stringify(violations, null, 2));
});

test('seeded wildcard export * declarations fail closed while named and namespace exports pass', () => {
  const wildcard = findWildcardExports(
    "export * from './features/foo';\nexport type * from './types';\n",
    'packages/orders/src/index.ts',
  );
  assert.equal(wildcard.length, 2);
  assert.equal(wildcard[0].specifier, './features/foo');
  assert.equal(wildcard[1].specifier, './types');

  const valid = findWildcardExports(
    [
      "export { createOrders } from './helpers';",
      "export type { Order } from './types';",
      "export * as orderEvents from './features/order-events';",
    ].join('\n'),
    'packages/orders/src/index.ts',
  );
  assert.deepEqual(valid, []);
});
