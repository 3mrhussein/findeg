import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const configsRequire = createRequire(new URL('../../configs/package.json', import.meta.url));
const ts = configsRequire('typescript');

const EXPECTED_DB_EXPORTS = [
  './connection',
  './schema/catalog',
  './schema/identity',
  './schema/inventory',
  './schema/orders',
  './schema/partners',
  './schema/payments',
  './schema/platform',
  './schema/pricing',
  './schema/school-lists',
  './types',
  './types/common',
  './types/enum-values',
];

const DELETED_LEGACY_PATHS = [
  'db/src/queries',
  'db/src/schema/index.ts',
  'db/src/schema/relations.ts',
  'db/src/index.ts',
];

const SCAN_ROOTS = ['configs', 'db', 'packages', 'backend', 'frontend'];
const SOURCE_EXT_RE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const IGNORED_DIRS = new Set(['node_modules', '.next', 'dist', '.turbo', 'coverage']);

function collectSourceFiles(rootDir, results = []) {
  for (const scanRoot of SCAN_ROOTS) {
    walk(path.join(rootDir, scanRoot), results);
  }
  return results;
}

function walk(dir, results) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      walk(full, results);
    } else if (entry.isFile() && SOURCE_EXT_RE.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      results.push(full);
    }
  }
}

function isLegacyDbSpecifier(spec) {
  return (
    spec === '@findeg/db' || spec === '@findeg/db/schema' || spec.startsWith('@findeg/db/queries')
  );
}

/**
 * Scans a TypeScript/JavaScript source string for Drizzle `.query.<tableName>.(findFirst|findMany)`
 * calls and forbidden legacy `@findeg/db`, `@findeg/db/schema`, or `@findeg/db/queries*` imports.
 */
export function scanSourceForDbSurfaceViolations(sourceText, relPath) {
  const kind =
    relPath.endsWith('.tsx') || relPath.endsWith('.jsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(relPath, sourceText, ts.ScriptTarget.Latest, true, kind);
  const violations = [];

  function lineOf(node) {
    return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
  }

  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      (node.expression.name.text === 'findFirst' || node.expression.name.text === 'findMany') &&
      ts.isPropertyAccessExpression(node.expression.expression) &&
      ts.isPropertyAccessExpression(node.expression.expression.expression) &&
      node.expression.expression.expression.name.text === 'query'
    ) {
      const tableName = node.expression.expression.name.text;
      const method = node.expression.name.text;
      violations.push({
        kind: 'drizzle_dot_query',
        file: relPath,
        line: lineOf(node),
        message: `Forbidden Drizzle relational query API ".query.${tableName}.${method}()" (use typed select().from().where() instead).`,
      });
    }

    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      isLegacyDbSpecifier(node.moduleSpecifier.text)
    ) {
      violations.push({
        kind: 'legacy_db_import',
        file: relPath,
        line: lineOf(node),
        message: `Forbidden legacy "${node.moduleSpecifier.text}" import (use @findeg/db/schema/<ctx>, @findeg/db/connection, or @findeg/db/types*).`,
      });
    }

    if (
      ts.isCallExpression(node) &&
      ((ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'vi' &&
        (node.expression.name.text === 'mock' || node.expression.name.text === 'doMock')) ||
        node.expression.kind === ts.SyntaxKind.ImportKeyword) &&
      node.arguments.length > 0 &&
      ts.isStringLiteral(node.arguments[0]) &&
      isLegacyDbSpecifier(node.arguments[0].text)
    ) {
      violations.push({
        kind: 'legacy_db_import',
        file: relPath,
        line: lineOf(node),
        message: `Forbidden legacy "${node.arguments[0].text}" dynamic import or mock.`,
      });
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return violations;
}

test('legacy @findeg/db query directory, root schema barrel, relations, and root entry are deleted', () => {
  for (const relPath of DELETED_LEGACY_PATHS) {
    assert.equal(existsSync(path.join(repoRoot, relPath)), false, `${relPath} must be deleted`);
  }
});

test('@findeg/db package.json exports only connection, types*, and the 9 schema/<ctx> subpaths', () => {
  const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'db/package.json'), 'utf8'));
  const exportKeys = Object.keys(pkg.exports ?? {}).sort();
  assert.deepEqual(exportKeys, EXPECTED_DB_EXPORTS);
});

test('repository has zero Drizzle .query.* calls and zero legacy @findeg/db barrel/query imports', () => {
  const files = collectSourceFiles(repoRoot);
  assert.ok(files.length > 200, `expected repository source files, got ${files.length}`);
  const violations = [];
  for (const file of files) {
    const rel = path.relative(repoRoot, file).split(path.sep).join('/');
    violations.push(...scanSourceForDbSurfaceViolations(readFileSync(file, 'utf8'), rel));
  }
  assert.deepEqual(violations, [], JSON.stringify(violations, null, 2));
});

test('seeded .query.* calls and legacy @findeg/db imports fail closed', () => {
  const dotQuery = scanSourceForDbSurfaceViolations(
    'export const find = (db: any) => db.query.roles.findFirst({ where: true });',
    'db/seeds/seeded-violation.ts',
  );
  assert.equal(dotQuery.length, 1);
  assert.equal(dotQuery[0].kind, 'drizzle_dot_query');

  const dotQueryMany = scanSourceForDbSurfaceViolations(
    'export const list = (tx: any) => tx.query.orders.findMany();',
    'packages/orders/src/seeded-violation.ts',
  );
  assert.equal(dotQueryMany.length, 1);
  assert.equal(dotQueryMany[0].kind, 'drizzle_dot_query');

  for (const code of [
    "import { products } from '@findeg/db/schema';",
    "import { PERMISSION_CODES } from '@findeg/db';",
    "import { orderQueries } from '@findeg/db/queries';",
    "const mod = import('@findeg/db/queries/outbox');",
    "vi.mock('@findeg/db/schema', () => ({}));",
  ]) {
    const hits = scanSourceForDbSurfaceViolations(code, 'packages/orders/src/seeded-violation.ts');
    assert.ok(
      hits.some((hit) => hit.kind === 'legacy_db_import'),
      `expected legacy_db_import for: ${code}`,
    );
  }

  const valid = scanSourceForDbSurfaceViolations(
    [
      "import { orders } from '@findeg/db/schema/orders';",
      "import { db } from '@findeg/db/connection';",
      "import type { StoredShippingAddress } from '@findeg/db/types';",
      'export const load = () => db.select().from(orders).limit(1);',
    ].join('\n'),
    'packages/orders/src/valid.ts',
  );
  assert.deepEqual(valid, []);
});
