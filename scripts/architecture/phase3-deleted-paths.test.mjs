import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const SOURCE_EXT_RE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const IGNORED_DIRS = new Set(['node_modules', '.next', 'dist', '.turbo', 'coverage']);

const DELETED_FILES = [
  'frontend/storefront/src/app/api/v1/checkout/order/route.ts',
  'frontend/storefront/src/app/api/v1/checkout/validate/route.ts',
  'frontend/storefront/src/app/api/internal/outbox/drain/route.ts',
  'backend/src/features/outbox/application/sweeper-auth.ts',
];

const PATTERN_RULES = [
  {
    name: 'OUTBOX_SWEEPER_SECRET',
    roots: ['configs', 'db', 'packages', 'backend', 'frontend'],
    exclude: new Set(['configs/env/src/__tests__/backend.test.ts']),
    pattern: /\bOUTBOX_SWEEPER_SECRET\b/,
    message: 'OUTBOX_SWEEPER_SECRET must remain removed outside its negative regression test.',
  },
  {
    name: 'drainOutbox',
    roots: ['frontend', 'backend'],
    exclude: new Set(),
    pattern: /after\(\s*\(\)\s*=>\s*drainOutbox\b|\bdrainOutbox\s*\(/,
    message: 'drainOutbox() and after(() => drainOutbox...) must remain removed.',
  },
  {
    name: 'dashboard-jwt-session',
    roots: ['frontend/dashboard/src'],
    exclude: new Set(['frontend/dashboard/src/lib/session.test.ts']),
    pattern: /\b(?:SignJWT|jwtVerify|admin_session)\b/,
    message: 'Dashboard JWT auth (SignJWT, jwtVerify, admin_session) must remain removed.',
  },
  {
    name: 'duplicate-greedy-reservation-loop',
    roots: ['packages/inventory/src', 'packages/orders/src'],
    exclude: new Set(),
    pattern: /\b(?:lockOrderStock|persistOrderStock|reserveOrderStock)\b/,
    message:
      'Legacy reservation helpers (lockOrderStock, persistOrderStock, reserveOrderStock) must remain removed.',
  },
];

function walk(dir, results = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return results;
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
  return results;
}

function matchesRoot(relPath, rootPrefix) {
  return relPath === rootPrefix || relPath.startsWith(`${rootPrefix}/`);
}

/**
 * Scans one source file against all Phase 3 deleted-path pattern rules.
 */
export function scanSourceForPhase3DeletedPatterns(sourceText, relPath) {
  const normalized = relPath.split(path.sep).join('/');
  const lines = sourceText.split(/\r?\n/);
  const violations = [];

  for (const rule of PATTERN_RULES) {
    if (rule.exclude.has(normalized)) continue;
    if (!rule.roots.some((rootPrefix) => matchesRoot(normalized, rootPrefix))) continue;

    for (let index = 0; index < lines.length; index += 1) {
      if (rule.pattern.test(lines[index])) {
        violations.push({
          rule: rule.name,
          file: normalized,
          line: index + 1,
          message: rule.message,
        });
      }
    }
  }

  return violations;
}

test('Phase 3 deleted route and sweeper-auth files remain absent', () => {
  for (const relPath of DELETED_FILES) {
    assert.equal(
      existsSync(path.join(repoRoot, relPath)),
      false,
      `${relPath} must stay deleted (Phase 3 / #652 §9.12)`,
    );
  }
});

test('Phase 3 deleted secrets, drain helpers, dashboard JWT auth, and reservation loops stay absent', () => {
  const uniqueRoots = [...new Set(PATTERN_RULES.flatMap((rule) => rule.roots))];
  const seen = new Set();
  const files = [];
  for (const rootPrefix of uniqueRoots) {
    for (const file of walk(path.join(repoRoot, rootPrefix))) {
      if (!seen.has(file)) {
        seen.add(file);
        files.push(file);
      }
    }
  }

  assert.ok(files.length > 100, `expected scanned source files, got ${files.length}`);

  const violations = [];
  for (const file of files) {
    const relPath = path.relative(repoRoot, file).split(path.sep).join('/');
    violations.push(...scanSourceForPhase3DeletedPatterns(readFileSync(file, 'utf8'), relPath));
  }

  assert.deepEqual(violations, [], JSON.stringify(violations, null, 2));
});

test('Phase 3 deleted-path scanner fails closed on reintroduced patterns', () => {
  const samples = [
    ['backend/src/sweeper.ts', 'const secret = process.env.OUTBOX_SWEEPER_SECRET;'],
    ['frontend/storefront/src/action.ts', 'after(() => drainOutbox({ limit: 10 }));'],
    ['backend/src/features/outbox/factory.ts', 'export function drainOutbox() {}'],
    ['frontend/dashboard/src/lib/auth.ts', 'import { SignJWT, jwtVerify } from "jose";'],
    ['frontend/dashboard/src/lib/cookies.ts', 'cookies().get("admin_session");'],
    ['packages/inventory/src/reserve.ts', 'export function lockOrderStock() {}'],
    ['packages/orders/src/accept.ts', 'await persistOrderStock(tx);'],
    ['packages/orders/src/legacy.ts', 'await reserveOrderStock(tx);'],
  ];

  for (const [file, code] of samples) {
    const hits = scanSourceForPhase3DeletedPatterns(code, file);
    assert.ok(hits.length > 0, `expected violation for ${file}: ${code}`);
  }

  assert.deepEqual(
    scanSourceForPhase3DeletedPatterns(
      'expect("OUTBOX_SWEEPER_SECRET" in env).toBe(false);',
      'configs/env/src/__tests__/backend.test.ts',
    ),
    [],
  );
  assert.deepEqual(
    scanSourceForPhase3DeletedPatterns(
      'mocks.cookieValues.set("admin_session", "legacy-jwt");',
      'frontend/dashboard/src/lib/session.test.ts',
    ),
    [],
  );
});
