import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { noContextThrow } from './rules/no-context-throw.js';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const configsRequire = createRequire(new URL('../../configs/package.json', import.meta.url));
const { ESLint } = configsRequire('eslint');
const tseslint = configsRequire('typescript-eslint');
const ts = configsRequire('typescript');

const allowlistPath = path.join(repoRoot, 'scripts/architecture/no-context-throw-allowlist.json');
const CONTEXT_PACKAGES = [
  'catalog',
  'identity',
  'inventory',
  'orders',
  'partners',
  'payments',
  'pricing',
  'school-lists',
  'platform',
];

function walk(dir, results = []) {
  if (!existsSync(dir)) return results;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', '.next', 'dist'].includes(entry.name)) continue;
      walk(full, results);
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function countThrows(sourceText, relPath) {
  const sourceFile = ts.createSourceFile(relPath, sourceText, ts.ScriptTarget.Latest, true);
  let count = 0;
  function visit(node) {
    if (ts.isThrowStatement(node)) count += 1;
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return count;
}

async function lintSnippet(relPath, code) {
  const eslint = new ESLint({
    cwd: repoRoot,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ['**/*.ts', '**/*.tsx'],
        languageOptions: { parser: tseslint.parser },
        plugins: { findeg: { rules: { 'no-context-throw': noContextThrow } } },
        rules: { 'findeg/no-context-throw': 'error' },
      },
    ],
  });
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, relPath) });
  assert.equal(result.fatalErrorCount, 0, JSON.stringify(result.messages));
  return result.messages.filter((m) => m.ruleId === 'findeg/no-context-throw');
}

test('no-context-throw allowlist matches exact legacy ThrowStatement counts (shrink-only)', () => {
  const allowlist = JSON.parse(readFileSync(allowlistPath, 'utf8'));
  const actual = {};

  for (const pkg of CONTEXT_PACKAGES) {
    for (const full of walk(path.join(repoRoot, 'packages', pkg, 'src'))) {
      const rel = path.relative(repoRoot, full).split(path.sep).join('/');
      if (!rel.endsWith('.ts') && !rel.endsWith('.tsx')) continue;
      if (rel.includes('/__tests__/') || /\.(?:test|spec)\.tsx?$/.test(rel)) continue;
      const count = countThrows(readFileSync(full, 'utf8'), rel);
      if (count > 0) actual[rel] = count;
    }
  }

  for (const [rel, expectedCount] of Object.entries(allowlist)) {
    assert.ok(
      Number.isInteger(expectedCount) && expectedCount > 0,
      `invalid allowlist count for ${rel}: ${expectedCount}`,
    );
    assert.equal(
      existsSync(path.join(repoRoot, rel)),
      true,
      `stale allowlist entry (file deleted): ${rel}`,
    );
    assert.equal(
      actual[rel] ?? 0,
      expectedCount,
      `shrink-only mismatch for ${rel}: allowlisted=${expectedCount}, actual=${actual[rel] ?? 0}`,
    );
  }

  for (const [rel, count] of Object.entries(actual)) {
    assert.equal(
      Object.hasOwn(allowlist, rel),
      true,
      `unallowlisted throw(s) (${count}) found in ${rel}`,
    );
  }
});

test('ESLint findeg/no-context-throw fails closed on seeded raw throws and allows err()/assertInvariant()', async () => {
  const rawError = await lintSnippet(
    'packages/orders/src/features/seeded/index.ts',
    "export function run() { throw new Error('boom'); }",
  );
  assert.equal(rawError.length, 1);
  assert.equal(rawError[0].messageId, 'forbidden');

  const domainError = await lintSnippet(
    'packages/catalog/src/features/seeded/index.ts',
    "import { DomainError } from '@findeg/domain-errors'; export function run() { throw new DomainError('X', 'x'); }",
  );
  assert.equal(domainError.length, 1);
  assert.equal(domainError[0].messageId, 'forbidden');

  const exceeds = await lintSnippet(
    'packages/pricing/src/features/list-offers/index.ts',
    "export function run() { throw new Error('one'); throw new Error('two'); }",
  );
  assert.equal(exceeds.length, 1);
  assert.equal(exceeds[0].messageId, 'exceedsAllowlist');

  const allowed = await lintSnippet(
    'packages/orders/src/features/seeded/index.ts',
    [
      "import { assertInvariant, err, ok } from '@findeg/domain-errors';",
      'export function run(flag: boolean) {',
      "  assertInvariant(flag, 'must be true');",
      "  return flag ? ok(1) : err('INVALID');",
      '}',
    ].join('\n'),
  );
  assert.deepEqual(allowed, []);

  const testFile = await lintSnippet(
    'packages/orders/src/features/seeded/__tests__/seeded.test.ts',
    "export function fail() { throw new Error('allowed in tests'); }",
  );
  assert.deepEqual(testFile, []);
});
