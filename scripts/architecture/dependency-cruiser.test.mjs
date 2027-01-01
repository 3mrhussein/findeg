import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const depcruiseBin = join(repoRoot, 'node_modules/.bin/depcruise');
const configPath = join(repoRoot, '.dependency-cruiser.mjs');

const REAL_TARGETS = [
  'packages',
  'db/src',
  'backend/src',
  'frontend/storefront/src',
  'frontend/dashboard/src',
  'frontend/ui/src',
  'configs/env/src',
];

function runDepcruise(cwd, targets) {
  const result = spawnSync(
    depcruiseBin,
    ['--config', configPath, '--output-type', 'json', ...targets],
    {
      cwd,
      encoding: 'utf8',
      timeout: 60_000,
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  const parsed = result.stdout ? JSON.parse(result.stdout) : null;
  return {
    status: result.status,
    stderr: result.stderr ?? '',
    violations: parsed?.summary?.violations ?? [],
    modules: parsed?.modules ?? [],
    error: parsed?.summary?.error ?? 0,
  };
}

function runDepcruiseCli(cwd, targets) {
  return spawnSync(depcruiseBin, ['--config', configPath, ...targets], {
    cwd,
    encoding: 'utf8',
    timeout: 60_000,
  });
}

function writeFiles(root, files) {
  for (const [relPath, content] of Object.entries(files)) {
    const full = join(root, relPath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
}

/**
 * Builds an isolated mini-monorepo mirroring `@findeg/*` and `@findeg/db/schema/*`
 * exports so negative tests exercise the real `.dependency-cruiser.mjs` without
 * mutating the repository.
 */
function withFixtureRepo(extraFiles, fn) {
  const tmp = mkdtempSync(join(tmpdir(), 'findeg-depcruise-'));
  try {
    const contexts = [
      'catalog',
      'identity',
      'payments',
      'inventory',
      'school-lists',
      'pricing',
      'orders',
      'partners',
    ];
    const baseFiles = {
      'package.json': JSON.stringify({ name: 'fixture', type: 'module' }),
      'db/package.json': JSON.stringify({
        name: '@findeg/db',
        type: 'module',
        exports: Object.fromEntries(
          ['platform', ...contexts].map((ctx) => [
            `./schema/${ctx}`,
            `./src/schema/${ctx}/index.ts`,
          ]),
        ),
      }),
      'db/src/schema/enums.ts': 'export const sharedEnum = true;\n',
      ...Object.fromEntries(
        ['platform', ...contexts].map((ctx) => [
          `db/src/schema/${ctx}/index.ts`,
          `export const ${ctx.replace(/-/g, '_')}Table = true;\n`,
        ]),
      ),
      'frontend/storefront/src/index.ts': 'export const app = true;\n',
      'backend/src/index.ts': 'export const legacy = true;\n',
      'configs/env/src/index.ts': 'export const env = true;\n',
    };

    for (const pkg of ['domain', 'domain-errors', ...contexts]) {
      baseFiles[`packages/${pkg}/package.json`] = JSON.stringify({
        name: `@findeg/${pkg}`,
        type: 'module',
        exports: {
          '.': './src/index.ts',
          './types': './src/types.ts',
        },
      });
      baseFiles[`packages/${pkg}/src/index.ts`] = 'export const value = 1;\n';
      baseFiles[`packages/${pkg}/src/types.ts`] = 'export type Value = number;\n';
    }

    writeFiles(tmp, { ...baseFiles, ...extraFiles });

    // Wire workspace package symlinks inside tmp/node_modules/@findeg/
    const scopeDir = join(tmp, 'node_modules/@findeg');
    mkdirSync(scopeDir, { recursive: true });
    symlinkSync(join(tmp, 'db'), join(scopeDir, 'db'));
    symlinkSync(join(tmp, 'backend'), join(scopeDir, 'backend'));
    for (const pkg of ['domain', 'domain-errors', ...contexts]) {
      symlinkSync(join(tmp, 'packages', pkg), join(scopeDir, pkg));
    }

    return fn(tmp);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function findCrossPackageCycles(modules) {
  const pkgOf = (name) => {
    const match = name.match(/^(packages\/[^/]+|db|backend|frontend\/[^/]+|configs\/[^/]+)/);
    return match ? match[1] : name;
  };
  const adj = new Map();
  for (const mod of modules) {
    const fromPkg = pkgOf(mod.source);
    if (!adj.has(fromPkg)) adj.set(fromPkg, new Set());
    for (const dep of mod.dependencies) {
      if (dep.couldNotResolve || !dep.resolved) continue;
      const toPkg = pkgOf(dep.resolved);
      if (toPkg !== fromPkg && (toPkg.startsWith('packages/') || toPkg === 'db')) {
        adj.get(fromPkg).add(toPkg);
      }
    }
  }
  const cycles = [];
  const state = new Map();
  const stack = [];
  function dfs(node) {
    state.set(node, 1);
    stack.push(node);
    for (const next of adj.get(node) ?? []) {
      const nextState = state.get(next);
      if (nextState === 1) {
        cycles.push([...stack.slice(stack.indexOf(next)), next].join(' -> '));
      } else if (!nextState) {
        dfs(next);
      }
    }
    stack.pop();
    state.set(node, 2);
  }
  for (const node of adj.keys()) {
    if (!state.get(node)) dfs(node);
  }
  return cycles;
}

test('dependency-cruiser passes on the real repository with zero cross-package cycles', () => {
  const result = runDepcruise(repoRoot, REAL_TARGETS);
  assert.equal(
    result.status,
    0,
    `dependency-cruiser failed:\n${JSON.stringify(result.violations, null, 2)}\n${result.stderr}`,
  );
  assert.equal(result.error, 0);
  assert.ok(result.modules.length > 500, 'expected full repository graph to be cruised');
  assert.deepEqual(findCrossPackageCycles(result.modules), []);
});

test('dependency-cruiser permits valid Architecture v2 edges and own schema subpath', () => {
  withFixtureRepo(
    {
      'packages/orders/src/index.ts': [
        "import { value as catalog } from '@findeg/catalog';",
        "import { value as inventory } from '@findeg/inventory';",
        "import { value as pricing } from '@findeg/pricing';",
        "import { value as identity } from '@findeg/identity';",
        "import { value as schoolLists } from '@findeg/school-lists';",
        "import { value as payments } from '@findeg/payments';",
        "import { ordersTable } from '@findeg/db/schema/orders';",
        'export const all = [catalog, inventory, pricing, identity, schoolLists, payments, ordersTable];',
      ].join('\n'),
      'packages/partners/src/index.ts': [
        "import { all } from '@findeg/orders';",
        "import { value as identity } from '@findeg/identity';",
        'export const partner = [all, identity];',
      ].join('\n'),
      'frontend/storefront/src/index.ts':
        "import { partner } from '@findeg/partners';\nimport type { Value } from '@findeg/orders/types';\nexport const ok: [unknown, Value | null] = [partner, null];\n",
    },
    (tmp) => {
      const result = runDepcruise(tmp, ['packages', 'db/src', 'frontend/storefront/src']);
      assert.equal(result.status, 0, JSON.stringify(result.violations, null, 2));
    },
  );
});

test('dependency-cruiser fails closed on reverse DAG edges', () => {
  const forbiddenEdges = [
    ['payments', 'orders', 'dag-payments-allowed-deps'],
    ['identity', 'orders', 'dag-identity-allowed-deps'],
    ['catalog', 'inventory', 'dag-catalog-allowed-deps'],
    ['catalog', 'orders', 'dag-catalog-allowed-deps'],
    ['inventory', 'orders', 'dag-inventory-allowed-deps'],
    ['school-lists', 'orders', 'dag-school-lists-allowed-deps'],
  ];

  for (const [fromPkg, toPkg, expectedRule] of forbiddenEdges) {
    withFixtureRepo(
      {
        [`packages/${fromPkg}/src/index.ts`]: `import { value } from '@findeg/${toPkg}';\nexport { value };\n`,
      },
      (tmp) => {
        const result = runDepcruise(tmp, ['packages']);
        assert.ok(result.error > 0, `expected ${fromPkg} -> ${toPkg} to produce an error`);
        assert.ok(
          result.violations.some((v) => v.rule.name === expectedRule),
          `expected rule ${expectedRule} for ${fromPkg} -> ${toPkg}, got ${JSON.stringify(result.violations)}`,
        );
        if (fromPkg === 'payments' && toPkg === 'orders') {
          const cli = runDepcruiseCli(tmp, ['packages']);
          assert.notEqual(cli.status, 0, 'expected depcruise CLI to exit non-zero on violation');
        }
      },
    );
  }
});

test('dependency-cruiser fails closed on wrong @findeg/db/schema/<other> and db/src/schema/<other> imports', () => {
  withFixtureRepo(
    {
      'packages/orders/src/index.ts':
        "import { identityTable } from '@findeg/db/schema/identity';\nexport { identityTable };\n",
    },
    (tmp) => {
      const result = runDepcruise(tmp, ['packages', 'db/src']);
      assert.ok(result.error > 0);
      assert.ok(
        result.violations.some((v) => v.rule.name === 'db-schema-scope-orders'),
        JSON.stringify(result.violations),
      );
      const cli = runDepcruiseCli(tmp, ['packages', 'db/src']);
      assert.notEqual(cli.status, 0);
    },
  );

  withFixtureRepo(
    {
      'packages/payments/src/index.ts':
        "import { ordersTable } from '../../../db/src/schema/orders/index';\nexport { ordersTable };\n",
    },
    (tmp) => {
      const result = runDepcruise(tmp, ['packages', 'db/src']);
      assert.ok(result.error > 0);
      assert.ok(
        result.violations.some((v) => v.rule.name === 'db-schema-scope-payments'),
        JSON.stringify(result.violations),
      );
    },
  );

  withFixtureRepo(
    {
      'packages/payments/src/index.ts':
        "import { sharedEnum } from '../../../db/src/schema/enums';\nexport { sharedEnum };\n",
    },
    (tmp) => {
      const result = runDepcruise(tmp, ['packages', 'db/src']);
      assert.ok(result.error > 0);
      assert.ok(
        result.violations.some((v) => v.rule.name === 'db-schema-scope-payments'),
        JSON.stringify(result.violations),
      );
    },
  );
});

test('dependency-cruiser fails closed on deep internal imports across contexts and from apps', () => {
  withFixtureRepo(
    {
      'packages/catalog/src/features/secret/index.ts': 'export const secret = 42;\n',
      'packages/orders/src/index.ts':
        "import { secret } from '../../catalog/src/features/secret/index';\nexport { secret };\n",
      'frontend/storefront/src/index.ts':
        "import { secret } from '../../../packages/catalog/src/features/secret/index';\nexport { secret };\n",
    },
    (tmp) => {
      const result = runDepcruise(tmp, ['packages', 'frontend/storefront/src']);
      assert.ok(result.error > 0);
      assert.ok(
        result.violations.some((v) => v.rule.name === 'no-cross-context-internals-across-packages'),
        JSON.stringify(result.violations),
      );
      assert.ok(
        result.violations.some((v) => v.rule.name === 'no-cross-context-internals-from-app'),
        JSON.stringify(result.violations),
      );
    },
  );
});

test('dependency-cruiser fails closed on circular dependencies', () => {
  withFixtureRepo(
    {
      'packages/orders/src/a.ts': "import { b } from './b';\nexport const a = () => b;\n",
      'packages/orders/src/b.ts': "import { a } from './a';\nexport const b = () => a;\n",
    },
    (tmp) => {
      const result = runDepcruise(tmp, ['packages']);
      assert.ok(result.error > 0);
      assert.ok(
        result.violations.some((v) => v.rule.name === 'no-circular'),
        JSON.stringify(result.violations),
      );
    },
  );

  // Also ensure cross-package type-only cycles are caught by the cycle detector.
  withFixtureRepo(
    {
      'packages/orders/src/index.ts':
        "import type { Value } from '@findeg/partners/types';\nexport type OrderValue = Value;\n",
      'packages/partners/src/types.ts':
        "import type { OrderValue } from '@findeg/orders';\nexport type Value = OrderValue;\n",
    },
    (tmp) => {
      const result = runDepcruise(tmp, ['packages']);
      assert.ok(findCrossPackageCycles(result.modules).length > 0);
    },
  );
});

test('dependency-cruiser db-only-l0-deps allows @findeg/domain and @findeg/domain-errors but rejects L2+ packages', () => {
  withFixtureRepo(
    {
      'db/src/schema/enums.ts': [
        "import { value as domain } from '@findeg/domain';",
        "import { value as domainErrors } from '@findeg/domain-errors';",
        'export const sharedEnum = [domain, domainErrors];',
      ].join('\n'),
    },
    (tmp) => {
      const result = runDepcruise(tmp, ['db/src', 'packages']);
      assert.equal(result.status, 0, JSON.stringify(result.violations, null, 2));
    },
  );

  withFixtureRepo(
    {
      'db/src/schema/enums.ts':
        "import { value as catalog } from '@findeg/catalog';\nexport const sharedEnum = catalog;\n",
    },
    (tmp) => {
      const result = runDepcruise(tmp, ['db/src', 'packages']);
      assert.ok(result.error > 0);
      assert.ok(
        result.violations.some((v) => v.rule.name === 'db-only-l0-deps'),
        JSON.stringify(result.violations),
      );
    },
  );
});
