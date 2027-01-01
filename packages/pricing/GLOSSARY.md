# Pricing

How FindEg prices Product Variants, derives VAT, rounds Money, and applies Discount Rules and List Offers.

## Language

**Price**:
The VAT-inclusive Money amount charged for one unit of a Product Variant, stored in integer piasters.
_Avoid_: Net price, cost, rate

**Tax Category**:
A configured classification (`standard` or `exempt`) on a Product or delivery fee carrying a rate in basis points (`1400` for 14%, `0` for exempt). The category and rate are snapshotted onto each Order line at Order Acceptance.
_Avoid_: Tax group, VAT flag

**VAT**:
Value-added tax included inside every catalogue Price, line total, and Delivery Fee. Each Order line derives `vatAmount` and `exVatAmount` from its gross payable amount using its snapshotted Tax Category rate.
_Avoid_: Sales tax, tax surcharge

**Rounding**:
Exact integer piaster arithmetic without floating-point numbers. Per-line VAT and List Offers round half up (adding one piaster when twice the remainder is at least the divisor); order-level discounts allocate across lines by largest remainder.
_Avoid_: Float rounding, bank rounding

**Discount Rule**:
A configurable promotional or coupon rule for order-level discounts. Unused in phase one while List Offers are the only active discount source.
_Avoid_: Coupon code, voucher (when referring to the rule)

**List Offer**:
A percentage discount in basis points on one School Supply List, active during its configured time window and applied to every line bought from that list, Substitutes included.
_Avoid_: List discount, coupon, promotion
