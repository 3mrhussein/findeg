import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { completeScopes } from '../../configs/eslint/standards.js';
import { libraryScopes } from '../../configs/library-scopes.mjs';

const root = new URL('../../', import.meta.url);
const rootPath = fileURLToPath(root);
const require = createRequire(new URL('../../packages/domain/package.json', import.meta.url));
const ts = require('typescript');

const PKG_DIR = 'packages/platform';
const PKG_NAME = '@findeg/platform';

const ALLOWED_RUNTIME_DEPS = new Set([
  '@findeg/db',
  '@findeg/domain',
  '@findeg/domain-errors',
  '@findeg/env',
  'drizzle-orm',
  'zod',
]);

const FORBIDDEN_DEPS = new Set([
  '@findeg/backend',
  '@findeg/catalog',
  '@findeg/identity',
  '@findeg/inventory',
  '@findeg/orders',
  '@findeg/partners',
  '@findeg/payments',
  '@findeg/pricing',
  '@findeg/school-lists',
  '@findeg/dashboard',
  '@findeg/storefront',
  'next',
]);

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

test(`${PKG_NAME} publishes required subpaths with L0/L1 dependencies only`, () => {
  const manifestPath = new URL(`${PKG_DIR}/package.json`, root);
  assert.equal(existsSync(manifestPath), true);

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.name, PKG_NAME);
  assert.equal(manifest.private, true);
  assert.equal(manifest.type, 'module');
  assert.equal(manifest.sideEffects, false);
  assert.deepEqual(manifest.exports, {
    '.': './src/index.ts',
    './types': './src/types.ts',
    './contracts': './src/features/contracts/index.ts',
    './ports': './src/features/ports/index.ts',
    './worker': './src/features/worker/index.ts',
  });

  for (const script of ['lint', 'type-check', 'test', 'test:integration', 'clean']) {
    assert.equal(typeof manifest.scripts?.[script], 'string', `missing script "${script}"`);
  }

  for (const dep of Object.keys(manifest.dependencies ?? {})) {
    assert.equal(ALLOWED_RUNTIME_DEPS.has(dep), true, `unexpected runtime dep "${dep}"`);
  }

  const allDeps = [
    'dependencies',
    'devDependencies',
    'optionalDependencies',
    'peerDependencies',
  ].flatMap((kind) => Object.keys(manifest[kind] ?? {}));
  for (const dep of allDeps) {
    assert.equal(FORBIDDEN_DEPS.has(dep), false, `forbidden dep "${dep}"`);
  }
});

test(`${PKG_NAME} src/index.ts uses explicit named exports only (no wildcard export *)`, () => {
  const indexPath = path.join(rootPath, PKG_DIR, 'src/index.ts');
  const source = ts.createSourceFile(
    indexPath,
    readFileSync(indexPath, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const wildcardExports = source.statements.filter(
    (statement) => ts.isExportDeclaration(statement) && !statement.exportClause,
  );
  assert.deepEqual(wildcardExports, []);
});

test(`${PKG_NAME} imports only @findeg/db/schema/platform (no root barrel, no .query.*, connection-free root)`, () => {
  const srcDir = path.join(rootPath, PKG_DIR, 'src');
  const indexPath = path.join(srcDir, 'index.ts');
  const indexSource = ts.createSourceFile(
    indexPath,
    readFileSync(indexPath, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const eagerConnectionImports = indexSource.statements.filter(
    (statement) =>
      (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text === '@findeg/db/connection',
  );
  assert.deepEqual(
    eagerConnectionImports,
    [],
    'src/index.ts must not eagerly import @findeg/db/connection',
  );

  for (const file of sourceFiles(srcDir)) {
    const rel = path.relative(rootPath, file);
    const content = readFileSync(file, 'utf8');
    const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);

    function visit(node) {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        const spec = node.moduleSpecifier.text;
        assert.notEqual(spec, '@findeg/db', `${rel}: forbidden root @findeg/db import`);
        assert.notEqual(
          spec,
          '@findeg/db/schema',
          `${rel}: forbidden root @findeg/db/schema barrel import`,
        );
        if (spec.startsWith('@findeg/db/schema/')) {
          assert.equal(
            spec,
            '@findeg/db/schema/platform',
            `${rel}: forbidden schema subpath "${spec}"`,
          );
        }
        assert.equal(
          spec === 'next' || spec.startsWith('next/'),
          false,
          `${rel}: @findeg/platform must never import Next.js ("${spec}")`,
        );
      }

      if (
        ts.isPropertyAccessExpression(node) &&
        node.name.text === 'query' &&
        ts.isPropertyAccessExpression(node.parent)
      ) {
        assert.fail(`${rel}: forbidden Drizzle .query.* relational API usage`);
      }

      ts.forEachChild(node, visit);
    }

    visit(source);
  }
});

test(`${PKG_NAME} is registered in pnpm-workspace.yaml, libraryScopes, and completeScopes`, () => {
  const workspaceYaml = readFileSync(new URL('pnpm-workspace.yaml', root), 'utf8');
  assert.match(workspaceYaml, /['"]packages\/platform['"]/);
  assert.deepEqual(libraryScopes[PKG_DIR], ['src']);
  assert.equal(completeScopes.includes(PKG_DIR), true);
});
