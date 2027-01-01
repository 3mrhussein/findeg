# Orders

How a Customer's Cart or List Selection is priced, accepted as an Order and taken through fulfilment, including checkout and Guest Order Access.

## Language

**Cart**:
The catalogue variants and quantities a Customer intends to buy. It carries no prices and never holds School Supply List lines.
_Avoid_: Basket, bag, List Selection

**Quote**:
FindEg's authoritative pricing of a set of lines at a moment in time: unit prices, per-line discounts tagged by their source, line totals, the flat shipping fee and the total.
_Avoid_: Estimate, cart total

**Order Totals**:
The money of a Quote or Order: the gross subtotal before discounts, the discount, the net subtotal after it, the shipping fee and the total (net subtotal plus shipping).
_Avoid_: Price summary, grand total

**Quoted Terms**:
The terms of a Quote that the Customer agrees to: its lines, discounts, List Offer, list, shipping, total and currency. An Order is accepted only if a fresh Quote has the same terms; otherwise the Customer must reconfirm. ("Confirmed" keeps only its Order Status meaning: Staff phoned the Customer and the Customer agreed.)
_Avoid_: Confirmation (for quote terms), price token, checksum

**Order**:
A Customer's accepted purchase, from either the Cart or exactly one School Supply List, never both. Its lines, prices and attribution are frozen at Order Acceptance.
_Avoid_: Purchase, transaction, basket

**Order Acceptance**:
The single all-or-nothing moment an Order comes into existence: re-priced, unlocked availability checked, prices and attribution frozen. Stock is NOT reserved yet; Stock Reservation starts at Staff confirmation. It is not an Order Status.
_Avoid_: Order placement, order creation, confirmed order

**Order Reference**:
The short, public, human-readable identifier of an Order, used by Customers, couriers and support: `FE-` plus 6 characters. It is not a secret.
_Avoid_: Order number, order id, tracking code

**Order Status**:
Where an Order is in fulfilment: pending, confirmed, processing, shipped, delivered, cancelled or refunded. **Confirmed** means Staff phoned the Customer and the Customer confirmed the Order, and Customers see it.
_Avoid_: Order state, Payment Status

**Live Order**:
An Order that is neither cancelled nor refunded. Only Live Orders count in Partner Reports.
_Avoid_: Valid order, active order

**Payment Status**:
Whether an Order's money has been collected: unpaid, paid or refunded. An Order becomes paid only once delivered, and is refunded only together with its Order.
_Avoid_: Payment state, Order Status

**Cancellation**:
Stopping an Order before delivery, including a parcel refused at the door or returned. Cancelling a confirmed or processing Order releases its Stock Reservation; cancelling a pending Order has no stock effect. A shipped Order is cancelled only once Staff state that the parcel is back in the warehouse.
_Avoid_: Refund (before delivery), void

**Refund**:
Returning a Customer's money for a delivered, paid Order: the Order and its payment both become refunded, together. It has no stock effect; returned goods are restocked by a manual inventory adjustment.
_Avoid_: Cancellation, return

## Application terms

Terms of the software that runs the business, not of the business itself. The domain package never exports them.

**Idempotency Key**:
A client-chosen key that makes retrying an Order Acceptance return the original result instead of a second Order.
_Avoid_: Request id, nonce

**Guest Order Access**:
How a Guest views their Order: they give its Order Reference and email, and prove it with a one-time code sent to that email on request.
_Avoid_: Order tracking, guest login
