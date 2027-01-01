import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicSupplyList } from '@findeg/school-lists';

const cart = vi.hoisted(() => ({
  clearCart: vi.fn(),
  cartItems: [
    {
      productId: 10,
      variantId: 101,
      sku: 'PEN-BLUE',
      productName: 'Blue pen',
      variantLabel: '0.7 mm',
      quantity: 1,
      unitPrice: 10,
      currency: 'EGP',
    },
  ],
}));

const actions = vi.hoisted(() => ({
  quoteCheckout: vi.fn(),
  placeOrder: vi.fn(),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@hooks/useCart', () => ({
  useCart: () => ({
    cartItems: cart.cartItems,
    cartTotal: 1000n,
    clearCart: cart.clearCart,
  }),
}));
vi.mock('@i18n/navigation', () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/data/orders/actions', () => ({
  quoteCheckout: actions.quoteCheckout,
  placeOrder: actions.placeOrder,
}));

import { CheckoutClient } from './CheckoutClient';

const initialPrefill = {
  fullName: 'Mona Ahmed',
  guestEmail: 'mona@example.com',
  phone: '01012345678',
  city: 'Cairo',
  area: 'Nasr City',
  street: 'Makram Ebeid',
  building: '',
  floor: '',
  apartment: '',
  notes: '',
};

const originalQuote = {
  lines: [{ variantId: 101, quantity: 1, unitPrice: '10.00', discounts: [], lineTotal: '10.00' }],
  shipping: '50.00',
  subtotal: '10.00',
  total: '60.00',
  currency: 'EGP' as const,
  confirmation: 'confirmation-original',
  quoteToken: 'token-original',
};

const refreshedSameTermsQuote = {
  ...originalQuote,
  quoteToken: 'token-refreshed-same',
};

const changedQuote = {
  ...originalQuote,
  lines: [
    {
      variantId: 101,
      quantity: 1,
      unitPrice: '12.00',
      discounts: [{ source: 'list-offer', amount: '2.00' }],
      lineTotal: '10.00',
    },
  ],
  shipping: '55.00',
  total: '65.00',
  confirmation: 'confirmation-changed',
  quoteToken: 'token-changed',
};

const supplyList: PublicSupplyList = {
  id: 72,
  publicCode: 'a'.repeat(32),
  status: 'published',
  grade: 'Grade 1',
  academicYear: '2026/2027',
  title: { en: 'Grade 1 supplies' },
  description: null,
  heroImageUrl: null,
  school: { id: 1, nameEn: 'Nile School', nameAr: 'مدرسة النيل', logoUrl: null },
  replacementPublicCode: null,
  offer: null,
  items: [
    {
      id: 7,
      required: true,
      quantity: 3,
      exactItem: true,
      specification: null,
      label: { en: 'Blue pen' },
      note: null,
      defaultVariant: {
        variantId: 101,
        sku: 'PEN-BLUE',
        name: { en: 'Blue pen' },
        variantLabel: { en: '0.7 mm' },
        brand: null,
        price: '10.00',
        inStock: true,
      },
      eligibleVariants: [
        {
          variantId: 101,
          sku: 'PEN-BLUE',
          name: { en: 'Blue pen' },
          variantLabel: { en: '0.7 mm' },
          brand: null,
          price: '10.00',
          inStock: true,
          differingAttributes: {},
        },
      ],
    },
  ],
};

