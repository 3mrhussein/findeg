/**
 * Canonical outbox event kind for catalogue mutations consumed by the worker
 * (`POST /api/internal/revalidate` on the storefront, ADR-0028 / Phase 4a #653 §5).
 */
export const CATALOG_CHANGED_KIND = 'catalog.changed';
