# Inventory

Where stock sits and how much of each variant can still be sold.

## Language

**Warehouse**:
A physical place that holds stock. Only active warehouses are sold from.
_Avoid_: Store, location, branch

**Stock Balance**:
The units of one variant physically in one warehouse, and how many of them are held by Stock Reservations.
_Avoid_: Inventory row, stock record

**Available Stock**:
What can still be sold of a variant: in each active warehouse, units on hand minus units reserved, never below zero, summed over those warehouses. A warehouse with more reserved than on hand counts as zero.
_Avoid_: Stock, quantity, on hand

**Stock Level**:
How a variant's Available Stock reads to a Customer: out of stock (none), low stock (1 to 5 units) or in stock.
_Avoid_: Availability flag

**Stock Reservation**:
Units held for a confirmed Order at a specific warehouse, starting at Staff confirmation (not at Order Acceptance) until they are consumed at delivery or released on cancellation.
_Avoid_: Allocation, hold
