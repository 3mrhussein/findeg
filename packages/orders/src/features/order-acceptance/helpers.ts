import { randomBytes } from 'node:crypto';
import { getVariantDisplayDetails, lockVariantsForShare, stockUnits } from '@findeg/catalog';
import type { CheckoutIdempotency } from '@findeg/db/schema/orders';
import {
  acceptOrder,
  acceptedPaymentMethod,
  cart,
  egyptianMobile,
  generateOrderReference,
  guestBuyer,
  InsufficientStockError,
  moneyFromDecimal,
  moneyToDecimal,
  priceQuote,
  shippingAddress,
  sku,
  sumMoney,
  type Id,
  type Quote,
  type StockShortfall,
  type VariantId,
} from '@findeg/domain';
import { assertInvariant } from '@findeg/domain-errors';
import { audit } from '@findeg/platform';
import {
  resolveOrderDatabase,
  resolveOrderExecutor,
  type OrderTransaction,
} from '../../helpers/database';
import { checkoutIdempotencyQueries, orderQueries } from '../order-queries';
import {
  computeConfirmation,
  toSignedCheckoutQuote,
  verifyQuoteToken,
} from '../checkout-quote/helpers';
import {
  buildIdempotencyScope,
  computeOrderFingerprint,
  MAX_IDEMPOTENCY_SCOPE_LENGTH,
} from '../checkout-idempotency';
import {
  ListUnavailableError,
  mapDomainError,
  SelectionInvalidError,
  UnavailableVariantError,
} from '../checkout-errors/helpers';
import { calculateListQuote } from '../list-checkout-quote/helpers';
import type { ListAttribution } from '../list-checkout-quote/types';
import {
  CheckoutOrderSchema as checkoutOrderSchema,
  CheckoutValidateSchema as checkoutValidateSchema,
} from '../checkout-input/helpers';
import type {
  CheckoutLine,
  CheckoutOrderContext,
  CheckoutOrderInput,
  CheckoutReceipt,
  CheckoutShippingAddress,
  CheckoutValidateInput,
  ListCheckoutLine,
} from '../checkout-input/types';
import { ORDER_ACCEPTED_KIND, orderAcceptedId } from '../order-events';
import { ORDER_SUCCESS_MESSAGES } from './constants';
import type {
  CheckoutAcceptFailure,
  CheckoutAcceptResult,
  CheckoutServiceOptions,
  CheckoutValidateResult,
  ICheckoutService,
  OutboxEnqueue,
} from './types';

function domainId<Entity extends string>(value: number): Id<Entity> {
  assertInvariant(Number.isSafeInteger(value) && value > 0, 'Expected a positive safe integer id');
  return value as Id<Entity>;
}

/** Validated, normalized accept request with its derived idempotency scope and fingerprint. */
type AcceptRequest = (
  | { source: 'cart'; lines: CheckoutLine[]; publicCode?: never }
  | { source: 'list'; publicCode: string; lines: ListCheckoutLine[] }
) & {
  confirmation: string;
  quoteToken?: string;
  paymentMethod: string;
  address: CheckoutShippingAddress;
  userId?: number;
  guestEmail?: string;
  idempotencyKey: string;
  scope: string;
  fingerprint: string;
};

function rejected(
  status: CheckoutAcceptFailure['status'],
  code: CheckoutAcceptFailure['error']['code'],
  message: string,
  extra?: Record<string, unknown>,
): CheckoutAcceptFailure {
  return { success: false, status, error: { code, message, ...extra } };
}

const loadInventory = () => import('@findeg/inventory');

export class CheckoutService implements ICheckoutService {
  private readonly clock: () => Date;
  private readonly enqueue: OutboxEnqueue;
  private readonly quoteSecret: string | (() => string);

  constructor(options: CheckoutServiceOptions) {
    this.clock = options.clock ?? (() => new Date());
    this.enqueue = options.enqueue;
    this.quoteSecret = options.quoteSecret;
  }

  private resolveQuoteSecret(): string {
    const secret = typeof this.quoteSecret === 'function' ? this.quoteSecret() : this.quoteSecret;
    assertInvariant(
      typeof secret === 'string' && secret.length >= 32,
      'Checkout quote secret must be at least 32 characters',
    );
    return secret;
  }

