/**
 * Pure external system port interfaces owned by `@findeg/platform/ports` (ADR-0022, ADR-0023).
 *
 * Ports exist strictly for external systems (email, file storage, payment providers).
 * Internal context interactions use direct exported functions instead.
 */

export interface OutgoingEmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly html: string;
  readonly text?: string;
  readonly idempotencyKey: string;
}

export interface EmailPort {
  send(message: OutgoingEmailMessage): Promise<void>;
}

export interface StoredFileInput {
  readonly key: string;
  readonly contentType: string;
  readonly body: Uint8Array;
}

export interface StoredFileResult {
  readonly key: string;
  readonly url: string;
}

export interface FileStoragePort {
  put(input: StoredFileInput): Promise<StoredFileResult>;
  delete(key: string): Promise<void>;
  getPublicUrl(key: string): string;
}

export interface PaymentIntentInput {
  readonly orderId: number;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly idempotencyKey: string;
  readonly metadata?: Record<string, string>;
}

export interface PaymentIntentResult {
  readonly providerReference: string;
  readonly clientActionUrl?: string;
}

export interface PaymentVerificationResult {
  readonly providerReference: string;
  readonly status: 'pending' | 'succeeded' | 'failed' | 'refunded';
  readonly amountMinor: bigint;
  readonly currency: string;
}

export interface PaymentProviderPort {
  createIntent(input: PaymentIntentInput): Promise<PaymentIntentResult>;
  verify(providerReference: string): Promise<PaymentVerificationResult>;
}
