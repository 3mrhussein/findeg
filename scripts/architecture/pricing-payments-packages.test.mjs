import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);

for (const [dir, name] of [
  ['packages/pricing', '@findeg/pricing'],
  ['packages/payments', '@findeg/payments'],
]) {
  test(`${name} shell package exposes the root/types boundary and no backend dependency`, () => {
    const manifest = JSON.parse(readFileSync(new URL(`${dir}/package.json`, root), 'utf8'));
    assert.equal(manifest.name, name);
    assert.deepEqual(manifest.exports, { '.': './src/index.ts', './types': './src/types.ts' });
    assert.equal(manifest.dependencies?.['@findeg/backend'], undefined);
    assert.equal(manifest.devDependencies?.['@findeg/backend'], undefined);
    assert.equal(existsSync(new URL(`${dir}/src/index.ts`, root)), true);
    assert.equal(existsSync(new URL(`${dir}/src/types.ts`, root)), true);
  });
}
