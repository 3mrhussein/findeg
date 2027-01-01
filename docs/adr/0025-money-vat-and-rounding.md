---
status: accepted
---

# Money, VAT and rounding

FindEg stores money as whole piasters. Catalogue prices, discounts and delivery fees are stored gross, with VAT included. VAT is derived per line from the gross amount, using the tax rate snapshotted when the order is accepted. An order-level discount is shared across lines by largest remainder, and each line keeps its share, so refunds return exactly what was stored. The rates are provisional until the accountant confirms them.

This is the target, not today's code. Today's List Offer code rounds the line total rather than the discount, and VAT is not stored on orders yet.

Sources: [#635](https://github.com/3mrhussein/findeg/issues/635), [#636](https://github.com/3mrhussein/findeg/issues/636), [#651](https://github.com/3mrhussein/findeg/issues/651), [#653](https://github.com/3mrhussein/findeg/issues/653).

## Decisions

- **Integer piasters, no floats.** Money is a branded `bigint` count of piasters in `@findeg/domain`, formatted as `xx.xx`, and never negative. An input with more than two decimals, or a negative value, is refused. It is never rounded silently. No floating-point arithmetic touches money.
- **Prices include VAT.** Catalogue prices, line totals, order discounts and delivery fees are stored gross. The business docs already say that prices include VAT.
- **Tax categories, rates in configuration.** A product carries a Tax Category code, `standard` or `exempt`. Rates are stored in the pricing context as basis points, where `1400` is 14% and `0` is exempt. Each category also says whether it applies to delivery. Rates change by migration or seed, never in the dashboard, and they are never hard-coded in logic.
- **Provisional rates.** `standard` at 14% covers general stationery, pens, toys and gifts. `exempt` at 0% covers books, notebooks, and printing and writing paper ([#635](https://github.com/3mrhussein/findeg/issues/635)). The toys and gifts rate is the default reading, not a verified one. The delivery fee is provisionally 14%, VAT-inclusive, and can be set to exempt. The accountant confirms all of these rates before launch.
- **Snapshot at acceptance.** When an order is accepted (ADR-0024), each line stores its Tax Category and rate, and the delivery fee stores its own rate. Later changes never alter accepted orders.
- **Per-line VAT, rounded half up.** For a line with gross `G` and rate `r` in basis points, `vatAmount` is `round_half_up(G × r / (10000 + r))`, and `exVatAmount` is `G − vatAmount`. `round_half_up` adds one piaster when twice the remainder is at least the divisor, for non-negative integers.
- **Line offers, then order discounts.** A line offer takes `round_half_up(G × bps / 10000)` off the line. An order-level discount is shared across the lines by largest remainder. Each line gets the floor of its exact share, and the leftover piasters go one each to the lines with the largest remainders. Equal remainders go to the lowest line index first, in canonical line order. Each share is stored on its line. Refunds use the stored shares, and nothing is re-allocated.
- **Naming.** The breakdown fields are `vatAmount` and `exVatAmount`, stored as `vat_amount` and `ex_vat_amount`. The names `net` and `gross` are never used for tax, because they already mean discount stages. The existing `OrderTotals` names stay: `grossSubtotal` is before discounts, and `netSubtotal` is after discounts. Both include VAT.
- **Invariant.** `exVatAmount + vatAmount` equals the payable amount on every line, on the delivery fee, and on the whole order. Order totals are sums: `totalVat` and `totalExVat`.
- **VAT stored from Phase 4.** Order lines and orders store their VAT fields, frozen like other order amounts. VAT is not shown to customers. It is not a quoted term, because prices already include it, and the rate at acceptance applies.

## Considered options

- **Net prices, with VAT added at display.** Rejected: the business docs say prices include VAT.
- **One VAT rounding per invoice total.** Rejected: it needs invoice totals, and it breaks per-line refunds.

## Consequences

- The accountant's answers are data, not code. Changing a rate or the delivery treatment affects orders accepted after the change only.
- The e-receipt obligation is not decided here. It depends on whether the tax authority names FindEg in an e-receipt decision, and the accountant must confirm that ([#635](https://github.com/3mrhussein/findeg/issues/635)). The customer VAT invoice layout is also out of scope.
- Refunds use the stored amounts. How a partial refund of one line is split across its units is decided in ADR-0026.
- The 20 worked examples in [#636](https://github.com/3mrhussein/findeg/issues/636) are the reference table. The implementation must reproduce them exactly.
