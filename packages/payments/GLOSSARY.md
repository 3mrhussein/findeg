# Payments

How FindEg collects Money, records immutable Payment Events, derives payment status, and sets Delivery Fees.

## Language

**Payment Event**:
An immutable, append-only ledger entry on an Order (`customer_reported`, `verified_received`, `cod_collected`, `write_off_approved`, `refund_issued`, `entry_reversed`), never edited or deleted. Wrong entries are corrected only by appending a reversal.
_Avoid_: Payment update, transaction log

**Cash on Delivery**:
FindEg's launch Payment Method, where the Customer pays the courier upon delivery and Operations record `cod_collected` once the cash is handed over.
_Avoid_: Offline payment, courier cash

**Delivery Fee**:
The VAT-inclusive shipping charge looked up from a per-city fee table and snapshotted onto an Order at Order Acceptance. Later fee table changes never alter accepted Orders.
_Avoid_: Flat shipping fee, postage

**Payment Method**:
How a Customer chooses to pay for an Order (`cash_on_delivery` at launch; manual transfers sit behind a server feature flag).
_Avoid_: Payment type, payment channel

**Derived Payment Status**:
Whether an Order's Money has been collected (`unpaid`, `partially_paid`, `paid`, `overpaid`, `partly_refunded`, `refunded`, `refund_due`), computed purely from the Payment Events ledger rather than stored on the Order.
_Avoid_: Stored payment status, payment state
