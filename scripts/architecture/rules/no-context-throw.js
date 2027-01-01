import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const allowlistPath = fileURLToPath(new URL('../no-context-throw-allowlist.json', import.meta.url));

const CONTEXT_PACKAGE_RE =
  /^packages\/(?:catalog|identity|inventory|orders|partners|payments|pricing|school-lists|platform)\/src\/.+\.tsx?$/;
const TEST_FILE_RE = /(?:\/__tests__\/|\.(?:test|spec)\.tsx?$)/;

/**
 * Loads the shrink-only allowlist of legacy `ThrowStatement` counts per context file.
 * @returns {Record<string, number>}
 */
function loadAllowlist() {
  return JSON.parse(readFileSync(allowlistPath, 'utf8'));
}

/**
 * Forbids raw `throw` statements in bounded context and platform modules (ADR-0023),
 * enforcing a shrink-only per-file allowlist for pre-existing legacy throws.
 * Returning `err('CODE')` and calling `assertInvariant(cond, msg)` remain allowed.
 *
 * @type {import('eslint').Rule.RuleModule}
 */
export const noContextThrow = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow raw throw statements in context packages outside the shrink-only legacy allowlist (ADR-0023).',
    },
    schema: [],
    messages: {
      forbidden:
        "Raw throw is forbidden in context modules (ADR-0023). Return err('CODE') via @findeg/domain-errors for business rejections, or call assertInvariant(cond, msg) for broken invariants.",
      exceedsAllowlist:
        "File has {{actual}} throw statement(s), exceeding its shrink-only allowlist limit of {{allowed}} (ADR-0023). Return err('CODE') instead of adding new throws.",
    },
  },
  create(context) {
    const absoluteFile = path.resolve(context.cwd, context.filename);
    const relPath = path.relative(repoRoot, absoluteFile).split(path.sep).join('/');
    if (!CONTEXT_PACKAGE_RE.test(relPath) || TEST_FILE_RE.test(relPath)) {
      return {};
    }

    const allowlist = loadAllowlist();
    const allowed = Object.hasOwn(allowlist, relPath) ? allowlist[relPath] : 0;
    const throws = [];

    return {
      ThrowStatement(node) {
        throws.push(node);
      },
      'Program:exit'() {
        if (throws.length <= allowed) return;
        for (const node of throws.slice(allowed)) {
          context.report({
            node,
            messageId: allowed === 0 ? 'forbidden' : 'exceedsAllowlist',
            data: { actual: String(throws.length), allowed: String(allowed) },
          });
        }
      },
    };
  },
};
