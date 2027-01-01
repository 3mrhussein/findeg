import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const configsRequire = createRequire(new URL('../../configs/package.json', import.meta.url));
const ts = configsRequire('typescript');

const allowlistPath = path.join(repoRoot, 'scripts/architecture/define-action-allowlist.json');
const APP_SRC_ROOTS = ['frontend/storefront/src', 'frontend/dashboard/src'];

const REFERENCE_ACTIONS = [
  {
    file: 'frontend/storefront/src/data/platform/actions.ts',
    exportName: 'getFeatureFlagStatusAction',
  },
  {
    file: 'frontend/dashboard/src/data/platform/actions.ts',
    exportName: 'setFeatureFlagAction',
  },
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

function hasUseServerDirective(statements) {
  return Boolean(
    statements?.some(
      (stmt) =>
        ts.isExpressionStatement(stmt) &&
        ts.isStringLiteral(stmt.expression) &&
        stmt.expression.text === 'use server',
    ),
  );
}

const DEFINE_ACTION_MODULE_RE = /(?:^|\/)_shared\/define-action(?:\.[cm]?[jt]s)?$/;

function collectDefineActionNames(sourceFile) {
  const names = new Set();
  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt) || stmt.isTypeOnly) continue;
    if (!ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const spec = stmt.moduleSpecifier.text.replace(/\\/g, '/');
    if (!DEFINE_ACTION_MODULE_RE.test(spec)) continue;
    const clause = stmt.importClause;
    if (!clause || clause.isTypeOnly || !clause.namedBindings) continue;
    if (!ts.isNamedImports(clause.namedBindings)) continue;
    for (const el of clause.namedBindings.elements) {
      if (el.isTypeOnly) continue;
      const importedName = (el.propertyName ?? el.name).text;
      if (importedName === 'defineAction') {
        names.add(el.name.text);
      }
    }
  }
  return names;
}

function isDefineActionCall(expr, defineActionNames) {
  if (!expr || defineActionNames.size === 0) return false;
  let current = expr;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return (
    ts.isCallExpression(current) &&
    ts.isIdentifier(current.expression) &&
    defineActionNames.has(current.expression.text)
  );
}

/**
 * Inspects a single `.ts`/`.tsx` source string for file-level and inline `'use server'`
 * directives and enumerates wrapped vs. unwrapped exported value symbols.
 */
