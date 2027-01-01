'use client';
import { DEFAULT_CURRENCY } from '@findeg/domain';

import {
  FLAT_SHIPPING_FEE,
  sumMoney,
  multiplyMoney,
  addMoney,
  moneyFromDecimal,
  type PaymentMethod,
} from '@findeg/domain';

import { useState, useRef, useEffect } from 'react';
import { useCart } from '@hooks/useCart';
import { Button } from '@findeg/ui';
import { useTranslations } from 'next-intl';
import type {
  CheckoutAcceptFailure,
  CheckoutOrderInput,
  CheckoutQuote,
  SignedCheckoutQuote,
} from '@findeg/orders/types';
import { placeOrder, quoteCheckout } from '@/data/orders/actions';
import { SectionStateEmpty } from '@components/shared/state/SectionStateEmpty';
import { useCheckoutForm, type CheckoutValidationError } from './useCheckoutForm';
import { ShippingForm } from '../_components/ShippingForm';
import { PaymentForm } from '../_components/PaymentForm';
import { OrderSummary } from '../_components/OrderSummary';
import type {
  CheckoutClientProps,
  CheckoutTotals,
  PlaceOrderResult,
} from './CheckoutClient.interface';
import { getGuestId } from './CheckoutClient.interface';
import { OrderConfirmation } from './OrderConfirmation';
import { AcceptanceFailureNotice, type AcceptanceFailure } from './AcceptanceFailureNotice';
import {
  linesForPost,
  listCompleteness,
  loadSelection,
  resetSelection,
  seedSelection,
  type ListSelection,
} from '@/lib/list-selection/list-selection';

/** The order body as sent: COD is the only supported payment method (ADR-0007). */
type PendingOrderPayload = CheckoutOrderInput & {
  paymentMethod: PaymentMethod;
  quoteToken: string;
};

interface PendingAttempt {
  signature: string;
  checkoutKey: string;
  totals: CheckoutTotals;
  quote: SignedCheckoutQuote;
  payload: PendingOrderPayload;
}

function toCheckoutTotals(quote: CheckoutQuote): CheckoutTotals {
  return {
    subtotal: moneyFromDecimal(quote.subtotal),
    shippingCost: moneyFromDecimal(quote.shipping),
    total: moneyFromDecimal(quote.total),
    currency: quote.currency,
  };
}

/**
 * Render shipping and payment forms followed by order confirmation for a cart or supply list.
 * Cart checkout shows the empty state until hydration; list checkout starts from its default
 * selection, then loads the saved selection. Successful orders clear the cart or reset the
 * list selection. Submission failures are displayed in the checkout.
 * @throws {Error} If rendered outside a CartProvider.
 */
