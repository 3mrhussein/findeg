// Architecture v2 context dependency DAG and @findeg/db/schema/<ctx> boundary rules.
// Grounded in docs/agents/architecture-guardrails.md (Spec #683 / Ticket #688).
// Note: Root @findeg/db/schema, @findeg/db/queries, and legacy backend/ remain
// allowed until Phase 2b (#693) removes them.

/**
 * Allowed cross-package imports within `packages/` (L0–L6).
 * Packages listed here may never import `backend/` or `frontend/`.
 *
 * L0: domain-errors, domain, env (outside packages/)
 * L1: db (outside packages/), platform (future)
 * L2: catalog, identity, payments
 * L3: inventory (-> catalog), school-lists (-> catalog)
 * L4: pricing (-> catalog, school-lists)
 * L5: orders (-> catalog, inventory, pricing, identity, school-lists, payments)
 * L6: partners (-> identity, orders)
 */
const CONTEXT_ALLOWED_PACKAGE_DEPS = {
  'domain-errors': [],
  domain: [],
  platform: ['domain-errors', 'domain'],
  catalog: ['domain-errors', 'domain', 'platform'],
  identity: ['domain-errors', 'domain', 'platform'],
  payments: ['domain-errors', 'domain', 'platform'],
  inventory: ['domain-errors', 'domain', 'platform', 'catalog'],
  'school-lists': ['domain-errors', 'domain', 'platform', 'catalog'],
  pricing: ['domain-errors', 'domain', 'platform', 'catalog', 'school-lists'],
  orders: [
    'domain-errors',
    'domain',
    'platform',
    'catalog',
    'inventory',
    'pricing',
    'identity',
    'school-lists',
    'payments',
  ],
  partners: ['domain-errors', 'domain', 'platform', 'identity', 'orders'],
};

const SCHEMA_CONTEXTS = [
  'platform',
  'identity',
  'catalog',
  'partners',
  'school-lists',
  'pricing',
  'orders',
  'inventory',
  'payments',
];

const contextDagRules = Object.entries(CONTEXT_ALLOWED_PACKAGE_DEPS).map(([pkg, allowed]) => {
  const permitted = [pkg, ...allowed].join('|');
  return {
    name: `dag-${pkg}-allowed-deps`,
    comment: `packages/${pkg} may only depend on [${allowed.length > 0 ? allowed.join(', ') : 'no other context packages'}] inside packages/ (Architecture v2 L0–L6 DAG).`,
    severity: 'error',
    from: { path: `^packages/${pkg}/` },
    to: { path: `^packages/(?!(?:${permitted})(?:/|$))[^/]+/` },
  };
});

const schemaScopingRules = SCHEMA_CONTEXTS.map((ctx) => ({
  name: `db-schema-scope-${ctx}`,
  // Root db/src/schema/{index,enums,relations,schemas}.ts remain temporarily allowed
  // until Phase 2b (#693) removes the root @findeg/db/schema barrel.
  comment: `packages/${ctx} may only import @findeg/db/schema/${ctx}, never another context's schema subpath or db/src/schema/<other> internals.`,
  severity: 'error',
  from: { path: `^packages/${ctx}/` },
  to: { path: `^db/src/schema/(?!${ctx}(?:/|$))[^/]+/` },
}));

/** @type {import('dependency-cruiser').IConfiguration} */
export default {
  forbidden: [
    ...contextDagRules,
    ...schemaScopingRules,
    {
      name: 'packages-no-backend-or-frontend',
      comment: 'packages/* and db/* may never depend on legacy backend/ or frontend/ apps.',
      severity: 'error',
      from: { path: '^(?:packages|db)/' },
      to: { path: '^(?:backend|frontend)/' },
    },
    {
      name: 'db-only-l0-deps',
      comment:
        'db/ (L1) may only import @findeg/domain, @findeg/domain-errors, and @findeg/env from workspace packages.',
      severity: 'error',
      from: { path: '^db/' },
      to: { path: '^packages/(?!(?:domain|domain-errors)(?:/|$))[^/]+/' },
    },
    {
      name: 'env-no-higher-layer-deps',
      comment: 'configs/env/ (L0) may not depend on db/, packages/, backend/, or frontend/.',
      severity: 'error',
      from: { path: '^configs/env/' },
      to: { path: '^(?:db|packages|backend|frontend)/' },
    },
    {
      name: 'no-cross-context-internals-from-app',
      comment:
        'Non-package code may import only a package public entry (src/index.ts, src/types.ts, or declared @findeg/platform subpaths).',
      severity: 'error',
      from: { pathNot: '^packages/' },
      to: {
        path: '^packages/[^/]+/src/',
        pathNot: [
          '^packages/[^/]+/src/(?:index|types)\\.ts$',
          '^packages/platform/src/features/(?:contracts|ports|worker)/index\\.ts$',
        ],
      },
    },
    {
      name: 'no-cross-context-internals-across-packages',
      comment:
        'Context packages may reach other context packages only through their public entries (src/index.ts, src/types.ts, or declared @findeg/platform subpaths).',
      severity: 'error',
      from: { path: '^packages/([^/]+)/' },
      to: {
        path: '^packages/[^/]+/src/',
        pathNot: [
          '^packages/[^/]+/src/(?:index|types)\\.ts$',
          '^packages/platform/src/features/(?:contracts|ports|worker)/index\\.ts$',
          '^packages/$1/',
        ],
      },
    },
    {
      name: 'no-circular',
      comment:
        'No runtime circular dependencies across workspace modules (erased type-only imports and legacy Drizzle relations() cycles confined within db/src/schema/catalog/ are excluded).',
      severity: 'error',
      from: { pathNot: '\\.(?:test|spec)\\.[cm]?[jt]sx?$' },
      to: {
        circular: true,
        viaOnly: {
          dependencyTypesNot: ['type-only'],
        },
        via: {
          pathNot: '^db/src/schema/catalog/',
        },
      },
    },
  ],
  options: {
    exclude: {
      path: '(?:^|/)node_modules/|/\\.next/|/dist/|/coverage/|/cypress/',
    },
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'types', 'default'],
      extensions: ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.json'],
    },
  },
};
