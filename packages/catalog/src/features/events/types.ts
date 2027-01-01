export type CatalogChangedScope = 'products' | 'taxonomy' | 'all';

export interface CatalogChangedPayload {
  readonly scope: CatalogChangedScope;
  readonly productIds: readonly number[];
}

export interface CatalogActor {
  readonly userId: number;
  /** Optional deterministic idempotency key for the emitted `catalog.changed` outbox row. */
  readonly eventKey?: string;
}

export interface EnqueueCatalogChangedInput {
  readonly scope: CatalogChangedScope;
  readonly productIds: readonly number[];
  readonly eventKey: string;
}

export interface RecordCatalogMutationInput {
  readonly actor: CatalogActor;
  readonly entityType: string;
  readonly entityId: string;
  readonly action: string;
  readonly oldValues?: unknown;
  readonly newValues?: unknown;
  readonly scope: CatalogChangedScope;
  readonly productIds: readonly number[];
  readonly now: Date;
}
