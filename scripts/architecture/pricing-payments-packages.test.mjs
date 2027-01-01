import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { libraryScopes } from '../../configs/library-scopes.mjs';

const root = new URL('../../', import.meta.url);
const rootPath = fileURLToPath(root);
const require = createRequire(new URL('../../packages/domain/package.json', import.meta.url));
const ts = require('typescript');

const PACKAGES = [
  {
    dir: 'packages/pricing',
    name: '@findeg/pricing',
    glossaryLabel: 'Pricing',
    allowedDeps: new Set([
      '@findeg/domain',
      '@findeg/domain-errors',
      '@findeg/platform',
      '@findeg/db',
      'drizzle-orm',
    ]),
    forbiddenDeps: new Set([
      '@findeg/backend',
      '@findeg/orders',
      '@findeg/partners',
      '@findeg/payments',
      '@findeg/dashboard',
      '@findeg/storefront',
      'next',
    ]),
  },
  {
    dir: 'packages/payments',
    name: '@findeg/payments',
    glossaryLabel: 'Payments',
    allowedDeps: new Set([
      '@findeg/domain',
      '@findeg/domain-errors',
      '@findeg/platform',
      '@findeg/db',
      'drizzle-orm',
    ]),
    forbiddenDeps: new Set([
      '@findeg/backend',
      '@findeg/orders',
      '@findeg/partners',
      '@findeg/pricing',
      '@findeg/catalog',
      '@findeg/inventory',
      '@findeg/school-lists',
      '@findeg/dashboard',
      '@findeg/storefront',
      'next',
    ]),
  },
];

const REQUIRED_WORKSPACE_DEPS = new Set([
  '@findeg/domain',
  '@findeg/domain-errors',
  '@findeg/platform',
  '@findeg/db',
]);

for (const pkg of PACKAGES) {
  test(`${pkg.name} publishes root/types with allowed L0–L4 dependencies only`, () => {
    const manifestPath = new URL(`${pkg.dir}/package.json`, root);
    assert.equal(existsSync(manifestPath), true, `${pkg.dir}/package.json must exist`);

    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    assert.equal(manifest.name, pkg.name);
    assert.equal(manifest.private, true);
    assert.equal(manifest.type, 'module');
    assert.equal(manifest.sideEffects, false);
    assert.deepEqual(manifest.exports, {
      '.': './src/index.ts',
      './types': './src/types.ts',
    });

    for (const script of ['lint', 'type-check', 'test', 'test:integration', 'clean']) {
      assert.equal(
        typeof manifest.scripts?.[script],
        'string',
        `${pkg.name} must define script "${script}"`,
      );
    }

    const runtimeDeps = Object.entries(manifest.dependencies ?? {});
    for (const [dep, version] of runtimeDeps) {
      assert.ok(
        pkg.allowedDeps.has(dep),
        `${pkg.name} runtime dependency "${dep}" is not an allowed dependency`,
      );
      if (dep.startsWith('@findeg/')) {
        assert.equal(
          version,
          'workspace:*',
          `${pkg.name} dependency "${dep}" must use workspace:*`,
        );
      }
    }
    for (const requiredDep of REQUIRED_WORKSPACE_DEPS) {
      assert.equal(
        manifest.dependencies?.[requiredDep],
        'workspace:*',
        `${pkg.name} must declare ${requiredDep} at workspace:*`,
      );
    }

    const allDeps = [
      'dependencies',
      'devDependencies',
      'optionalDependencies',
      'peerDependencies',
    ].flatMap((kind) => Object.keys(manifest[kind] ?? {}));
    for (const dep of allDeps) {
      assert.equal(
        pkg.forbiddenDeps.has(dep),
        false,
        `${pkg.name} must not depend on forbidden package "${dep}"`,
      );
    }
  });

  test(`${pkg.name} src/index.ts uses explicit named exports only (no wildcard export *)`, () => {
    const indexPath = path.join(rootPath, pkg.dir, 'src/index.ts');
    const typesPath = path.join(rootPath, pkg.dir, 'src/types.ts');
    assert.equal(existsSync(indexPath), true, `${pkg.dir}/src/index.ts must exist`);
    assert.equal(existsSync(typesPath), true, `${pkg.dir}/src/types.ts must exist`);

    const source = ts.createSourceFile(
      indexPath,
      readFileSync(indexPath, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    const wildcardExports = source.statements.filter(
      (statement) => ts.isExportDeclaration(statement) && !statement.exportClause,
    );
    assert.deepEqual(
      wildcardExports,
      [],
      `${pkg.dir}/src/index.ts must not contain wildcard export * declarations`,
    );
  });

  test(`${pkg.name} is registered in pnpm-workspace.yaml and libraryScopes`, () => {
    const workspaceYaml = readFileSync(new URL('pnpm-workspace.yaml', root), 'utf8');
    assert.match(workspaceYaml, new RegExp(`['"]${pkg.dir}['"]`));
    assert.deepEqual(libraryScopes[pkg.dir], ['src']);
  });
}

test('GLOSSARY-MAP.md links Pricing and Payments glossaries with zero broken links', () => {
  const mapContent = readFileSync(new URL('GLOSSARY-MAP.md', root), 'utf8');

  for (const pkg of PACKAGES) {
    const glossaryPath = new URL(`${pkg.dir}/GLOSSARY.md`, root);
    assert.equal(existsSync(glossaryPath), true, `${pkg.dir}/GLOSSARY.md must exist`);
    assert.ok(readFileSync(glossaryPath, 'utf8').trim().length > 0);
    assert.ok(
      mapContent.includes(`[${pkg.glossaryLabel}](./${pkg.dir}/GLOSSARY.md)`),
      `GLOSSARY-MAP.md must link [${pkg.glossaryLabel}](./${pkg.dir}/GLOSSARY.md)`,
    );
  }

  for (const match of mapContent.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
    const target = match[1];
    if (/^https?:\/\//.test(target)) continue;
    const resolved = path.resolve(rootPath, target);
    assert.equal(existsSync(resolved), true, `GLOSSARY-MAP.md has broken relative link: ${target}`);
  }
});

test('stale ghost package directories and CODEOWNERS reference are absent', () => {
  for (const ghost of ['config', 'env', 'money', 'schema']) {
    assert.equal(
      existsSync(new URL(`packages/${ghost}`, root)),
      false,
      `packages/${ghost} must not exist`,
    );
  }
  const codeowners = readFileSync(new URL('.github/CODEOWNERS', root), 'utf8');
  assert.equal(
    codeowners.includes('/packages/config/'),
    false,
    '.github/CODEOWNERS must not reference stale /packages/config/',
  );
});