  async validate(input: CheckoutValidateInput): Promise<CheckoutValidateResult> {
    const parsed = checkoutValidateSchema.safeParse(input);
    if (!parsed.success) {
      return {
        success: false,
        status: 400,
        error: {
          code: 'validation-error',
          message: parsed.error.issues[0]?.message || 'Invalid checkout validation input',
        },
      };
    }

    const now = this.clock();
    const quoted = await this.computeSignedQuote(parsed.data, this.resolveQuoteSecret(), now);
    if (!quoted.ok) return quoted.failure;
    return { success: true, data: quoted.quote };
  }

  private async computeSignedQuote(
    input: CheckoutValidateInput,
    secret: string,
    now: Date,
  ): Promise<
    | { ok: true; quote: ReturnType<typeof toSignedCheckoutQuote> }
    | { ok: false; failure: CheckoutAcceptFailure }
  > {
    try {
      const { quote } =
        input.source === 'list'
          ? await calculateListQuote(input, undefined, now)
          : await this.calculateQuote(input.lines);
      return { ok: true, quote: toSignedCheckoutQuote(quote, secret, now) };
    } catch (err: unknown) {
      const mapped = this.mapExpectedError(err);
      if (mapped) return { ok: false, failure: mapped };
      throw err;
    }
  }

  async accept(
    input: CheckoutOrderInput,
    context?: CheckoutOrderContext,
  ): Promise<CheckoutAcceptResult> {
    const prepared = this.prepareAccept(input, context);
    if (!prepared.ok) return prepared.failure;
    const request = prepared.request;

    // Check saved outcome before quote expiry or re-quote (ADR-0005 / #652 §2).
    const saved = await checkoutIdempotencyQueries.findByScopeAndKey(
      request.scope,
      request.idempotencyKey,
    );
    const replay = this.replayOutcome(saved, request.fingerprint);
    if (replay) return replay;

    // Verify stateless HMAC quote token only for new keys; an in-flight row (saved !== null)
    // skips expiry so it proceeds to conflict polling and returns replay or ORDERS_CHECKOUT_IN_PROGRESS.
    if (!saved) {
      const secret = this.resolveQuoteSecret();
      const now = this.clock();
      const verification = verifyQuoteToken(request.quoteToken, secret, now);
      if (!verification.ok || verification.digest !== request.confirmation) {
        return this.buildQuoteExpiredResult(request, secret, now);
      }
    }

    try {
      const db = await resolveOrderDatabase();
      return await db.transaction((tx) => this.placeOrder(tx, request));
    } catch (err: unknown) {
      return this.recoverAcceptFailure(err, request);
    }
  }

  private async buildQuoteExpiredResult(
    request: AcceptRequest,
    secret: string,
    now: Date,
  ): Promise<CheckoutAcceptFailure> {
    const sourceInput: CheckoutValidateInput =
      request.source === 'list'
        ? { source: 'list', publicCode: request.publicCode, lines: request.lines }
        : { source: 'cart', lines: request.lines };
    const quoted = await this.computeSignedQuote(sourceInput, secret, now);
    if (!quoted.ok) return quoted.failure;
    return rejected(409, 'ORDERS_QUOTE_EXPIRED', 'Quote has expired; review the refreshed quote', {
      quote: quoted.quote,
    });
  }

  private mapExpectedError(err: unknown): CheckoutAcceptFailure | undefined {
    const mapped = mapDomainError(err, { secret: this.resolveQuoteSecret(), now: this.clock() });
    if (mapped) return mapped;
    if (err instanceof ListUnavailableError) {
      return rejected(409, 'list-unavailable', err.message);
    }
    if (err instanceof SelectionInvalidError) {
      return rejected(422, 'selection-invalid', err.message, {
        listItemIds: err.listItemIds,
      });
    }
    if (err instanceof UnavailableVariantError) {
      return rejected(400, 'unavailable-variant', err.message);
    }
    return undefined;
  }

