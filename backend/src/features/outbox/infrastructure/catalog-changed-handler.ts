import { CATALOG_CHANGED_KIND } from '@findeg/catalog';
import { env } from '@findeg/env/backend';
import { z } from 'zod';
import type { OutboxHandler } from '../domain/types';
import type { StructuredLogWriter } from './EmailProvider';

const CatalogChangedPayloadSchema = z.object({
  scope: z.enum(['products', 'taxonomy', 'all']),
  productIds: z.array(z.number().int().positive()).optional().default([]),
});

export interface CatalogChangedHandlerOptions {
  /** Overrides `STOREFRONT_INTERNAL_URL || NEXT_PUBLIC_APP_URL` (useful in tests). */
  storefrontUrl?: string;
  /** Overrides `REVALIDATE_SECRET` (useful in tests). */
  revalidateSecret?: string;
  /** Overrides `APP_ENV` for staging Basic Auth header behavior (useful in tests). */
  appEnv?: string;
  /** Overrides `STAGING_BASIC_AUTH_PASSWORD` (useful in tests). */
  stagingBasicAuthPassword?: string;
  /** Overrides global `fetch` (useful in tests). */
  fetchFn?: typeof fetch;
  /** Structured log writer. */
  writeLog?: StructuredLogWriter;
}

function defaultWriteLog(line: string): void {
  process.stdout.write(`${line}\n`);
}

function buildRevalidateEndpoint(baseUrl: string): string {
  let end = baseUrl.length;
  while (end > 0 && baseUrl.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return `${baseUrl.slice(0, end)}/api/internal/revalidate`;
}

/**
 * Consumes `catalog.changed` v1 outbox rows and calls the storefront's
 * `POST /api/internal/revalidate` endpoint. Throws on non-2xx or network errors
 * so `platform.outbox` retries automatically.
 */
export function createCatalogChangedHandler(
  options: CatalogChangedHandlerOptions = {},
): OutboxHandler {
  const writeLog = options.writeLog ?? defaultWriteLog;
  const fetchFn = options.fetchFn ?? fetch;

  return async (payload, { rowId, attempt }) => {
    const parsed = CatalogChangedPayloadSchema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(
        `Invalid ${CATALOG_CHANGED_KIND} payload for row ${rowId}: ${parsed.error.message}`,
      );
    }

    const baseUrl = options.storefrontUrl ?? env.STOREFRONT_INTERNAL_URL ?? env.NEXT_PUBLIC_APP_URL;
    const secret = options.revalidateSecret ?? env.REVALIDATE_SECRET;
    const appEnv = options.appEnv ?? env.APP_ENV;
    const stagingPassword = options.stagingBasicAuthPassword ?? env.STAGING_BASIC_AUTH_PASSWORD;

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-revalidate-secret': secret,
    };

    if (appEnv === 'staging' && stagingPassword) {
      const token = Buffer.from(`staging:${stagingPassword}`, 'utf8').toString('base64');
      headers.authorization = `Basic ${token}`;
    }

    const endpoint = buildRevalidateEndpoint(baseUrl);
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(parsed.data),
    });

    if (!response.ok) {
      const bodyText = await response.text().catch(() => '');
      throw new Error(
        `${CATALOG_CHANGED_KIND} revalidate failed (${String(response.status)}) for row ${rowId}: ${bodyText.slice(0, 200)}`,
      );
    }

    writeLog(
      JSON.stringify({
        event: 'catalog.revalidated',
        eventId: rowId,
        kind: CATALOG_CHANGED_KIND,
        scope: parsed.data.scope,
        productCount: parsed.data.productIds.length,
        attempt,
      }),
    );

    return 'delivered';
  };
}
