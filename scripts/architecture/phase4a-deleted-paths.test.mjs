import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const SOURCE_EXT_RE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const IGNORED_DIRS = new Set(['node_modules', '.next', 'dist', '.turbo', 'coverage']);

const DELETED_PATHS = [
  'frontend/storefront/src/app/api/v1/brands/route.ts',
  'frontend/storefront/src/app/api/v1/categories/route.ts',
  'packages/catalog/src/features/catalog-cache-tags',
  'packages/catalog/src/features/catalog-fuzzy-search',
  'packages/catalog/src/features/catalog-search-service',
  'packages/catalog/src/features/administration-admin-product-service',
  'db/src/schema/catalog/reviews.ts',
];

const PATTERN_RULES = [
  {
    name: 'inventory-imports-catalog',
    roots: ['packages/inventory/src'],
    exclude: new Set(),
    pattern: /from\s+['"]@findeg\/catalog\b|import\(['"]@findeg\/catalog\b/,
    message: '@findeg/inventory must never import @findeg/catalog (Phase 4a / #653 §10).',
  },
  {
    name: 'storefront-legacy-taxonomy-fetch',
    roots: ['frontend/storefront/src'],
    exclude: new Set(),
    pattern: /\/api\/v1\/(?:brands|categories)\b/,
    message:
      'Storefront must read taxonomy via Server Component props / src/data/catalog/queries.ts instead of /api/v1/{brands,categories}.',
  },
  {
    name: 'dropped-reviews-and-product-attributes-tables',
    roots: ['db/src/schema/catalog'],
    exclude: new Set(),
    pattern: /catalogSchema\.table\(\s*['"](?:reviews|review_helpful_votes|product_attributes)['"]/,
    message:
      'Dropped tables (reviews, review_helpful_votes, product_attributes) must not reappear.',
  },
  {
    name: 'deleted-catalog-cache-tags-or-fuzzy-search',
    roots: ['packages/catalog/src', 'frontend/storefront/src', 'frontend/dashboard/src'],
    exclude: new Set(),
    pattern: /\b(?:catalog-cache-tags|catalog-fuzzy-search|catalog-search-service)\b/,
    message:
      'Deleted catalog modules (catalog-cache-tags, catalog-fuzzy-search, catalog-search-service) must remain absent.',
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

export function scanSourceForPhase4aDeletedPatterns(sourceText, relPath) {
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

test('Phase 4a deleted routes, modules, and schemas remain absent', () => {
  for (const relPath of DELETED_PATHS) {
    assert.equal(
      existsSync(path.join(repoRoot, relPath)),
      false,
      `${relPath} must stay deleted (Phase 4a / #653 §10)`,
    );
  }

  const catalogFeaturesDir = path.join(repoRoot, 'packages/catalog/src/features');
  const entries = readdirSync(catalogFeaturesDir, { withFileTypes: true });
  const legacyAdminDirs = entries
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('administration-'))
    .map((entry) => entry.name);
  assert.deepEqual(
    legacyAdminDirs,
    [],
    `Legacy administration-* directories must remain absent: ${legacyAdminDirs.join(', ')}`,
  );
});

test('Phase 4a deleted imports, fetches, and dropped tables stay absent', () => {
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

  assert.ok(files.length > 50, `expected scanned source files, got ${files.length}`);

  const violations = [];
  for (const file of files) {
    const relPath = path.relative(repoRoot, file).split(path.sep).join('/');
    violations.push(...scanSourceForPhase4aDeletedPatterns(readFileSync(file, 'utf8'), relPath));
  }

  assert.deepEqual(violations, [], JSON.stringify(violations, null, 2));
});

test('Phase 4a deleted-path scanner fails closed on reintroduced patterns', () => {
  const samples = [
    ['packages/inventory/src/read.ts', "import { getProductById } from '@findeg/catalog';"],
    ['frontend/storefront/src/app/Filter.tsx', "fetch('/api/v1/brands?active=true')"],
    ['frontend/storefront/src/app/Filter.tsx', "fetch('/api/v1/categories?type=tree')"],
    ['db/src/schema/catalog/old.ts', "export const reviews = catalogSchema.table('reviews', {});"],
    [
      'db/src/schema/catalog/old.ts',
      "export const productAttributes = catalogSchema.table('product_attributes', {});",
    ],
    [
      'packages/catalog/src/index.ts',
      "export { CACHE_TAGS } from './features/catalog-cache-tags';",
    ],
  ];

  for (const [file, code] of samples) {
    const hits = scanSourceForPhase4aDeletedPatterns(code, file);
    assert.ok(hits.length > 0, `expected violation for ${file}: ${code}`);
  }
});