  /** Validates the request and derives the idempotency scope and fingerprint. */
  private prepareAccept(
    input: unknown,
    context?: CheckoutOrderContext,
  ): { ok: true; request: AcceptRequest } | { ok: false; failure: CheckoutAcceptFailure } {
    const reject = (code: CheckoutAcceptFailure['error']['code'], message: string) => ({
      ok: false as const,
      failure: rejected(400, code, message),
    });

    if (typeof input !== 'object' || input === null) {
      return reject('validation-error', 'Invalid checkout order input');
    }

    // Check payment method before parsing to return specific error if not COD
    try {
      const paymentMethod = 'paymentMethod' in input ? input.paymentMethod : undefined;
      acceptedPaymentMethod(typeof paymentMethod === 'string' ? paymentMethod : '');
    } catch (err) {
      const failure = mapDomainError(err);
      if (failure) return { ok: false, failure };
      throw err;
    }

    // Signed-in orders ignore guestEmail entirely, so drop it before it can fail validation
    const parsed = checkoutOrderSchema.safeParse(
      context?.userId ? { ...input, guestEmail: undefined } : input,
    );
    if (!parsed.success) {
      return reject(
        'validation-error',
        parsed.error.issues[0]?.message || 'Invalid checkout order input',
      );
    }

    const userId = context?.userId;
    const guestEmail = parsed.data.guestEmail?.trim().toLowerCase();

    if (!userId && !guestEmail) {
      return reject(
        'validation-error',
        'Either a signed-in session or guestEmail must be provided',
      );
    }

    try {
      egyptianMobile(parsed.data.address.phone);
      shippingAddress({
        ...parsed.data.address,
        governorate: parsed.data.address.governorate ?? parsed.data.address.city,
      });
      if (!userId) {
        assertInvariant(guestEmail !== undefined, 'Expected a value');
        guestBuyer(guestEmail);
      }
      if (parsed.data.source === 'cart')
        cart(
          parsed.data.lines.map((line) => ({ ...line, variantId: line.variantId as VariantId })),
        );
    } catch (err) {
      const failure = mapDomainError(err);
      if (failure) return { ok: false, failure };
      throw err;
    }

    // Header-only (ADR-0005): the key is never read from the request body.
    const idempotencyKey = context?.idempotencyKey?.trim();

    if (!idempotencyKey) {
      return reject('missing-idempotency-key', 'Idempotency-Key is required');
    }

    if (idempotencyKey.length > 255) {
      return reject('invalid-idempotency-key', 'Idempotency-Key must not exceed 255 characters');
    }

    const guestId = context?.guestId?.trim();
    if (guestId && guestId.length > 200) {
      return reject('invalid-guest-id', 'Guest ID must not exceed 200 characters');
    }

    const identityScope = buildIdempotencyScope({ userId, guestId, guestEmail });
    const scope =
      parsed.data.source === 'list'
        ? `${identityScope}:list:${parsed.data.publicCode}`
        : identityScope;

    if (scope.length > MAX_IDEMPOTENCY_SCOPE_LENGTH) {
      return reject('invalid-guest-id', 'Guest identifier is too long');
    }

    const { lines, confirmation, quoteToken, address } = parsed.data;
    const effectiveGuestEmail = userId ? undefined : guestEmail;

    const fingerprint = computeOrderFingerprint({
      source: parsed.data.source,
      publicCode: parsed.data.source === 'list' ? parsed.data.publicCode : undefined,
      lines,
      address,
      paymentMethod: parsed.data.paymentMethod,
      deliveryMethod: parsed.data.deliveryMethod,
      confirmation,
      guestEmail: effectiveGuestEmail,
    });

    const common = {
      confirmation,
      quoteToken,
      paymentMethod: parsed.data.paymentMethod,
      address,
      userId,
      guestEmail: effectiveGuestEmail,
      idempotencyKey,
      scope,
      fingerprint,
    };
    return {
      ok: true,
      request:
        parsed.data.source === 'list'
          ? {
              ...common,
              source: 'list',
              publicCode: parsed.data.publicCode,
              lines: parsed.data.lines,
            }
          : { ...common, source: 'cart', lines: parsed.data.lines },
    };
  }

