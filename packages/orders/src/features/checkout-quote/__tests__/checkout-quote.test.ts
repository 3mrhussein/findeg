import { describe, expect, it } from 'vitest';
import { moneyFromDecimal, priceQuote, sku, type VariantId } from '@findeg/domain';
import {
  QUOTE_TOKEN_TTL_MS,
  computeConfirmation,
  signQuoteToken,
  toCheckoutQuote,
  toSignedCheckoutQuote,
  verifyQuoteToken,
} from '../index';

const SECRET = 'checkout-quote-test-secret-at-least-32-chars';
const OTHER_SECRET = 'another-checkout-quote-secret-at-least-32-ch';

const quoteFor = (unitPrice: string, quantity = 2) =>
  priceQuote(
    { kind: 'cart' },
    [
      {
        variantId: 1 as VariantId,
        sku: sku('PEN-BLUE'),
        productName: 'Pen',
        unitPrice: moneyFromDecimal(unitPrice),
        quantity,
      },
    ],
    new Date('2026-10-14T10:00:00Z'),
  );

describe('checkout quote mapping', () => {
  it('renders Domain Money as exact decimal strings with the EGP currency', () => {
    const quote = toCheckoutQuote(quoteFor('12.50', 2));
    expect(quote.lines).toEqual([
      expect.objectContaining({
        variantId: 1,
        quantity: 2,
        unitPrice: '12.50',
        lineTotal: '25.00',
      }),
    ]);
    expect(quote.subtotal).toBe('25.00');
    expect(quote.currency).toBe('EGP');
    expect(quote.confirmation).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('computeConfirmation', () => {
  it('is stable for identical terms and changes when the total changes', () => {
    const terms = {
      lines: [],
      shipping: moneyFromDecimal('50'),
      subtotal: moneyFromDecimal('25'),
      total: moneyFromDecimal('75'),
      currency: 'EGP',
    } as unknown as Parameters<typeof computeConfirmation>[0];
    const again = { ...terms };
    const repriced = { ...terms, total: moneyFromDecimal('76') };
    expect(computeConfirmation(terms)).toBe(computeConfirmation(again));
    expect(computeConfirmation(terms)).not.toBe(computeConfirmation(repriced));
  });
});

describe('stateless HMAC quote tokens', () => {
  it('signs a 15-minute token bound to the digest and verifies before expiry', () => {
    const issuedAt = new Date('2026-10-14T10:00:00.000Z');
    const digest = 'a'.repeat(64);
    const token = signQuoteToken(digest, SECRET, issuedAt);

    expect(QUOTE_TOKEN_TTL_MS).toBe(15 * 60 * 1000);
    expect(token.split('.')).toHaveLength(2);

    const beforeExpiry = new Date(issuedAt.getTime() + QUOTE_TOKEN_TTL_MS - 1);
    expect(verifyQuoteToken(token, SECRET, beforeExpiry)).toEqual({
      ok: true,
      digest,
      expiresAt: issuedAt.getTime() + QUOTE_TOKEN_TTL_MS,
    });
  });

  it('rejects an expired token at the exact 15-minute boundary', () => {
    const issuedAt = new Date('2026-10-14T10:00:00.000Z');
    const token = signQuoteToken('b'.repeat(64), SECRET, issuedAt);

    const atExpiry = new Date(issuedAt.getTime() + QUOTE_TOKEN_TTL_MS);
    expect(verifyQuoteToken(token, SECRET, atExpiry)).toEqual({
      ok: false,
      reason: 'expired',
    });
  });

  it('rejects tampered payload, tampered signature, wrong secret, malformed, and missing tokens', () => {
    const issuedAt = new Date('2026-10-14T10:00:00.000Z');
    const token = signQuoteToken('c'.repeat(64), SECRET, issuedAt);
    const [payloadB64, sigB64] = token.split('.');
    const tamperedPayload = Buffer.from(
      JSON.stringify({ digest: 'd'.repeat(64), expiresAt: issuedAt.getTime() + 9999999 }),
      'utf8',
    ).toString('base64url');
    const tamperedSig = `${sigB64.slice(0, -1)}${sigB64.endsWith('a') ? 'b' : 'a'}`;

    expect(verifyQuoteToken(`${tamperedPayload}.${sigB64}`, SECRET, issuedAt)).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(verifyQuoteToken(`${payloadB64}.${tamperedSig}`, SECRET, issuedAt)).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(verifyQuoteToken(token, OTHER_SECRET, issuedAt)).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(verifyQuoteToken('not-a-valid-token', SECRET, issuedAt)).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(verifyQuoteToken('a.b.c', SECRET, issuedAt)).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(verifyQuoteToken(undefined, SECRET, issuedAt)).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('rejects secrets shorter than 32 characters when signing or verifying', () => {
    const issuedAt = new Date('2026-10-14T10:00:00.000Z');
    expect(() => signQuoteToken('e'.repeat(64), 'too-short', issuedAt)).toThrow(/32/);
    expect(() => verifyQuoteToken('a.b', 'too-short', issuedAt)).toThrow(/32/);
  });

  it('builds a signed checkout quote carrying both digest and matching token', () => {
    const issuedAt = new Date('2026-10-14T10:00:00.000Z');
    const signed = toSignedCheckoutQuote(quoteFor('12.50', 2), SECRET, issuedAt);
    expect(signed.confirmation).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyQuoteToken(signed.quoteToken, SECRET, issuedAt)).toEqual({
      ok: true,
      digest: signed.confirmation,
      expiresAt: issuedAt.getTime() + QUOTE_TOKEN_TTL_MS,
    });
  });
});