export function inspectUseServerSource(sourceText, relPath) {
  const kind = relPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(relPath, sourceText, ts.ScriptTarget.Latest, true, kind);

  if (hasUseServerDirective(sourceFile.statements)) {
    const defineActionNames = collectDefineActionNames(sourceFile);
    const wrapped = [];
    const unwrapped = [];
    for (const stmt of sourceFile.statements) {
      const exported = stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      if (ts.isFunctionDeclaration(stmt) && exported && stmt.name) {
        unwrapped.push(stmt.name.text);
      } else if (ts.isClassDeclaration(stmt) && exported && stmt.name) {
        unwrapped.push(stmt.name.text);
      } else if (ts.isVariableStatement(stmt) && exported) {
        for (const decl of stmt.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) {
            if (isDefineActionCall(decl.initializer, defineActionNames))
              wrapped.push(decl.name.text);
            else unwrapped.push(decl.name.text);
          }
        }
      } else if (ts.isExportDeclaration(stmt) && !stmt.isTypeOnly) {
        if (!stmt.exportClause) {
          const target =
            stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)
              ? stmt.moduleSpecifier.text
              : '<unknown>';
          unwrapped.push(`* from ${target}`);
        } else if (ts.isNamespaceExport(stmt.exportClause)) {
          unwrapped.push(`* as ${stmt.exportClause.name.text}`);
        } else if (ts.isNamedExports(stmt.exportClause)) {
          for (const el of stmt.exportClause.elements) {
            if (!el.isTypeOnly) unwrapped.push(el.name.text);
          }
        }
      } else if (ts.isExportAssignment(stmt)) {
        unwrapped.push('default');
      }
    }
    return { kind: 'file', wrapped: wrapped.sort(), unwrapped: unwrapped.sort() };
  }

  let hasInline = false;
  function visit(node) {
    if (ts.isBlock(node) && hasUseServerDirective(node.statements)) {
      hasInline = true;
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return { kind: hasInline ? 'inline' : 'none', wrapped: [], unwrapped: [] };
}

/**
 * Compares scanned `'use server'` results against the shrink-only allowlist.
 * Fails on any unwrapped export not allowlisted, any inline file not allowlisted,
 * and any stale/removed allowlist entry.
 */
export function evaluateDefineActionGate(scanned, allowlist) {
  const violations = [];
  const fileExports = allowlist.fileLevelExports ?? {};
  const inlineSet = new Set(allowlist.inlineUseServerFiles ?? []);

  for (const [relPath, info] of Object.entries(scanned)) {
    if (info.kind === 'file') {
      const allowed = new Set(fileExports[relPath] ?? []);
      for (const name of info.unwrapped) {
        if (!allowed.has(name)) {
          violations.push(
            `Unwrapped 'use server' export "${relPath}#${name}" must use defineAction().`,
          );
        }
      }
    } else if (info.kind === 'inline' && !inlineSet.has(relPath)) {
      violations.push(`Inline 'use server' directive in "${relPath}" is not allowlisted.`);
    }
  }

  for (const [relPath, allowedExports] of Object.entries(fileExports)) {
    const info = scanned[relPath];
    if (!info || info.kind !== 'file') {
      violations.push(
        `Stale file-level allowlist entry "${relPath}" (file deleted or no longer 'use server').`,
      );
      continue;
    }
    const actualUnwrapped = new Set(info.unwrapped);
    for (const name of allowedExports) {
      if (!actualUnwrapped.has(name)) {
        violations.push(
          `Stale allowlist export "${relPath}#${name}" (shrink define-action-allowlist.json).`,
        );
      }
    }
  }

  for (const relPath of allowlist.inlineUseServerFiles ?? []) {
    const info = scanned[relPath];
    if (!info || info.kind !== 'inline') {
      violations.push(
        `Stale inline 'use server' allowlist entry "${relPath}" (shrink define-action-allowlist.json).`,
      );
    }
  }

  return violations;
}

function scanApps() {
  const scanned = {};
  for (const appRoot of APP_SRC_ROOTS) {
    for (const full of walk(path.join(repoRoot, appRoot))) {
      const rel = path.relative(repoRoot, full).split(path.sep).join('/');
      if (!/\.(?:ts|tsx)$/.test(rel)) continue;
      if (rel.includes('/__tests__/') || /\.(?:test|spec)\.tsx?$/.test(rel)) continue;
      const info = inspectUseServerSource(readFileSync(full, 'utf8'), rel);
      if (info.kind !== 'none') scanned[rel] = info;
    }
  }
  return scanned;
}

test('all storefront and dashboard server actions satisfy the shrink-only defineAction gate', () => {
  const allowlist = JSON.parse(readFileSync(allowlistPath, 'utf8'));
  const scanned = scanApps();
  const violations = evaluateDefineActionGate(scanned, allowlist);
  assert.deepEqual(violations, [], violations.join('\n'));

  // Reference actions must pass via defineAction(), never via the allowlist.
  for (const ref of REFERENCE_ACTIONS) {
    assert.equal(scanned[ref.file]?.kind, 'file', `missing reference action file ${ref.file}`);
    assert.equal(
      scanned[ref.file]?.wrapped.includes(ref.exportName),
      true,
      `expected ${ref.file}#${ref.exportName} to be wrapped with defineAction()`,
    );
    assert.equal(
      (allowlist.fileLevelExports[ref.file] ?? []).includes(ref.exportName),
      false,
      `reference action ${ref.file}#${ref.exportName} must NOT be on the allowlist`,
    );
  }
});

test('seeded unwrapped export fails closed, defineAction passes, and stale allowlist entries fail', () => {
  const rogue = inspectUseServerSource(
    `'use server';\nexport async function rogueAction() { return 1; }\n`,
    'frontend/storefront/src/data/rogue/actions.ts',
  );
  assert.deepEqual(
    evaluateDefineActionGate(
      { 'frontend/storefront/src/data/rogue/actions.ts': rogue },
      { fileLevelExports: {}, inlineUseServerFiles: [] },
    ).length,
    1,
  );

  const wrapped = inspectUseServerSource(
    `'use server';\nimport { defineAction } from '../_shared/define-action';\nexport const goodAction = defineAction({ realm: 'public', input: schema, handler: async () => true });\n`,
    'frontend/storefront/src/data/good/actions.ts',
  );
  assert.deepEqual(
    evaluateDefineActionGate(
      { 'frontend/storefront/src/data/good/actions.ts': wrapped },
      { fileLevelExports: {}, inlineUseServerFiles: [] },
    ),
    [],
  );

  const staleViolations = evaluateDefineActionGate(
    { 'frontend/storefront/src/data/good/actions.ts': wrapped },
    {
      fileLevelExports: { 'frontend/storefront/src/data/good/actions.ts': ['goodAction'] },
      inlineUseServerFiles: ['frontend/dashboard/src/gone.tsx'],
    },
  );
  assert.equal(staleViolations.length, 2);

  const starExport = inspectUseServerSource(
    `'use server';\nexport * from './other';\n`,
    'frontend/storefront/src/data/star/actions.ts',
  );
  assert.equal(
    evaluateDefineActionGate(
      { 'frontend/storefront/src/data/star/actions.ts': starExport },
      { fileLevelExports: {}, inlineUseServerFiles: [] },
    ).length,
    1,
  );

  const shadowed = inspectUseServerSource(
    `'use server';\nconst defineAction = (x: unknown) => x;\nexport const fakeAction = defineAction({ realm: 'public' });\n`,
    'frontend/storefront/src/data/shadow/actions.ts',
  );
  assert.equal(
    evaluateDefineActionGate(
      { 'frontend/storefront/src/data/shadow/actions.ts': shadowed },
      { fileLevelExports: {}, inlineUseServerFiles: [] },
    ).length,
    1,
  );

  const wrongModule = inspectUseServerSource(
    `'use server';\nimport { defineAction } from './local-helper';\nexport const fakeAction = defineAction({ realm: 'public' });\n`,
    'frontend/storefront/src/data/wrong/actions.ts',
  );
  assert.equal(
    evaluateDefineActionGate(
      { 'frontend/storefront/src/data/wrong/actions.ts': wrongModule },
      { fileLevelExports: {}, inlineUseServerFiles: [] },
    ).length,
    1,
  );

  const aliased = inspectUseServerSource(
    `'use server';\nimport { defineAction as wrapAction } from '../_shared/define-action';\nexport const goodAliasedAction = wrapAction({ realm: 'public', input: schema, handler: async () => true });\n`,
    'frontend/storefront/src/data/aliased/actions.ts',
  );
  assert.deepEqual(
    evaluateDefineActionGate(
      { 'frontend/storefront/src/data/aliased/actions.ts': aliased },
      { fileLevelExports: {}, inlineUseServerFiles: [] },
    ),
    [],
  );
});