  /** Maps a saved idempotency row to the outcome to return, or null when none is available yet. */
  private replayOutcome(
    saved: CheckoutIdempotency | null,
    fingerprint: string,
  ): CheckoutAcceptResult | null {
    if (!saved) return null;
    if (saved.fingerprint !== fingerprint) {
      return rejected(
        409,
        'ORDERS_IDEMPOTENCY_CONFLICT',
        'Idempotency conflict: payload does not match original request',
      );
    }
    if (saved.response) {
      return { success: true, status: 201, data: saved.response };
    }
    return null;
  }

  /**
   * The acceptance transaction: claim the idempotency key, re-quote, verify unlocked availability,
   * create the order, enqueue the acceptance event, and persist the outcome atomically with zero
   * `inventory.*` writes (ADR-0024).
   */
  private async placeOrder(
    tx: OrderTransaction,
    request: AcceptRequest,
  ): Promise<CheckoutAcceptResult> {
    const {
      source,
      publicCode,
      lines,
      confirmation,
      paymentMethod,
      address,
      userId,
      guestEmail,
      idempotencyKey,
      scope,
      fingerprint,
    } = request;

    // 1. Insert idempotency row first inside acceptance transaction so concurrent retries serialize
    const claim = await checkoutIdempotencyQueries.claimKey(
      {
        scope,
        key: idempotencyKey,
        fingerprint,
      },
      tx,
    );

    // 2. Re-quote authoritatively under FOR SHARE locks (ordered by variant ID to prevent deadlocks)
    let attribution: ListAttribution | undefined;
    let calculation;
    if (source === 'list') {
      const listCalculation = await calculateListQuote(
        { publicCode, lines: lines },
        tx,
        this.clock(),
      );
      calculation = listCalculation;
      attribution = listCalculation.attribution;
    } else {
      calculation = await this.calculateQuote(lines, tx);
    }
    const { quote: freshQuote, variantMap } = calculation;

    // Domain confirms canonical terms without allocating or locking stock (ADR-0024).
    let buyer;
    if (userId) {
      buyer = { kind: 'customer' as const, customerId: domainId<'Customer'>(userId) };
    } else {
      assertInvariant(guestEmail !== undefined, 'Expected a value');
      buyer = guestBuyer(guestEmail);
    }
    const acceptance = acceptOrder({
      reference: generateOrderReference(randomBytes),
      buyer,
      contactPhone: egyptianMobile(address.phone),
      shippingAddress: shippingAddress({
        ...address,
        governorate: address.governorate ?? address.city,
      }),
      paymentMethod,
      quote: freshQuote,
      confirmation,
      digestTerms: computeConfirmation,
    });
    const accepted = acceptance.order;

    // Resolve pack -> base-unit mappings once inside the acceptance transaction and freeze
    // `stockVariantId` / `unitsPerItem` on every created order item (ADR-0028, #653 §6).
    const orderedVariantIds = [...new Set(accepted.lines.map((line) => line.variantId))].sort(
      (a, b) => a - b,
    );
    const stockUnitByVariant = await stockUnits(orderedVariantIds, tx);
    const requestedByStockVariant = new Map<number, number>();
    const lineVariantsByStockVariant = new Map<number, number[]>();
    for (const line of accepted.lines) {
      const mapping = stockUnitByVariant.get(line.variantId);
      assertInvariant(
        mapping !== undefined,
        `Stock unit mapping missing for variant ${String(line.variantId)}`,
      );
      const baseUnits = line.quantity * mapping.unitsPerItem;
      requestedByStockVariant.set(
        mapping.stockVariantId,
        (requestedByStockVariant.get(mapping.stockVariantId) ?? 0) + baseUnits,
      );
      const lineVariants = lineVariantsByStockVariant.get(mapping.stockVariantId) ?? [];
      if (!lineVariants.includes(line.variantId)) lineVariants.push(line.variantId);
      lineVariantsByStockVariant.set(mapping.stockVariantId, lineVariants);
    }

    // Unlocked availability check in base units across active warehouses; refuses short orders
    // and rolls back the idempotency claim without writing any inventory.* row.
    const stockVariantIds = [...requestedByStockVariant.keys()].sort((a, b) => a - b);
    const inventory = await loadInventory();
    const availableByStockVariant = await inventory.getAvailableQuantitiesByVariantIds(
      stockVariantIds,
      tx,
    );
    const shortfalls: StockShortfall[] = [];
    for (const stockVariantId of stockVariantIds) {
      const requested = requestedByStockVariant.get(stockVariantId) ?? 0;
      const available = availableByStockVariant.get(stockVariantId) ?? 0;
      if (available < requested) {
        const affectedLineVariants = lineVariantsByStockVariant.get(stockVariantId) ?? [
          stockVariantId,
        ];
        for (const variantId of affectedLineVariants) {
          shortfalls.push({
            variantId: domainId<'ProductVariant'>(variantId),
            requested,
            available,
          });
        }
      }
    }
    if (shortfalls.length > 0) {
      throw new InsufficientStockError(shortfalls);
    }

    // 4. Create the Order and Order Items (reuses variantMap without redundant second query)
    const create = (reference: string) =>
      orderQueries.create(
        {
          orderReference: reference,
          userId,
          guestEmail,
          status: accepted.status,
          paymentStatus: accepted.paymentStatus,
          subtotal: moneyToDecimal(accepted.totals.netSubtotal),
          shippingCost: moneyToDecimal(accepted.totals.shipping),
          totalAmount: moneyToDecimal(accepted.totals.total),
          listOfferBasisPoints: attribution?.listOfferBasisPoints ?? undefined,
          discountTotal: moneyToDecimal(accepted.totals.discount),
          currency: accepted.currency,
          paymentMethod: accepted.paymentMethod,
          schoolSupplyListId: attribution?.schoolSupplyListId,
          schoolSupplyListPublicCode: attribution?.schoolSupplyListPublicCode,
          schoolSupplyListPublishedAt: attribution?.schoolSupplyListPublishedAt,
          businessPartnerId: attribution?.businessPartnerId,
          shippingAddressSnapshot: { ...accepted.shippingAddress, phone: accepted.contactPhone },
          items: accepted.lines.map((line) => {
            const meta = variantMap.get(line.variantId);
            const mapping = stockUnitByVariant.get(line.variantId);
            assertInvariant(
              meta && meta.productId && meta.sku && mapping,
              `Catalog metadata missing or incomplete for variant ${String(line.variantId)}`,
            );
            return {
              productId: meta.productId,
              variantId: line.variantId,
              stockVariantId: mapping.stockVariantId,
              unitsPerItem: mapping.unitsPerItem,
              quantity: line.quantity,
              unitPriceSnapshot: moneyToDecimal(line.unitPrice),
              totalPrice: moneyToDecimal(line.lineTotal),
              unitPrice: moneyToDecimal(line.unitPrice),
              discountAmount: moneyToDecimal(
                sumMoney(line.discounts.map((discount) => discount.amount)),
              ),
              lineTotal: moneyToDecimal(line.lineTotal),
              productNameSnapshot: line.productName,
              productSkuSnapshot: line.sku,
              variantSkuSnapshot: line.sku,
              variantSnapshot: (meta.localizedLabel as Record<string, unknown> | null) ?? {},
              schoolSupplyListItemId: line.supplyListItemId ?? undefined,
              isSubstitute: line.isSubstitute ?? undefined,
            };
          }),
        },
        tx,
      );

    // Keep reference collision retries within savepoints, as before.
    let stored;
    let reference = accepted.reference;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        stored = await create(reference);
        break;
      } catch (err) {
        if (!orderQueries.isOrderReferenceConflict(err) || attempt === 4) throw err;
        reference = generateOrderReference(randomBytes);
      }
    }
    assertInvariant(stored, 'Failed to create order');
    const { order } = stored;

    // Order-accepted v1 event goes to the outbox in this transaction; worker handles delivery
    await this.enqueue(tx, orderAcceptedId(order.id), ORDER_ACCEPTED_KIND, {
      orderId: order.id,
      amountDue: order.totalAmount,
      method: order.paymentMethod ?? accepted.paymentMethod,
    });

    await audit.record(tx, {
      adminUserId: null,
      entityType: 'order',
      entityId: String(order.id),
      action: 'order_accepted',
      newValues: {
        orderId: order.id,
        reference: order.orderReference,
        itemCount: accepted.lines.reduce((sum, line) => sum + line.quantity, 0),
        totalAmount: order.totalAmount,
        method: order.paymentMethod ?? accepted.paymentMethod,
      },
      createdAt: this.clock(),
    });

    const receipt: CheckoutReceipt = {
      order: {
        id: order.id,
        orderReference: order.orderReference,
        status: order.status,
        paymentStatus: order.paymentStatus,
        totalAmount: order.totalAmount,
        currency: order.currency,
      },
      message: ORDER_SUCCESS_MESSAGES.ORDER_CREATED,
    };

    // 7. Persist outcome on the idempotency row before commit
    await checkoutIdempotencyQueries.recordSuccess(
      claim.id,
      {
        orderId: order.id,
        orderReference: order.orderReference,
        response: receipt,
      },
      tx,
    );

    return {
      success: true,
      status: 201,
      data: receipt,
    };
  }

  /** Translates a failed acceptance transaction into a client-facing result, or rethrows. */
  private async recoverAcceptFailure(
    err: unknown,
    request: AcceptRequest,
  ): Promise<CheckoutAcceptResult> {
    if (checkoutIdempotencyQueries.isScopeKeyConflict(err)) {
      // A concurrent attempt holds this key; wait briefly for its outcome and replay it.
      for (let attempt = 0; attempt < 10; attempt++) {
        const replay = this.replayOutcome(
          await checkoutIdempotencyQueries.findByScopeAndKey(request.scope, request.idempotencyKey),
          request.fingerprint,
        );
        if (replay) return replay;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      // The winning attempt hasn't recorded an outcome yet; tell the client to retry the same
      // key rather than surfacing a 500.
      return rejected(
        409,
        'ORDERS_CHECKOUT_IN_PROGRESS',
        'A request with this Idempotency-Key is still being processed; retry shortly',
      );
    }

    const mapped = this.mapExpectedError(err);
    if (mapped) return mapped;
    throw err;
  }

  /**
   * Re-quotes lines authoritatively from the catalog, optionally locking variants FOR SHARE.
   * Orders variants by variant ID for deterministic lock acquisition.
   */
  private async calculateQuote(
    lines: Array<{ variantId: number; quantity: number }>,
    tx?: OrderTransaction,
  ): Promise<{
    quote: Quote;
    variantMap: Map<
      number,
      {
        id: number;
        productId: number;
        sku: string;
        localizedLabel: unknown;
        productName: unknown;
      }
    >;
  }> {
    // Domain merges and validates the lines before any database module loads.
    const merged = cart(lines.map((line) => ({ ...line, variantId: line.variantId as VariantId })));
    const variantIds = [...merged.lines.map((line) => line.variantId)].sort((a, b) => a - b);
    const executor = await resolveOrderExecutor(tx);

    if (tx) {
      const locked = await lockVariantsForShare(tx, variantIds);
      if (
        locked.length !== variantIds.length ||
        locked.some((row) => !row.variantActive || !row.productActive)
      ) {
        throw new UnavailableVariantError();
      }
    } else {
      const candidates = await (
        await import('@findeg/catalog')
      ).findVariantCandidatesForCategory({ variantIds }, executor);
      if (candidates.length !== variantIds.length) {
        throw new UnavailableVariantError();
      }
    }

    const availableVariants = await getVariantDisplayDetails(variantIds, executor);
    if (availableVariants.length !== variantIds.length) {
      throw new UnavailableVariantError();
    }

    const variantMap = new Map(
      availableVariants.map((v) => [
        v.variantId,
        {
          id: v.variantId,
          productId: v.productId,
          sku: v.sku,
          localizedLabel: v.variantLabel,
          productName: v.productName,
          basePrice: v.price,
        },
      ]),
    );
    const quote = priceQuote(
      { kind: 'cart' },
      merged.lines.map((line) => {
        const variant = variantMap.get(line.variantId);
        assertInvariant(variant, 'Expected a value');
        const name = variant.productName as Record<string, string>;
        return {
          ...line,
          unitPrice: moneyFromDecimal(variant.basePrice),
          sku: sku(variant.sku),
          productName: name.en || name.ar || '',
        };
      }),
      this.clock(),
    );
    return { quote, variantMap };
  }
}

export function createCheckoutService(options: CheckoutServiceOptions): ICheckoutService {
  return new CheckoutService(options);
}
