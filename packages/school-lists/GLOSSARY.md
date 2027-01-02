# School Lists

The School Supply Lists Partner Schools ask their Customers to buy from, and the Customer's choices against them.

## Language

**School Supply List**:
A curated list of items a Partner School asks its Customers to buy, for one academic year and grade, moving through Draft, Published and Archived. Customers reach it through its Public Code rather than a login.
_Avoid_: School List, Parent List

**Draft / Published / Archived** (School Supply List status):
A School Supply List's lifecycle state. Draft is freely editable. Published freezes its items, Specifications, default variants and quantities. Archived means superseded by a List Replacement or otherwise retired: still viewable, never checkoutable again.
_Avoid_: Active/inactive (conflates status with visibility)

**School Supply List Item**:
One line of a School Supply List: a default variant, a prescribed quantity, required or optional, and either no Specification (an Exact Item) or a Specification its choices must match. An unfinished Draft may lack its default variant; publishing requires it, and every published item has one.
_Avoid_: School List Item

**Exact Item**:
A School Supply List Item with no Specification: only its default variant is accepted.
_Avoid_: Fixed item

**Specification**:
What a non-exact list item asks for: one category plus attribute values. It is frozen when the list is published.
_Avoid_: Requirement, criteria

**Allowed Alternative**:
An active variant of an active product in exactly the Specification's category, carrying every specified attribute value and the **same `base_unit_quantity` (pack size)** as the item's default variant, computed when the Customer chooses rather than pre-picked by Staff. A Pack is never offered as a substitute for a single unit (or a differently sized Pack).
_Avoid_: Curated alternative

**Substitute**:
A list line whose chosen variant is not its item's default variant.
_Avoid_: Replacement (that is a List Replacement), swap

**Slot**:
The place a published list occupies: one Partner School, one academic year, one grade. A slot holds at most one published list.
_Avoid_: Position, grade list

**Public Code**:
The long, unguessable code in a published list's link. Holding it is the only way to reach the list.
_Avoid_: List id, share code, password

**List Replacement**:
A newly published list that takes over its source's Slot. The source becomes Archived and the new list inherits its List Offer. A copy published into another slot replaces nothing, and an older copy never displaces a newer list.
_Avoid_: List update, new version (on its own)

**List Offer**:
A percentage discount on one School Supply List, active from its start until its end, or with no end when none is set. A list has at most one, and it applies to every line bought from the list, Substitutes included, whether or not the selection is complete.
_Avoid_: List discount, coupon, promotion

**List Selection**:
A Customer's in-progress choices against one published School Supply List (a variant and quantity per list item), kept apart from the Cart and from every other list, and checked out as its own Order. A choice that stops being allowed is flagged for the Customer to choose again, and blocks checkout until they do.
_Avoid_: Cart, list cart, cart kit, kit, list session

**List Completeness**:
Whether a List Selection covers every required list item at its prescribed quantity, with any Allowed Alternative counting. It is advisory: it never blocks checkout and never changes the List Offer.
_Avoid_: List validation, list progress
