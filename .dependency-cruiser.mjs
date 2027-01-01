/**
 * Baseline dependency-cruiser configuration for FindEg bounded contexts (Phase 2a, #676).
 *
 * Enforces ADR-0022:
 * - No dependency cycles between bounded contexts.
 * - No deep imports of another context's internals (by package path or relative path).
 * - Unresolvable imports fail loudly so a misconfigured resolver cannot pass silently.
 *
 * Temporary allowance (until Phase 2b):
 * - Imports of `@findeg/db` and its subpaths remain allowed while schema files still
 *   live under `db/src/schema/<context>/`.
 */

const BOUNDED_CONTEXTS = [
  'catalog',
  'inventory',
  'pricing',
  'identity',
  'orders',
  'payments',
  'school-lists',
  'partners',
];

const CONTEXT_GROUP = `(${BOUNDED_CONTEXTS.join('|')})`;
const CONTEXT_PACKAGE_PATH = `^packages/${CONTEXT_GROUP}/`;

/** @type {import('dependency-cruiser').IConfiguration} */
export default {
  forbidden: [
    ...BOUNDED_CONTEXTS.map((ctx) => ({
      name: `no-context-cycles-${ctx}`,
      comment: `Bounded context ${ctx} must not form a dependency cycle with another context (ADR-0022, #676).`,
      severity: 'error',
      from: {
        path: `^packages/${ctx}/`,
      },
      to: {
        circular: true,
        path: CONTEXT_PACKAGE_PATH,
        pathNot: `^packages/${ctx}/`,
      },
    })),
    ...BOUNDED_CONTEXTS.flatMap((ctx) => [
      {
        name: `no-deep-import-relative-${ctx}`,
        comment: `Importing ${ctx} via a relative path bypasses its package exports map (ADR-0022, #676).`,
        severity: 'error',
        from: {
          pathNot: `^packages/${ctx}/`,
        },
        to: {
          path: `^packages/${ctx}/`,
          dependencyTypes: ['local'],
        },
      },
      {
        name: `no-deep-import-package-${ctx}`,
        comment: `Only @findeg/${ctx} and @findeg/${ctx}/types may be imported from outside packages/${ctx} (ADR-0022, #676).`,
        severity: 'error',
        from: {
          pathNot: `^packages/${ctx}/`,
        },
        to: {
          path: `^packages/${ctx}/src/(?!index\\.ts$|types\\.ts$)`,
        },
      },
    ]),
    {
      name: 'no-unresolvable-imports',
      comment:
        'Unresolvable imports must fail loudly so a misconfigured resolver cannot pass silently (#676).',
      severity: 'error',
      from: {},
      to: {
        couldNotResolve: true,
        // Ignore Node builtins reported without resolution in some environments
        dependencyTypesNot: ['core'],
      },
    },
  ],
  options: {
    doNotFollow: {
      path: ['node_modules', '\\.next', 'dist'],
    },
    exclude: {
      path: [
        '__tests__',
        '\\.test\\.[cm]?[jt]sx?$',
        '\\.spec\\.[cm]?[jt]sx?$',
        '\\.integration\\.test\\.[cm]?[jt]sx?$',
        'vitest.*\\.config\\.[cm]?[jt]s$',
        'eslint\\.config\\.[cm]?[jt]s$',
      ],
    },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json'],
    },
  },
};
