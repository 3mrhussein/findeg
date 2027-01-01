import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const depcruiseBin = path.join(root, 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs');
const depcruiseConfig = path.join(root, '.dependency-cruiser.mjs');

const CONTEXT_DIRS = [
  'packages/catalog/src',
  'packages/inventory/src',
  'packages/pricing/src',
  'packages/identity/src',
  'packages/orders/src',
  'packages/payments/src',
  'packages/school-lists/src',
  'packages/partners/src',
];

function runDepcruise(cwd, targets) {
  const result = spawnSync(
    process.execPath,
    [depcruiseBin, '--config', depcruiseConfig, '--output-type', 'json', ...targets],
    { cwd, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 },
  );
  let report;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    throw new Error(
      `depcruise did not return JSON (status=${result.status}, error=${result.error?.message ?? 'none'}):\n${result.stderr}`,
    );
  }
  const violations = report.summary?.violations ?? [];
  const exitCode = report.summary?.advisedExitCode ?? result.status ?? 0;
  return { status: exitCode, violations, rules: violations.map((v) => v.rule.name), report };
}

function makeFixtureRepo(files, links = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'findeg-depcruise-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  for (const [fromRel, toRel] of links) {
    const full = path.join(dir, fromRel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.symlinkSync(path.join(dir, toRel), full);
  }
  return dir;
}

function collectTsFiles(dir, { excludeTests = true } = {}) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (excludeTests && entry.name === '__tests__') continue;
      results.push(...collectTsFiles(full, { excludeTests }));
    } else if (/\.[cm]?[jt]sx?$/.test(entry.name)) {
      if (excludeTests && /\.(test|spec|integration\.test)\.[cm]?[jt]sx?$/.test(entry.name)) {
        continue;
      }
      results.push(full);
    }
  }
  return results;
}

/**
 * Regression check 1 (#669): Identity must not import Orders (by package or relative path).
 */
function checkNoIdentityOrdersImport(baseDir) {
  const identityDir = path.join(baseDir, 'packages/identity/src');
  const violations = [];
  const pattern =
    /(?:from|import|require)\s*\(?\s*['"`](?:@findeg\/orders(?:\/[^'"`]*)?|(?:\.\.\/)+orders(?:\/[^'"`]*)?)['"`]/g;
  for (const file of collectTsFiles(identityDir)) {
    const text = fs.readFileSync(file, 'utf8');
    const matches = text.match(pattern);
    if (matches) {
      violations.push(`${path.relative(baseDir, file)}: ${matches.join(', ')}`);
    }
  }
  return violations;
}

/**
 * Regression check 2 (#670): Partners must not own or query Identity's `users` table
 * for the two moved operations (`verifyUserEmailIfUnset` and `getPartnerUserById`).
 */
function checkNoPartnersUsersOperations(baseDir) {
  const violations = [];
  const dbPartnersDir = path.join(baseDir, 'db/src/queries/partners');
  for (const file of collectTsFiles(dbPartnersDir)) {
    const text = fs.readFileSync(file, 'utf8');
    if (/\b(?:verifyUserEmailIfUnset|getPartnerUserById)\b/.test(text)) {
      violations.push(
        `${path.relative(baseDir, file)}: defines or references moved Identity user operation`,
      );
    }
  }
  const partnersDir = path.join(baseDir, 'packages/partners/src');
  for (const file of collectTsFiles(partnersDir)) {
    const text = fs.readFileSync(file, 'utf8');
    if (
      /import\s*\{[^}]*\b(?:verifyUserEmailIfUnset|getPartnerUserById)\b[^}]*\}\s*from\s*['"`]@findeg\/db\/queries\/partners['"`]/s.test(
        text,
      )
    ) {
      violations.push(
        `${path.relative(baseDir, file)}: imports moved Identity user operation from @findeg/db/queries/partners`,
      );
    }
    if (/\b(?:function|const)\s+(?:verifyUserEmailIfUnset|getPartnerUserById)\b/.test(text)) {
      violations.push(
        `${path.relative(baseDir, file)}: defines moved Identity user operation locally in Partners`,
      );
    }
  }
  return violations;
}

/**
 * Regression check 3 (#671): Orders must change stock only through `@findeg/inventory`.
 */
