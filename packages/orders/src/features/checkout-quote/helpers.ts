import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { confirmationTerms, moneyToDecimal, type Quote } from '@findeg/domain';
import { assertInvariant } from '@findeg/domain-errors';
import type { ConfirmationTerms } from '@findeg/domain/types';
import type { CheckoutQuote, SignedCheckoutQuote } from '../checkout-input/types';
import { QUOTE_TOKEN_TTL_MS } from './constants';
import type { QuoteTokenVerification } from './types';

const MIN_SECRET_LENGTH = 32;

/** Checkout owns digest policy; Domain supplies canonical terms and decides reconfirmation. */
export function computeConfirmation(terms: ConfirmationTerms): string {
  const payload = {
    ...terms,
    shipping: moneyToDecimal(terms.shipping),
    subtotal: moneyToDecimal(terms.subtotal),
    total: moneyToDecimal(terms.total),
    lines: terms.lines.map((line) => ({
      ...line,
      unitPrice: moneyToDecimal(line.unitPrice),
      discounts: line.discounts.map((discount) => ({
        ...discount,
        amount: moneyToDecimal(discount.amount),
      })),
      lineTotal: moneyToDecimal(line.lineTotal),
    })),
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

/** Signs a stateless 15-minute quote token encoding `{ digest, expiresAt }` with HMAC-SHA256. */
export function signQuoteToken(digest: string, secret: string, now: Date = new Date()): string {
  assertInvariant(
    typeof secret === 'string' && secret.length >= MIN_SECRET_LENGTH,
    'Checkout quote secret must be at least 32 characters',
  );
  assertInvariant(digest.length > 0, 'Quote digest must not be empty');
  const expiresAt = now.getTime() + QUOTE_TOKEN_TTL_MS;
  const payloadB64 = Buffer.from(JSON.stringify({ digest, expiresAt }), 'utf8').toString(
    'base64url',
  );
  const sigB64 = createHmac('sha256', secret).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

/** Verifies signature, structure, and expiry of a stateless HMAC-SHA256 quote token. */
export function verifyQuoteToken(
  token: string | undefined,
  secret: string,
  now: Date = new Date(),
): QuoteTokenVerification {
  assertInvariant(
    typeof secret === 'string' && secret.length >= MIN_SECRET_LENGTH,
    'Checkout quote secret must be at least 32 characters',
  );
  if (typeof token !== 'string' || token.length === 0) {
    return { ok: false, reason: 'invalid' };
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return { ok: false, reason: 'invalid' };
  }
  const payloadB64 = parts.at(0);
  const sigB64 = parts.at(1);
  if (!payloadB64 || !sigB64) {
    return { ok: false, reason: 'invalid' };
  }
  const expectedSigB64 = createHmac('sha256', secret).update(payloadB64).digest('base64url');
  const candidate = Buffer.from(sigB64, 'utf8');
  const expected = Buffer.from(expectedSigB64, 'utf8');
  if (candidate.length !== expected.length || !timingSafeEqual(candidate, expected)) {
    return { ok: false, reason: 'invalid' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return { ok: false, reason: 'invalid' };
  }
  const digest = 'digest' in parsed ? parsed.digest : undefined;
  const expiresAt = 'expiresAt' in parsed ? parsed.expiresAt : undefined;
  if (
    typeof digest !== 'string' ||
    digest.length === 0 ||
    typeof expiresAt !== 'number' ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= 0
  ) {
    return { ok: false, reason: 'invalid' };
  }
  if (now.getTime() >= expiresAt) {
    return { ok: false, reason: 'expired' };
  }
  return { ok: true, digest, expiresAt };
}

/** HTTP amounts are exact decimal strings; Domain keeps Money throughout pricing. */
export function toCheckoutQuote(quote: Quote): CheckoutQuote {
  return {
    lines: quote.lines.map((line) => ({
      ...(line.supplyListItemId === null ? {} : { listItemId: line.supplyListItemId }),
      variantId: line.variantId,
      quantity: line.quantity,
      unitPrice: moneyToDecimal(line.unitPrice),
      discounts: line.discounts.map((d) => ({
        source: d.source,
        amount: moneyToDecimal(d.amount),
      })),
      lineTotal: moneyToDecimal(line.lineTotal),
    })),
    shipping: moneyToDecimal(quote.totals.shipping),
    subtotal: moneyToDecimal(quote.totals.netSubtotal),
    total: moneyToDecimal(quote.totals.total),
    currency: quote.currency,
    confirmation: computeConfirmation(confirmationTerms(quote)),
  };
}

/** Builds a checkout quote carrying both its canonical digest and a 15-minute signed token. */
export function toSignedCheckoutQuote(
  quote: Quote,
  secret: string,
  now: Date = new Date(),
): SignedCheckoutQuote {
  const mapped = toCheckoutQuote(quote);
  return {
    ...mapped,
    quoteToken: signQuoteToken(mapped.confirmation, secret, now),
  };
}