export function CheckoutClient({
  initialPrefill,
  checkoutSource = { source: 'cart' },
}: CheckoutClientProps) {
  const t = useTranslations();
  const { cartItems, cartTotal, clearCart } = useCart();
  const list = checkoutSource.source === 'list' ? checkoutSource.list : null;
  const sourceKey = list ? `list:${list.publicCode}` : 'cart';
  const [selection, setSelection] = useState<ListSelection | null>(() =>
    list ? seedSelection(list) : null,
  );
  const [hydratedListKey, setHydratedListKey] = useState<string | null>(null);
  const [hasHydrated, setHasHydrated] = useState(false);
  useEffect(() => setHasHydrated(true), []);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [orderResult, setOrderResult] = useState<PlaceOrderResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [acceptanceFailure, setAcceptanceFailure] = useState<AcceptanceFailure | null>(null);
  const [validatedTotals, setValidatedTotals] = useState<CheckoutTotals | null>(null);
  const pendingAttemptsRef = useRef(new Map<string, PendingAttempt>());
  const selectedLines = list && selection ? linesForPost(selection) : [];
  const checkoutLines = list
    ? selectedLines
    : cartItems.map((item) => ({
        variantId: Number(item.variantId),
        quantity: item.quantity,
      }));
  // The Cart provider can load before this streamed page hydrates. Match the
  // server's empty Cart on the first render, then show the loaded checkout.
  const hasItems = (list !== null || hasHydrated) && checkoutLines.length > 0;
  const {
    formValues,
    paymentMethod,
    setPaymentMethod,
    canSubmit,
    setField,
    touchField,
    revealAllErrors,
    getFieldError,
  } = useCheckoutForm({
    cartItemsCount: checkoutLines.length,
    initialValues: initialPrefill || undefined,
  });

  // Reset attempt key and payload if checkout inputs change so modified orders get a fresh key.
  // Keyed on a content signature, not object identity: a cart refetch or re-render that yields
  // equal values must not discard the key mid-retry.
  const inputsSignature = JSON.stringify([sourceKey, formValues, checkoutLines, paymentMethod]);

  useEffect(() => {
    if (!list) {
      setSelection(null);
      setHydratedListKey(null);
      return;
    }
    setSelection(loadSelection(list, window.localStorage).selection);
    setHydratedListKey(sourceKey);
  }, [list, sourceKey]);

  useEffect(() => {
    // A list's persisted selection loads after the first render. Do not compare
    // against the transient selection left by another source and discard a
    // perfectly matching retry attempt before hydration finishes.
    if (list && hydratedListKey !== sourceKey) return;
    const attempt = pendingAttemptsRef.current.get(sourceKey);
    if (attempt && attempt.signature !== inputsSignature) {
      pendingAttemptsRef.current.delete(sourceKey);
      setValidatedTotals(null);
      setAcceptanceFailure(null);
      return;
    }
    setValidatedTotals(attempt?.totals ?? null);
    setAcceptanceFailure(null);
  }, [hydratedListKey, inputsSignature, list, sourceKey]);

  useEffect(() => {
    setOrderResult(null);
    setErrorMessage(null);
  }, [sourceKey]);

  /** Drops the pending attempt and the quote it produced, so the summary never shows stale totals. */
  function discardAttempt() {
    pendingAttemptsRef.current.delete(sourceKey);
    setValidatedTotals(null);
    setAcceptanceFailure(null);
  }

  const subtotal = list
    ? sumMoney(
        selectedLines.map((line) => {
          const item = list.items.find((candidate) => candidate.id === line.listItemId);
          const variant = item?.eligibleVariants.find(
            (candidate) => candidate.variantId === line.variantId,
          );
          return multiplyMoney(moneyFromDecimal(variant?.price ?? '0'), line.quantity);
        }),
      )
    : cartTotal;
  const orderSummary = validatedTotals || {
    subtotal,
    shippingCost: FLAT_SHIPPING_FEE,
    total: addMoney(subtotal, FLAT_SHIPPING_FEE),
    currency: DEFAULT_CURRENCY,
  };
  const acceptanceItems = list
    ? selectedLines.flatMap((line) => {
        const item = list.items.find((candidate) => candidate.id === line.listItemId);
        const variant =
          item?.eligibleVariants.find((candidate) => candidate.variantId === line.variantId) ??
          (item?.defaultVariant.variantId === line.variantId ? item.defaultVariant : undefined);
        if (!item) return [];
        return [
          {
            listItemId: line.listItemId,
            variantId: line.variantId,
            productName:
              variant?.name.en || variant?.name.ar || item.label.en || item.label.ar || '',
            variantLabel: variant?.variantLabel?.en || variant?.variantLabel?.ar || undefined,
          },
        ];
      })
    : cartItems.map((item) => ({
        variantId: Number(item.variantId),
        productName: item.productName || '',
        variantLabel: item.variantLabel || undefined,
      }));

  /**
   *
   */
  function toFieldErrorMessage(error: CheckoutValidationError | null) {
    if (!error) return null;
    switch (error) {
      case 'fullName_required':
        return t('Pages.Checkout.ErrorFullName');
      case 'email_invalid':
        return t('Pages.Checkout.ErrorEmail');
      case 'phone_invalid':
        return t('Pages.Checkout.ErrorPhone');
      case 'city_required':
        return t('Pages.Checkout.ErrorCity');
      case 'area_required':
        return t('Pages.Checkout.ErrorArea');
      case 'street_required':
        return t('Pages.Checkout.ErrorStreet');
      default:
        return null;
    }
  }

  /**
   *
   */
  async function handlePlaceOrder(event?: React.FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!canSubmit) {
      revealAllErrors();
      return;
    }
    setErrorMessage(null);
    setAcceptanceFailure(null);
    setOrderResult(null);
    setIsSubmitting(true);
    try {
      const guestId = getGuestId();
      let checkoutKey: string;
      let orderPayload: PendingOrderPayload;
      let activeQuote: SignedCheckoutQuote;

      const pendingAttempt = pendingAttemptsRef.current.get(sourceKey);
      if (pendingAttempt) {
        // Reuse original key and payload on retry so that matching replays return the stored order
        // even after quote expiry or a price change (ADR-0005 / #652 §2).
        checkoutKey = pendingAttempt.checkoutKey;
        orderPayload = pendingAttempt.payload;
        activeQuote = pendingAttempt.quote;
        setValidatedTotals(pendingAttempt.totals);
      } else {
        const address = {
          fullName: formValues.fullName.trim(),
          phone: formValues.phone.trim(),
          city: formValues.city.trim(),
          area: formValues.area.trim(),
          street: formValues.street.trim(),
          building: formValues.building.trim() || undefined,
          floor: formValues.floor.trim() || undefined,
          apartment: formValues.apartment.trim() || undefined,
          notes: formValues.notes.trim() || undefined,
        };
        const sourceInput = list
          ? { source: 'list' as const, publicCode: list.publicCode, lines: selectedLines }
          : { source: 'cart' as const, lines: checkoutLines };

        const validateResult = await quoteCheckout({
          ...sourceInput,
          address,
          paymentMethod,
        });
        if (!validateResult.ok) {
          const message =
            typeof validateResult.error.details?.message === 'string'
              ? validateResult.error.details.message
              : t('Pages.Checkout.ValidationFailed');
          throw new Error(message);
        }
        activeQuote = validateResult.data;
        const totals = toCheckoutTotals(activeQuote);
        setValidatedTotals(totals);

        checkoutKey = crypto.randomUUID();
        orderPayload = {
          ...sourceInput,
          confirmation: activeQuote.confirmation,
          quoteToken: activeQuote.quoteToken,
          address,
          paymentMethod,
          guestEmail: formValues.guestEmail.trim() || undefined,
        };

        pendingAttemptsRef.current.set(sourceKey, {
          signature: inputsSignature,
          checkoutKey,
          totals,
          quote: activeQuote,
          payload: orderPayload,
        });
      }

      const submitWithAttempt = (key: string, payload: PendingOrderPayload) =>
        placeOrder({
          ...payload,
          checkoutKey: key,
          guestId,
        });

      let orderResponse = await submitWithAttempt(checkoutKey, orderPayload);
      let expiryRetried = false;

      // On ORDERS_QUOTE_EXPIRED, auto-resubmit ONCE with a fresh key if the digest is unchanged.
      while (!orderResponse.ok && orderResponse.error.code === 'ORDERS_QUOTE_EXPIRED') {
        const freshQuote = orderResponse.error.details?.quote as SignedCheckoutQuote | undefined;
        if (!freshQuote?.quoteToken) {
          discardAttempt();
          const message =
            typeof orderResponse.error.details?.message === 'string'
              ? orderResponse.error.details.message
              : t('Pages.Checkout.OrderCreationFailed');
          throw new Error(message);
        }
        const freshTotals = toCheckoutTotals(freshQuote);
        const freshKey = crypto.randomUUID();
        const freshPayload: PendingOrderPayload = {
          ...orderPayload,
          confirmation: freshQuote.confirmation,
          quoteToken: freshQuote.quoteToken,
        };
        pendingAttemptsRef.current.set(sourceKey, {
          signature: inputsSignature,
          checkoutKey: freshKey,
          totals: freshTotals,
          quote: freshQuote,
          payload: freshPayload,
        });
        setValidatedTotals(freshTotals);

        if (freshQuote.confirmation !== activeQuote.confirmation) {
          setAcceptanceFailure({
            kind: 'reconfirmation-required',
            previousQuote: activeQuote,
            quote: freshQuote,
          });
          return;
        }
        if (expiryRetried) {
          const message =
            typeof orderResponse.error.details?.message === 'string'
              ? orderResponse.error.details.message
              : t('Pages.Checkout.OrderCreationFailed');
          throw new Error(message);
        }
        expiryRetried = true;
        checkoutKey = freshKey;
        orderPayload = freshPayload;
        activeQuote = freshQuote;
        orderResponse = await submitWithAttempt(checkoutKey, orderPayload);
      }

      if (!orderResponse.ok) {
        const errorCode = orderResponse.error.code;
        const details = orderResponse.error.details ?? {};
        const message =
          typeof details.message === 'string'
            ? details.message
            : t('Pages.Checkout.OrderCreationFailed');

        if (errorCode === 'reconfirmation-required' && details.quote) {
          const quote = details.quote as SignedCheckoutQuote;
          const totals = toCheckoutTotals(quote);
          pendingAttemptsRef.current.set(sourceKey, {
            signature: inputsSignature,
            checkoutKey: crypto.randomUUID(),
            totals,
            quote,
            payload: {
              ...orderPayload,
              confirmation: quote.confirmation,
              quoteToken: quote.quoteToken,
            },
          });
          setValidatedTotals(totals);
          setAcceptanceFailure({
            kind: 'reconfirmation-required',
            previousQuote: activeQuote,
            quote,
          });
          return;
        }

        const shortfalls = details.shortfalls as CheckoutAcceptFailure['error']['shortfalls'];
        if (errorCode === 'ORDERS_INSUFFICIENT_STOCK' && shortfalls?.length) {
          discardAttempt();
          setAcceptanceFailure({
            kind: 'insufficient-stock',
            shortfalls,
          });
          return;
        }

        // Keep key and payload on ORDERS_CHECKOUT_IN_PROGRESS (and thrown network errors);
        // drop them on definite business/validation rejections.
        if (errorCode !== 'ORDERS_CHECKOUT_IN_PROGRESS') {
          discardAttempt();
        }
        throw new Error(message);
      }

      const receipt = orderResponse.data;
      pendingAttemptsRef.current.delete(sourceKey);
      setOrderResult({
        success: true,
        orderId: receipt.order.id,
        orderReference: receipt.order.orderReference,
        message: receipt.message || t('Pages.Checkout.OrderCreatedSuccessfully'),
      });
      if (list) {
        resetSelection(list.publicCode, window.localStorage);
        setSelection(seedSelection(list));
      } else {
        clearCart();
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : t('Pages.Checkout.FailedToPlaceOrder');
      setErrorMessage(message);
      setOrderResult({ success: false, message });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main
      className="bg-slate-50 dark:bg-slate-900/30 min-h-screen py-10 lg:py-16"
      aria-labelledby="checkout-title"
    >
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6 lg:px-8">
        <div className="mb-10 text-center">
          <h1
            id="checkout-title"
            className="text-4xl font-black tracking-tight text-slate-900 dark:text-white mb-4"
          >
            {t('Pages.Checkout.Title') || 'Secure Checkout'}
          </h1>
          {!orderResult?.success && hasItems && (
            <p className="text-lg text-slate-500 max-w-lg mx-auto">
              {t('Pages.Checkout.Subtitle')}
            </p>
          )}
        </div>

        {!hasItems && !orderResult?.success && (
          <SectionStateEmpty
            title={t('Pages.Cart.Empty')}
            description={t('Pages.Checkout.EmptyDescription')}
            ctaLabel={t('Pages.Checkout.ContinueShopping')}
            ctaHref="/shop"
          />
        )}

        {orderResult?.success ? (
          <OrderConfirmation
            result={orderResult}
            continueLabel={t('Pages.Checkout.ContinueShopping')}
            confirmTitle={t('Pages.Checkout.OrderConfirmed')}
            orderReferenceLabel={t('Pages.Checkout.OrderReference')}
            trackOrderLabel={t('Pages.Checkout.TrackOrder')}
          />
        ) : hasItems ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-10 lg:gap-12">
            <form
              className="lg:col-span-2 space-y-10 order-2 lg:order-1"
              onSubmit={handlePlaceOrder}
              noValidate
              aria-busy={isSubmitting}
            >
              <div className="space-y-6">
                <div className="flex items-center gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div className="flex size-8 items-center justify-center rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold text-sm">
                    1
                  </div>
                  <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {t('Pages.Checkout.ShippingInformation')}
                  </h2>
                </div>
                <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-surface-dark p-6 md:p-8 shadow-sm">
                  <ShippingForm
                    formValues={formValues}
                    setField={setField}
                    touchField={touchField}
                    toFieldErrorMessage={toFieldErrorMessage}
                    getFieldError={getFieldError}
                    t={t}
                  />
                </div>
              </div>

              <div className="space-y-6">
                <div className="flex items-center gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div className="flex size-8 items-center justify-center rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold text-sm">
                    2
                  </div>
                  <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {t('Pages.Checkout.PaymentMethod')}
                  </h2>
                </div>
                <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-surface-dark p-6 md:p-8 shadow-sm">
                  <PaymentForm
                    paymentMethod={paymentMethod}
                    setPaymentMethod={setPaymentMethod}
                    t={t}
                  />
                </div>
              </div>

              {errorMessage && (
                <div
                  className="rounded-xl border border-destructive bg-destructive/10 p-4 text-destructive font-medium flex items-start gap-3"
                  role="alert"
                  aria-live="assertive"
                >
                  <span className="material-symbols-outlined mt-0.5">error</span>
                  <p>{errorMessage}</p>
                </div>
              )}

              {acceptanceFailure && (
                <AcceptanceFailureNotice
                  failure={acceptanceFailure}
                  items={acceptanceItems}
                  isSubmitting={isSubmitting}
                  onConfirm={() => void handlePlaceOrder()}
                  t={t}
                />
              )}

              <Button
                size="lg"
                className="w-full text-lg h-16 rounded-full shadow-xl shadow-primary/25 hover:scale-[1.02] transition-transform"
                disabled={!canSubmit || isSubmitting}
                type="submit"
              >
                {isSubmitting ? (
                  <span className="flex items-center gap-2">
                    <div className="size-5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                    {t('Pages.Checkout.PlacingOrder')}
                  </span>
                ) : (
                  t('Pages.Checkout.PlaceOrder')
                )}
              </Button>
            </form>
            <div className="lg:col-span-1 order-1 lg:order-2">
              <OrderSummary
                orderSummary={orderSummary}
                cartItemsCount={checkoutLines.length}
                listCompleteness={list && selection ? listCompleteness(list, selection) : undefined}
                t={t}
              />
            </div>
          </div>
        ) : null}
      </div>
    </main>
  );
}