function checkNoOrdersDirectStockChanges(baseDir) {
  const ordersDir = path.join(baseDir, 'packages/orders/src');
  const violations = [];
  const checks = [
    {
      label: 'imports @findeg/db/queries/stock-reservations',
      regex:
        /['"`](?:@findeg\/db\/queries\/stock-reservations|(?:\.\.\/)+db\/src\/queries\/stock-reservations)['"`]/,
    },
    {
      label: 'calls stock helper directly on db queries',
      regex:
        /\bqueries\.(?:lockOrderStock|persistOrderStock|reserveOrderStock|consumeOrderStock|releaseOrderStock)\b/,
    },
    {
      label: 'imports inventory/stock tables directly in Orders production code',
      regex:
        /import\s*\{[^}]*\b(?:stockReservations|inventoryBalances|stockMovements)\b[^}]*\}\s*from\s*['"`]@findeg\/db\/schema/s,
    },
  ];
  for (const file of collectTsFiles(ordersDir)) {
    const text = fs.readFileSync(file, 'utf8');
    for (const { label, regex } of checks) {
      if (regex.test(text)) {
        violations.push(`${path.relative(baseDir, file)}: ${label}`);
      }
    }
  }
  return violations;
}

test('dependency-cruiser passes on all 8 bounded contexts with zero violations', () => {
  const result = runDepcruise(root, CONTEXT_DIRS);
  assert.equal(
    result.status,
    0,
    `Expected zero violations, got:\n${JSON.stringify(result.violations, null, 2)}`,
  );
  assert.deepEqual(result.violations, []);
});