describe('CheckoutClient Server Actions, hydration, and acceptance failures', () => {
  const loadedCartItems = cart.cartItems;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('crypto', {
      randomUUID: vi.fn().mockReturnValueOnce('guest-id').mockReturnValue('key'),
    });
    window.localStorage.clear();
    cart.cartItems = loadedCartItems;
    cart.clearCart.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps exact decimal list totals beyond Number precision', () => {
    const expensiveList = {
      ...supplyList,
      items: supplyList.items.map((item) => ({
        ...item,
        quantity: 3,
        eligibleVariants: item.eligibleVariants.map((variant) => ({
          ...variant,
          price: '90071992547409.91',
        })),
      })),
    };
    render(
      <CheckoutClient
        initialPrefill={initialPrefill}
        checkoutSource={{
          source: 'list',
          publicCode: expensiveList.publicCode,
          list: expensiveList,
        }}
      />,
    );
    expect(screen.getByText('EGP 270215977642229.73')).toBeInTheDocument();
    expect(screen.getByText('EGP 270215977642279.73')).toBeInTheDocument();
  });

  it('hydrates server-empty checkout when the Cart has already loaded before the page hydrates', async () => {
    const loadedItems = cart.cartItems;
    const container = document.createElement('div');
    const recoverableError = vi.fn();
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      cart.cartItems = [];
      container.innerHTML = renderToString(<CheckoutClient initialPrefill={initialPrefill} />);
      document.body.appendChild(container);
      cart.cartItems = loadedItems;
      await act(async () => {
        root = hydrateRoot(container, <CheckoutClient initialPrefill={initialPrefill} />, {
          onRecoverableError: recoverableError,
        });
      });
      expect(recoverableError).not.toHaveBeenCalled();
      expect(container.querySelector('#fullName')).not.toBeNull();
    } finally {
      cart.cartItems = loadedItems;
      await act(async () => root?.unmount());
      container.remove();
    }
  });

  it('renders an empty cart on the server even when cart data is already available', () => {
    const container = document.createElement('div');
    container.innerHTML = renderToString(<CheckoutClient initialPrefill={initialPrefill} />);
    expect(container).toHaveTextContent('Pages.Cart.Empty');
    expect(container.querySelector('#fullName')).toBeNull();
  });

  it('shows items arriving after hydration and returns to the empty state when removed', () => {
    cart.cartItems = [];
    const view = render(<CheckoutClient initialPrefill={initialPrefill} />);
    expect(screen.getByText('Pages.Cart.Empty')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Pages.Checkout.PlaceOrder' }),
    ).not.toBeInTheDocument();
    cart.cartItems = loadedCartItems;
    view.rerender(<CheckoutClient initialPrefill={initialPrefill} />);
    expect(screen.getByRole('button', { name: 'Pages.Checkout.PlaceOrder' })).toBeEnabled();
    expect(screen.queryByText('Pages.Cart.Empty')).not.toBeInTheDocument();
    cart.cartItems = [];
    view.rerender(<CheckoutClient initialPrefill={initialPrefill} />);
    expect(screen.getByText('Pages.Cart.Empty')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Pages.Checkout.PlaceOrder' }),
    ).not.toBeInTheDocument();
  });

  it('preserves the server-rendered list checkout through hydration with an empty cart', async () => {
    cart.cartItems = [];
    const checkout = (
      <CheckoutClient
        initialPrefill={initialPrefill}
        checkoutSource={{ source: 'list', publicCode: supplyList.publicCode, list: supplyList }}
      />
    );
    const container = document.createElement('div');
    const onRecoverableError = vi.fn();
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      container.innerHTML = renderToString(checkout);
      expect(container.querySelector('#fullName')).toHaveValue(initialPrefill.fullName);
      expect(container).not.toHaveTextContent('Pages.Cart.Empty');
      document.body.appendChild(container);
      await act(async () => {
        root = hydrateRoot(container, checkout, { onRecoverableError });
      });
      expect(onRecoverableError).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Pages.Checkout.PlaceOrder' })).toBeEnabled();
    } finally {
      await act(async () => root?.unmount());
      container.remove();
    }
  });

  it('keeps an empty supply list empty even when the ordinary cart has items', () => {
    const emptyList = { ...supplyList, items: [] };
    const checkout = (
      <CheckoutClient
        initialPrefill={initialPrefill}
        checkoutSource={{ source: 'list', publicCode: emptyList.publicCode, list: emptyList }}
      />
    );
    const container = document.createElement('div');
    container.innerHTML = renderToString(checkout);
    expect(container).toHaveTextContent('Pages.Cart.Empty');
    render(checkout);
    expect(screen.getByText('Pages.Cart.Empty')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Pages.Checkout.PlaceOrder' }),
    ).not.toBeInTheDocument();
  });

  it('shows a changed Quote and resubmits its new digest and token only after the Customer confirms', async () => {
    actions.quoteCheckout.mockResolvedValueOnce({ ok: true, data: originalQuote });
    actions.placeOrder
      .mockResolvedValueOnce({
        ok: false,
        error: {
          code: 'reconfirmation-required',
          details: {
            message: 'Quote terms have changed; reconfirmation required',
            quote: changedQuote,
          },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          order: { id: 22, orderReference: 'FE-ABC123' },
          message: 'Order received',
        },
      });

    render(<CheckoutClient initialPrefill={initialPrefill} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pages.Checkout.PlaceOrder' }));

    expect(
      await screen.findByRole('heading', { name: 'Pages.Checkout.ReconfirmationTitle' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Blue pen')).toBeInTheDocument();
    expect(screen.getByText('EGP 10.00 → EGP 12.00')).toBeInTheDocument();
    expect(
      screen.getByText('Pages.Checkout.NoDiscount → list-offer: EGP 2.00'),
    ).toBeInTheDocument();
    expect(screen.getByText('EGP 50.00 → EGP 55.00')).toBeInTheDocument();
    expect(screen.getByText('EGP 60.00 → EGP 65.00')).toBeInTheDocument();
    expect(actions.placeOrder).toHaveBeenCalledTimes(1);
    expect(cart.clearCart).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Pages.Checkout.ConfirmUpdatedQuote' }));

    await waitFor(() => expect(actions.placeOrder).toHaveBeenCalledTimes(2));
    expect(actions.placeOrder.mock.calls[1]?.[0]).toMatchObject({
      confirmation: 'confirmation-changed',
      quoteToken: 'token-changed',
    });
    await waitFor(() => expect(cart.clearCart).toHaveBeenCalledOnce());
  });

  it('auto-resubmits once with a fresh checkout key on ORDERS_QUOTE_EXPIRED when terms match', async () => {
    vi.stubGlobal('crypto', {
      randomUUID: vi
        .fn()
        .mockReturnValueOnce('guest-id')
        .mockReturnValueOnce('key-1')
        .mockReturnValueOnce('key-2'),
    });
    actions.quoteCheckout.mockResolvedValueOnce({ ok: true, data: originalQuote });
    actions.placeOrder
      .mockResolvedValueOnce({
        ok: false,
        error: {
          code: 'ORDERS_QUOTE_EXPIRED',
          details: {
            message: 'Quote expired',
            quote: refreshedSameTermsQuote,
          },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          order: { id: 30, orderReference: 'FE-RETRY1' },
          message: 'Order received',
        },
      });

    render(<CheckoutClient initialPrefill={initialPrefill} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pages.Checkout.PlaceOrder' }));

    await waitFor(() => expect(actions.placeOrder).toHaveBeenCalledTimes(2));
    expect(actions.placeOrder.mock.calls[0]?.[0]).toMatchObject({
      checkoutKey: 'key-1',
      confirmation: 'confirmation-original',
      quoteToken: 'token-original',
    });
    expect(actions.placeOrder.mock.calls[1]?.[0]).toMatchObject({
      checkoutKey: 'key-2',
      confirmation: 'confirmation-original',
      quoteToken: 'token-refreshed-same',
    });
    await waitFor(() => expect(cart.clearCart).toHaveBeenCalledOnce());
  });

  it('bounds ORDERS_QUOTE_EXPIRED auto-retry to 1 attempt when terms keep matching', async () => {
    vi.stubGlobal('crypto', {
      randomUUID: vi
        .fn()
        .mockReturnValueOnce('guest-id')
        .mockReturnValueOnce('key-1')
        .mockReturnValueOnce('key-2')
        .mockReturnValueOnce('key-3'),
    });
    actions.quoteCheckout.mockResolvedValueOnce({ ok: true, data: originalQuote });
    actions.placeOrder
      .mockResolvedValueOnce({
        ok: false,
        error: {
          code: 'ORDERS_QUOTE_EXPIRED',
          details: { message: 'Quote expired', quote: refreshedSameTermsQuote },
        },
      })
      .mockResolvedValueOnce({
        ok: false,
        error: {
          code: 'ORDERS_QUOTE_EXPIRED',
          details: { message: 'Quote expired again', quote: refreshedSameTermsQuote },
        },
      });

    render(<CheckoutClient initialPrefill={initialPrefill} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pages.Checkout.PlaceOrder' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Quote expired again');
    expect(actions.placeOrder).toHaveBeenCalledTimes(2);
    expect(cart.clearCart).not.toHaveBeenCalled();
  });

  it('prompts customer to reconfirm instead of auto-resubmitting when ORDERS_QUOTE_EXPIRED changes terms', async () => {
    actions.quoteCheckout.mockResolvedValueOnce({ ok: true, data: originalQuote });
    actions.placeOrder.mockResolvedValueOnce({
      ok: false,
      error: {
        code: 'ORDERS_QUOTE_EXPIRED',
        details: {
          message: 'Quote expired',
          quote: changedQuote,
        },
      },
    });

    render(<CheckoutClient initialPrefill={initialPrefill} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pages.Checkout.PlaceOrder' }));

    expect(
      await screen.findByRole('heading', { name: 'Pages.Checkout.ReconfirmationTitle' }),
    ).toBeInTheDocument();
    expect(actions.placeOrder).toHaveBeenCalledTimes(1);
    expect(cart.clearCart).not.toHaveBeenCalled();
  });

  it('names short items and their available quantities while keeping the Cart and dropping the key', async () => {
    vi.stubGlobal('crypto', {
      randomUUID: vi
        .fn()
        .mockReturnValueOnce('guest-id')
        .mockReturnValueOnce('key-1')
        .mockReturnValueOnce('key-2'),
    });
    actions.quoteCheckout
      .mockResolvedValueOnce({ ok: true, data: originalQuote })
      .mockResolvedValueOnce({ ok: true, data: originalQuote });
    actions.placeOrder.mockResolvedValueOnce({
      ok: false,
      error: {
        code: 'ORDERS_INSUFFICIENT_STOCK',
        details: {
          message: 'Insufficient stock for requested items',
          shortfalls: [{ variantId: 101, requested: 3, available: 1 }],
        },
      },
    });

    render(<CheckoutClient initialPrefill={initialPrefill} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pages.Checkout.PlaceOrder' }));

    expect(
      await screen.findByRole('heading', { name: 'Pages.Checkout.InsufficientStockTitle' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Blue pen')).toBeInTheDocument();
    expect(screen.getByText('Pages.Checkout.AvailableQuantity: 1')).toBeInTheDocument();
    expect(cart.clearCart).not.toHaveBeenCalled();

    // Definite rejection dropped the key, so next submit re-quotes with a new key.
    actions.placeOrder.mockResolvedValueOnce({
      ok: true,
      data: { order: { id: 41, orderReference: 'FE-NEWKEY' }, message: 'Order received' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Pages.Checkout.PlaceOrder' }));
    await waitFor(() => expect(actions.quoteCheckout).toHaveBeenCalledTimes(2));
    expect(actions.placeOrder.mock.calls[1]?.[0]).toMatchObject({ checkoutKey: 'key-2' });
  });

  it('drops the key on ORDERS_IDEMPOTENCY_CONFLICT', async () => {
    vi.stubGlobal('crypto', {
      randomUUID: vi
        .fn()
        .mockReturnValueOnce('guest-id')
        .mockReturnValueOnce('key-1')
        .mockReturnValueOnce('key-2'),
    });
    actions.quoteCheckout
      .mockResolvedValueOnce({ ok: true, data: originalQuote })
      .mockResolvedValueOnce({ ok: true, data: originalQuote });
    actions.placeOrder
      .mockResolvedValueOnce({
        ok: false,
        error: { code: 'ORDERS_IDEMPOTENCY_CONFLICT', details: { message: 'Conflict' } },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: { order: { id: 42, orderReference: 'FE-FRESH2' }, message: 'Order received' },
      });

    render(<CheckoutClient initialPrefill={initialPrefill} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pages.Checkout.PlaceOrder' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Conflict');

    fireEvent.click(screen.getByRole('button', { name: 'Pages.Checkout.PlaceOrder' }));
    await waitFor(() => expect(actions.quoteCheckout).toHaveBeenCalledTimes(2));
    expect(actions.placeOrder.mock.calls[1]?.[0]).toMatchObject({ checkoutKey: 'key-2' });
  });

  it('reuses the checkout key and payload on thrown network failures and ORDERS_CHECKOUT_IN_PROGRESS', async () => {
    actions.quoteCheckout.mockResolvedValueOnce({ ok: true, data: originalQuote });
    actions.placeOrder
      .mockRejectedValueOnce(new Error('Network dropped'))
      .mockResolvedValueOnce({
        ok: false,
        error: { code: 'ORDERS_CHECKOUT_IN_PROGRESS', details: { message: 'Still running' } },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          order: { id: 22, orderReference: 'FE-ABC123' },
          message: 'Order received',
        },
      });

    render(<CheckoutClient initialPrefill={initialPrefill} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pages.Checkout.PlaceOrder' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Network dropped');
    expect(cart.clearCart).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Pages.Checkout.PlaceOrder' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Still running');
    expect(cart.clearCart).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Pages.Checkout.PlaceOrder' }));
    await waitFor(() => expect(actions.placeOrder).toHaveBeenCalledTimes(3));
    expect(actions.quoteCheckout).toHaveBeenCalledTimes(1);
    expect(actions.placeOrder.mock.calls[1]?.[0]).toEqual(actions.placeOrder.mock.calls[0]?.[0]);
    expect(actions.placeOrder.mock.calls[2]?.[0]).toEqual(actions.placeOrder.mock.calls[0]?.[0]);
    await waitFor(() => expect(cart.clearCart).toHaveBeenCalledOnce());
  });

  it('accepts the active List Selection without clearing the Cart', async () => {
    window.localStorage.setItem(
      `findeg:list-selection:${supplyList.publicCode}`,
      JSON.stringify({
        v: 1,
        lines: [{ listItemId: 7, variantId: 101, quantity: 5 }],
      }),
    );
    const listQuote = {
      ...originalQuote,
      lines: [
        {
          listItemId: 7,
          variantId: 101,
          quantity: 5,
          unitPrice: '10.00',
          discounts: [],
          lineTotal: '50.00',
        },
      ],
      subtotal: '50.00',
      total: '100.00',
    };
    actions.quoteCheckout.mockResolvedValueOnce({ ok: true, data: listQuote });
    actions.placeOrder.mockResolvedValueOnce({
      ok: true,
      data: {
        order: { id: 23, orderReference: 'FE-LIST23' },
        message: 'Order received',
      },
    });

    render(
      <CheckoutClient
        initialPrefill={initialPrefill}
        checkoutSource={{
          source: 'list',
          publicCode: supplyList.publicCode,
          list: supplyList,
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Pages.Checkout.PlaceOrder' }));

    await waitFor(() => expect(actions.placeOrder).toHaveBeenCalledTimes(1));
    expect(actions.quoteCheckout.mock.calls[0]?.[0]).toMatchObject({
      source: 'list',
      publicCode: supplyList.publicCode,
      lines: [{ listItemId: 7, variantId: 101, quantity: 5 }],
    });
    expect(actions.placeOrder.mock.calls[0]?.[0]).toMatchObject({
      source: 'list',
      publicCode: supplyList.publicCode,
      lines: [{ listItemId: 7, variantId: 101, quantity: 5 }],
      confirmation: originalQuote.confirmation,
      quoteToken: originalQuote.quoteToken,
      checkoutKey: 'key',
      guestId: 'guest_guest-id',
    });
    expect(cart.clearCart).not.toHaveBeenCalled();
    expect(
      window.localStorage.getItem(`findeg:list-selection:${supplyList.publicCode}`),
    ).toBeNull();
  });

  it('keeps failed Cart and List attempts under separate checkout keys', async () => {
    vi.stubGlobal('crypto', {
      randomUUID: vi
        .fn()
        .mockReturnValueOnce('guest-id')
        .mockReturnValueOnce('cart-key')
        .mockReturnValueOnce('list-key'),
    });
    const listQuote = {
      ...originalQuote,
      lines: [{ ...originalQuote.lines[0], listItemId: 7, quantity: 3, lineTotal: '30.00' }],
      subtotal: '30.00',
      total: '80.00',
    };
    actions.quoteCheckout
      .mockResolvedValueOnce({ ok: true, data: originalQuote })
      .mockResolvedValueOnce({ ok: true, data: listQuote });
    actions.placeOrder
      .mockRejectedValueOnce(new Error('Cart timeout'))
      .mockRejectedValueOnce(new Error('List timeout'))
      .mockResolvedValueOnce({
        ok: true,
        data: { order: { id: 24, orderReference: 'FE-CART24' }, message: 'Order received' },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: { order: { id: 25, orderReference: 'FE-LIST25' }, message: 'Order received' },
      });

    const view = render(<CheckoutClient initialPrefill={initialPrefill} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pages.Checkout.PlaceOrder' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Cart timeout');

    view.rerender(
      <CheckoutClient
        initialPrefill={initialPrefill}
        checkoutSource={{ source: 'list', publicCode: supplyList.publicCode, list: supplyList }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Pages.Checkout.PlaceOrder' }));
    await waitFor(() => expect(actions.placeOrder).toHaveBeenCalledTimes(2));

    view.rerender(<CheckoutClient initialPrefill={initialPrefill} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pages.Checkout.PlaceOrder' }));
    await waitFor(() => expect(actions.placeOrder).toHaveBeenCalledTimes(3));

    expect(actions.placeOrder.mock.calls[0]?.[0]).toMatchObject({ checkoutKey: 'cart-key' });
    expect(actions.placeOrder.mock.calls[1]?.[0]).toMatchObject({ checkoutKey: 'list-key' });
    expect(actions.placeOrder.mock.calls[2]?.[0]).toEqual(actions.placeOrder.mock.calls[0]?.[0]);

    view.rerender(
      <CheckoutClient
        initialPrefill={initialPrefill}
        checkoutSource={{ source: 'list', publicCode: supplyList.publicCode, list: supplyList }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Pages.Checkout.PlaceOrder' }));
    await waitFor(() => expect(actions.placeOrder).toHaveBeenCalledTimes(4));
    expect(actions.placeOrder.mock.calls[3]?.[0]).toEqual(actions.placeOrder.mock.calls[1]?.[0]);
  });
});
