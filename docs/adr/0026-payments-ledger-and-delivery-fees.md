---
status: accepted
---

# Payments, the payment ledger and delivery fees

At launch FindEg takes cash on delivery only. Manual transfers are designed now and built after launch behind a flag. Payment status is never stored. It is derived from an append-only ledger of payment events, and a customer's report of a payment never changes it. Delivery is priced per city from a table on a governorate, city and district tree. The fee is copied onto each order when it is placed.

This is the target, not today's code. Today the order stores its payment status and delivery uses one flat fee. Both are replaced.

Sources: [#641](https://github.com/3mrhussein/findeg/issues/641), [#642](https://github.com/3mrhussein/findeg/issues/642), [#643](https://github.com/3mrhussein/findeg/issues/643), [#655](https://github.com/3mrhussein/findeg/issues/655).

## Decisions

### Payment methods

- **Cash on delivery at launch.** The customer pays the courier on delivery. Manual transfers (mobile wallet or instant transfer) sit behind a feature flag, `manual_transfer`. The flag is off by default and is checked on the server.
- **Manual transfers are built after launch.** With the flag off, no transfer option, action or screen works. Before the flag is switched on, the receiving details must be entered, a staff runbook must be written, and counsel's answer on how long payment evidence is kept must be in hand ([#634](https://github.com/3mrhussein/findeg/issues/634)).
- **Gateways are a hook only.** No live digital payment gateway is built. The ledger's unique external reference is the only thing a gateway would need.
- **Payment evidence has no malware scanner and no HEIC.** A customer's screenshot is accepted only as JPEG or PNG, up to 5 MB, checked by its magic bytes and pixel limit. It is stored privately and redrawn as a WebP with no metadata. The original is deleted. Staff see only the redrawn copy, through a short-lived signed link, labelled as sent by the customer and not as proof of payment. Copies are deleted when the retention period ends.

### Payment ledger

- **Append-only events.** Each event has an order, a sequence number, a type, an amount, a reason, an actor, a unique action key and a time. A database trigger blocks updates and deletes. The event types are `customer_reported`, `verified_received`, `cod_collected`, `write_off_approved`, `refund_issued` and `entry_reversed`. At launch only the cash, write-off, refund and reversal types are used. `payments.payment_events.order_id` references `orders.orders(id) ON DELETE RESTRICT`.
- **Status is derived, never stored.** One pure function derives the status from the events. `orders` reads derived payment status synchronously in-transaction via `@findeg/payments`'s public read query (no duplicated `orders.payment_view` projection; `payments` never imports `orders`). It checks the rules below top to bottom. Verified money is the `cod_collected` and `verified_received` amounts, less what `entry_reversed` events reverse. Received means verified money plus write-offs. Net means verified money minus refunds.

  | Status | When |
  |---|---|
  | `refunded` | The order is refunded, or money was received and all of it has been returned. |
  | `refund_due` | The order is cancelled and net is above zero. |
  | `overpaid` | Net is above the order total. |
  | `partly_refunded` | Received covers the total, and net plus write-offs is below it. |
  | `paid` | Received covers the total. |
  | `partially_paid` | Something has been received, but less than the total. |
  | `unpaid` | Otherwise. |

- **A customer report never changes status.** For transfers, a customer's report of a payment is recorded as `customer_reported`. Staff see that it is awaiting verification, and nothing else changes.
- **Verification.** Operations check the real receipt and record it as `verified_received`. One channel and transaction id pays one order. A repeat is flagged to staff and changes nothing. A receipt that matches no order is kept in its own table, and Operations can link it to an order later, or an Administrator can record its return once the waiting period has passed.
- **Corrections.** Nothing is edited or deleted. An Administrator reverses a wrong entry with a reason, which adds an `entry_reversed` event.
- **Roles.** Operations record cash, verify receipts, issue refunds and change a transfer order to cash. Administrators approve the exceptions: write-offs, reversals and fee approvals. The undefined finance role is mapped to Operations plus Administrators, with no separate finance role.
- **Cash is a separate step from delivery.** Operations record the cash a courier hands over, for one order or many, with an optional note. Cash cannot be recorded before the order is delivered. A delivered order still short after seven days appears in the cash-outstanding list.
- **Write-off.** Only an Administrator can write off a shortfall, with a reason, and never more than the shortfall.

### Refunds

- **Partial refunds.** The order rules are in ADR-0024. Here the arithmetic is fixed. For a line with quantity `n` and payable amount `P`, refunding up to `k` units in total returns `round_half_up(P × k / n)`, less what was already returned. VAT follows the same rule (ADR-0025). Refunding every unit returns exactly `P`.
- **Limits.** A refund never exceeds the net held. Excess, the amount by which net is above the order total, can be refunded at any time, up to the excess. A cancelled order refunds its net held.
- **No stock effect.** Returned goods go back through a manual stock adjustment.

### Manual transfers (after launch)

- **Switch to cash.** Operations can change a transfer order to cash on delivery while it is `pending`, `confirmed` or `processing`, after the customer agrees. The courier then collects the total less what has been verified. A transfer that arrives afterwards shows as `overpaid`.
- **Dispatch gate.** A transfer order ships only when it is `paid` or `overpaid`. While an unshipped order is live, only its excess can be refunded.
- **Overdue.** A transfer order is flagged to staff 48 calendar hours after it was accepted or reopened. It is never cancelled automatically.
- **Receiving details.** Only Administrators edit them. Every version is kept with an audit entry, and each order records the version the customer saw.

### Delivery fees

- **Per-city fee table.** Delivery cities sit on a governorate, city and district tree. Each city has an active flag and a fee. Each district has an active flag. Every Egyptian city is active at launch at 50 EGP, and no city is out of coverage on day one. Districts are listed only where the seed data has them.
- **Fee snapshot.** The fee is copied onto the order when it is placed. A change to the table never affects an accepted order. Before a city is chosen, checkout shows delivery as "choose your city", and no total is presented as final. The delivery fee uses the delivery tax category (ADR-0025).
- **Inactive cities.** An inactive city or district cannot be chosen, including when it was switched off after the checkout page loaded. Used rows are deactivated, never deleted.
- **Approval rule.** Operations may set a city's fee within 25% of the last approved fee, inclusive. The base moves only when an Administrator approves or sets a fee, so small steps cannot add up past the limit. The seed fee counts as approved.
- **Changes that need approval.** Anything beyond 25%, a city's first fee, and any change from a base of zero waits as `pending`. The old fee stays in force until an Administrator approves or rejects it. Each city has at most one pending change. An Administrator's own change applies at once.
- **Audit.** Every fee change is audited with its old and new values.

## Considered options

- **Cash plus all transfer methods at launch, or cash plus one transfer method.** Rejected in favour of cash only, with transfers behind a flag and built after launch.
- **A payment gateway at launch.** Rejected for now. Only a hook is kept.
- **A stored payment status, updated by each command.** Rejected. Status is derived from the ledger, so it cannot drift from the events.
- **A customer report that moves status to "paid".** Rejected. Only verified receipts count.
- **Editing or deleting ledger entries.** Rejected. Mistakes are reversed with a new entry.
- **One flat fee for the whole country, with no coverage tree.** Rejected in favour of a per-city table.
- **Courier-quoted fees.** Out of scope for now, because it needs a courier contract.
- **A separate finance role.** Not created. Its duties belong to Operations and Administrators.

## Consequences

- At launch a payment is known only when the cash is recorded. Customers see "Cash on delivery" until then.
- Every correction is a new entry, so the ledger's history is always complete.
- Payment evidence is kept only for the retention period, then deleted.
- Manual transfers need the receiving details, a staff runbook and counsel's answer before the flag is switched on.
- A fee change before a customer submits makes the checkout ask them to agree again. An accepted order is never changed.