test('dependency-cruiser fails on a cross-context dependency cycle', () => {
  const dir = makeFixtureRepo(
    {
      'packages/pricing/package.json': JSON.stringify({
        name: '@findeg/pricing',
        exports: { '.': './src/index.ts', './types': './src/types.ts' },
      }),
      'packages/payments/package.json': JSON.stringify({
        name: '@findeg/payments',
        exports: { '.': './src/index.ts', './types': './src/types.ts' },
      }),
      'packages/pricing/src/index.ts':
        "import { pay } from '@findeg/payments';\nexport const price = () => pay();\n",
      'packages/payments/src/index.ts':
        "import { price } from '@findeg/pricing';\nexport const pay = () => price();\n",
    },
    [
      ['node_modules/@findeg/pricing', 'packages/pricing'],
      ['node_modules/@findeg/payments', 'packages/payments'],
    ],
  );
  try {
    const result = runDepcruise(dir, ['packages/pricing/src', 'packages/payments/src']);
    assert.notEqual(result.status, 0);
    assert.ok(
      result.rules.includes('no-context-cycles-pricing') ||
        result.rules.includes('no-context-cycles-payments'),
      `Expected cycle rule, got: ${JSON.stringify(result.rules)}`,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('dependency-cruiser fails on a deep import by package path', () => {
  const dir = makeFixtureRepo(
    {
      'packages/pricing/package.json': JSON.stringify({
        name: '@findeg/pricing',
        exports: { '.': './src/index.ts', './types': './src/types.ts' },
      }),
      'packages/payments/package.json': JSON.stringify({
        name: '@findeg/payments',
        exports: { '.': './src/index.ts', './types': './src/types.ts' },
      }),
      'packages/payments/src/index.ts': 'export const ok = 1;\n',
      'packages/payments/src/internal.ts': 'export const secret = 2;\n',
      'packages/pricing/src/index.ts':
        "import { secret } from '@findeg/payments/src/internal';\nexport { secret };\n",
    },
    [
      ['node_modules/@findeg/pricing', 'packages/pricing'],
      ['node_modules/@findeg/payments', 'packages/payments'],
    ],
  );
  try {
    const result = runDepcruise(dir, ['packages/pricing/src', 'packages/payments/src']);
    assert.notEqual(result.status, 0);
    assert.ok(
      result.rules.some(
        (r) => r === 'no-deep-import-package-payments' || r === 'no-unresolvable-imports',
      ),
      `Expected deep import or unresolvable rule, got: ${JSON.stringify(result.rules)}`,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('dependency-cruiser fails on a deep import by relative path', () => {
  const dir = makeFixtureRepo({
    'packages/payments/src/index.ts': 'export const ok = 1;\n',
    'packages/payments/src/internal.ts': 'export const secret = 2;\n',
    'packages/pricing/src/index.ts':
      "import { secret } from '../../payments/src/internal';\nexport { secret };\n",
  });
  try {
    const result = runDepcruise(dir, ['packages/pricing/src', 'packages/payments/src']);
    assert.notEqual(result.status, 0);
    assert.ok(
      result.rules.includes('no-deep-import-relative-payments'),
      `Expected no-deep-import-relative-payments, got: ${JSON.stringify(result.rules)}`,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('dependency-cruiser fails loudly on an unresolvable import', () => {
  const dir = makeFixtureRepo({
    'packages/pricing/src/index.ts':
      "import { missing } from './does-not-exist';\nexport { missing };\n",
  });
  try {
    const result = runDepcruise(dir, ['packages/pricing/src']);
    assert.notEqual(result.status, 0);
    assert.ok(
      result.rules.includes('no-unresolvable-imports'),
      `Expected no-unresolvable-imports, got: ${JSON.stringify(result.rules)}`,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('dependency-cruiser allows public package entries and temporary @findeg/db imports', () => {
  const dir = makeFixtureRepo(
    {
      'packages/pricing/package.json': JSON.stringify({
        name: '@findeg/pricing',
        exports: { '.': './src/index.ts', './types': './src/types.ts' },
      }),
      'packages/payments/package.json': JSON.stringify({
        name: '@findeg/payments',
        exports: { '.': './src/index.ts', './types': './src/types.ts' },
      }),
      'db/package.json': JSON.stringify({
        name: '@findeg/db',
        exports: { '.': './src/index.ts' },
      }),
      'db/src/index.ts': 'export const db = {};\n',
      'packages/payments/src/index.ts':
        "import { db } from '@findeg/db';\nexport const pay = () => db;\n",
      'packages/payments/src/types.ts': 'export type PaymentId = number;\n',
      'packages/pricing/src/index.ts':
        "import { pay } from '@findeg/payments';\nimport type { PaymentId } from '@findeg/payments/types';\nexport const run = (id: PaymentId) => ({ id, pay });\n",
    },
    [
      ['node_modules/@findeg/pricing', 'packages/pricing'],
      ['node_modules/@findeg/payments', 'packages/payments'],
      ['node_modules/@findeg/db', 'db'],
    ],
  );
  try {
    const result = runDepcruise(dir, ['packages/pricing/src', 'packages/payments/src']);
    assert.equal(
      result.status,
      0,
      `Expected allowed imports to pass, got:\n${JSON.stringify(result.violations, null, 2)}`,
    );
    assert.deepEqual(result.violations, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('regression checks pass on the clean repository', () => {
  assert.deepEqual(checkNoIdentityOrdersImport(root), []);
  assert.deepEqual(checkNoPartnersUsersOperations(root), []);
  assert.deepEqual(checkNoOrdersDirectStockChanges(root), []);
});

test('regression check 1 fails if Identity imports Orders', () => {
  const dir = makeFixtureRepo({
    'packages/identity/src/features/accounts/helpers.ts':
      "import { OrderService } from '@findeg/orders';\nexport { OrderService };\n",
  });
  try {
    const violations = checkNoIdentityOrdersImport(dir);
    assert.equal(violations.length, 1);
    assert.match(violations[0], /@findeg\/orders/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('regression check 2 fails if Partners touches Identity users for moved operations', () => {
  const dir = makeFixtureRepo({
    'db/src/queries/partners/index.ts':
      'export async function verifyUserEmailIfUnset() {}\nexport async function getPartnerUserById() {}\n',
    'packages/partners/src/helpers/shared/index.ts':
      "import { getPartnerUserById } from '@findeg/db/queries/partners';\nexport { getPartnerUserById };\n",
  });
  try {
    const violations = checkNoPartnersUsersOperations(dir);
    assert.equal(violations.length, 2, JSON.stringify(violations));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('regression check 3 fails if Orders changes stock without Inventory', () => {
  const dir = makeFixtureRepo({
    'packages/orders/src/features/order-acceptance/helpers.ts':
      "import { reserveOrderStock } from '@findeg/db/queries/stock-reservations';\nawait queries.lockOrderStock([], tx);\nimport { stockReservations } from '@findeg/db/schema';\n",
  });
  try {
    const violations = checkNoOrdersDirectStockChanges(dir);
    assert.equal(violations.length, 3, JSON.stringify(violations));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
