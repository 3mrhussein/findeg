---
status: accepted
---

# Order acceptance, confirmation and state machines

Acceptance records a customer's order as `pending`. Stock is reserved later, when staff confirm the order, in one transaction over orders and inventory. Order status, fulfilment and payment are kept as separate machines: order and fulfilment move through one transition table with explicit guards, payment is derived from a ledger (ADR-0026), and the customer-facing milestones are derived from order status. Calls and overdue flags follow a fixed Cairo calling clock.

This is the target, not today's code. Today acceptance reserves stock, as ADR-0005 describes.

This ADR supersedes ADR-0005. Its reserve-at-acceptance rule was dropped because it locked stock on orders that were never confirmed.

Sources: [#639](https://github.com/3mrhussein/findeg/issues/639), [#643](https://github.com/3mrhussein/findeg/issues/643), [#652](https://github.com/3mrhussein/findeg/issues/652), [#655](https://github.com/3mrhussein/findeg/issues/655), [#657](https://github.com/3mrhussein/findeg/issues/657).

## Decisions

- **Acceptance holds no stock.** Acceptance checks the idempotency key and re-quotes. Of the business contexts it writes only orders (the order and its lines), plus the platform audit entry and outbox event. It reads availability without locks and refuses a cart that has a short line, but it reserves nothing. Two orders can still pass the check for the same last unit, and confirmation catches that.
- **Stock is reserved at staff confirmation.** `confirmOrder` runs as one transaction over orders and inventory. It locks the order and the stock balances, checks that the order is `pending` and that the customer has confirmed by phone, reserves the lines, sets the order to `confirmed`, writes the audit entry and emits `order.confirmed`. Confirmation is the commit point. If stock is short, it writes nothing, the order stays `pending`, and staff either adjust stock and retry or cancel. Confirming an order that is already `confirmed` changes nothing. Confirmation is the only way into `confirmed`.
- **Cross-context rules.** A command runs in one transaction and touches at most two contexts. A context writes only its own tables. Any other context changes state only through that context's transaction-scoped commands.
- **One order can mix retail and school-list lines.** Attribution sits on each line, not on the order. A retail line has no list. A list line records the list, the list version it used, the list item, the partner, whether it is a substitute, and the offer applied. One order holds any mix of retail lines and lines from several lists, with one delivery fee and one confirmation call.
- **Three machines, kept apart.** Order status (`pending`, `confirmed`, `processing`, `shipped`, `delivered`, `cancelled`, `refunded`) moves only through the transitions below. Fulfilment is the shipment record, created when an order is shipped. It names the courier, takes an optional tracking number, and fixes the cash to collect at that point. Payment is never stored on the order. It is derived from the payment ledger (ADR-0026). Customer milestones are a derived view of order status:
  - `pending` shows as Order Received.
  - `confirmed` and `processing` show as Confirmed and Preparing.
  - `shipped` shows as Out for Delivery.
  - `delivered` shows as Delivered.
  - `cancelled` shows as Cancelled.
  - `refunded` shows as Refunded.
- **Transition table.** Every status change goes through one table with one guard per move. There is no generic status-change command.

  | From | To | Actor | Guard | Stock | Effects |
  |---|---|---|---|---|---|
  | (new) | `pending` | Customer | Quote digest matches; checkout key is new | None | Prices, VAT, delivery fee and city frozen; cycle 1 starts; first call due after 2 calling hours |
  | `pending` | `confirmed` | Operations | Customer confirmed by phone; stock available | Reserve | `order.confirmed` |
  | `confirmed` | `processing` | Operations | None | None | Picking and packing starts |
  | `processing` | `shipped` | Operations | Shipment record created; a transfer order must be `paid` or `overpaid` | None | `order.shipped` |
  | `shipped` | `delivered` | Operations | None | Consume | `order.delivered`; cash can be recorded |
  | `pending` | `cancelled` | Operations | Reason required | None | `order.cancelled` |
  | `confirmed` or `processing` | `cancelled` | Operations | Reason required | Release | `order.cancelled` |
  | `shipped` | `cancelled` | Operations | Reason required; staff confirm the parcel is back in the warehouse | Release | `order.cancelled`; a lost parcel needs a manual stock adjustment |
  | `cancelled` | `pending` (reopen) | Operations | Cancelled from `pending`, `confirmed` or `processing`; no refund issued; reason required; no replacement exists | None | Cycle +1; deadlines restart; the order must be confirmed again before stock is reserved |
  | `delivered` | `refunded` | Operations | Order settled (`paid`, `overpaid` or `partly_refunded`); every item refunded (see partial refunds) | None | Order moves to `refunded` |

- **Cancellation reasons.** A cancellation needs one of: `customer_request`, `customer_unreachable`, `out_of_stock`, `duplicate_order`, `address_not_served`, `refused_or_returned`, `suspected_abuse`, or `other` with a note. Customers cannot cancel their own orders. Operations cancel on their behalf.
- **Partial refunds.** A delivered order can be refunded in part, by line and quantity, including the delivery fee. It stays `delivered` until every item has been refunded, with or without the delivery fee. Only then does it move to `refunded`. Partial refunds have no stock effect. The ledger arithmetic is in ADR-0026.
- **Reopen.** A reopen is allowed only before shipment and only when no refund has been issued. The order then starts a new cycle with its prices kept, and the calling deadlines restart. Reopen is refused once a replacement order exists.
- **Replacement orders.** Any cancelled order can have one replacement, and a cancelled replacement can itself be replaced. A replacement is a new order linked to the old one. It copies the contact details, address and locale. Staff may remove lines or lower quantities but may not add items. It uses current prices, offers and delivery fee. Staff show the customer the new total, and the submitted quote must match what was shown. It then goes through the normal acceptance path: a new reference, `pending`, the confirmation call, and the usual emails. Money stays on the old order and is refunded there. A replacement may include lines from a school list that is no longer published, at the current price and without the list discount.
- **Stock on delivery.** Delivery consumes the reserved stock. If the on-hand count is too low, delivery is refused and the order stays `shipped` until staff correct the count.
- **Calling clock.** Confirmation calls happen Saturday to Thursday, 10:00 to 20:00 `Africa/Cairo`. There is no Friday call, and holiday exclusions are not yet defined. The clock is a pure function that takes the current time as an argument, so 48 calling hours are 2,880 calling minutes even across Egypt's daylight-saving changes in April and October.
  - The first call is due after 2 calling hours.
  - An order is overdue after 48 calling hours or after 3 missed calls. Overdue is worked out when the list is read, from stored deadlines. There is no timer and no automatic cancellation.
  - A missed call sends the customer nothing. Calls are logged only while the order is `pending`. A call that reaches the customer is recorded by `confirmOrder`.
  - Overdue orders are shown to staff in a queue for a manual decision.

## Considered options

- **Reserve stock at acceptance (ADR-0005).** Rejected. Stock would be locked for orders that are never confirmed, including orders with missed or overdue calls. Stock is now held only from confirmation, so an unconfirmed order locks none.
- **A generic `changeStatus` command.** Rejected. Each move has its own command and guard, so no path can skip a guard.
- **Refunds of whole orders only.** Rejected in favour of partial refunds. An order stays `delivered` until every item is refunded.
- **Reopening shipped or refunded orders.** Rejected. Recovery after shipment or refund goes through a replacement order.
- **Automatic cancellation of overdue orders.** Rejected. Overdue orders are flagged for staff.
- **Customer self-cancellation.** Out of scope for now. Customers contact FindEg and Operations cancel.
- **Editing an accepted order.** Out of scope. Changes go through a replacement.

## Consequences

- Some accepted orders will fail at confirmation because stock is short. Staff see the missing items and either restock or cancel.
- Stock held between acceptance and confirmation is zero. Available stock can change between a customer's checkout and confirmation.
- A replacement order is priced at today's prices, so the customer can pay more or less than on the cancelled order. The money on the old order is refunded there.
- Today the code still reserves at acceptance, uses the older cancellation and refund rules, and stores payment status on the order. These are replaced by the phases that rebuild orders and payments.
