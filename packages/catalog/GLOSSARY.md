# Catalog

What FindEg sells and how Customers find it: Products, their variants and the ways they are grouped.

## Language

**Product**:
An item FindEg sells, sitting in one Category, with an optional Brand and any number of Tags. It is Active or Inactive; Customers buy its variants, never the product itself.
_Avoid_: Item (ambiguous with list items), Draft product

**Product Variant**:
One buyable version of a Product, such as a colour or size, with its own SKU, price, optional Compare-at Price and attribute values. It is Active or Inactive.
_Avoid_: Variation, option, SKU (the SKU is its code, not the variant)

**Base Variant**:
The single-unit Product Variant on which Inventory holds stock in base units (`base_variant_id` is null and `base_unit_quantity` is `1`). A sealed set that cannot be split is its own Base Variant.
_Avoid_: Parent variant, root SKU

**Pack**:
A Product Variant pointing to a Base Variant of the same Product (`base_variant_id`) with a `base_unit_quantity` of `2` or more. Selling a Pack draws down its Base Variant's stock in base units; a Pack is in stock when `floor(availableBase / base_unit_quantity) > 0`.
_Avoid_: Bundle (separate concept), multipack SKU without base link

**Tax Category**:
The tax classification assigned to a Product (required for activation) that governs VAT calculation during pricing.
_Avoid_: Tax rate, VAT class

**Default Variant**:
The variant shown first for a Product: the one flagged as default, otherwise the first in display order.
_Avoid_: Main variant, primary variant

**Compare-at Price**:
A variant's optional "was" price, always above its price, shown struck through beside it; the saving is shown as a whole percentage.
_Avoid_: Strike-through price, list price, original price

**Category**:
A node in the strict category tree used for navigation, such as Stationery › Notebooks. A Product sits in exactly one.
_Avoid_: Department, section

**Brand**:
The manufacturer of a Product.
_Avoid_: Make, vendor

**Tag**:
A cross-cutting label in a tag group, such as "School prep" or `new-arrival`. Filters combine tags in one group with OR and tags in different groups with AND.
_Avoid_: Label, keyword

**New Arrival**:
A Product carrying the `new-arrival` tag. Its age plays no part.
_Avoid_: New product, recent product

**Collection**:
A marketing grouping with its own page, filled by the products that carry any of its tags. A gift guide is a Collection.
_Avoid_: Gift guide (as a separate concept), curated list

**Attribute**:
A named, typed property (`string`, `number`, `boolean`, or `enum`) bound to a Category via `category_attributes` and inherited by subcategories. Enum options carry stable keys with bilingual labels and are deactivated rather than deleted once used. Attribute values sit on variants and drive storefront filters and School Supply List Specifications.
_Avoid_: Property, feature, option

**Active / Inactive** (catalogue status):
Whether a Product, Product Variant, Category, Brand, Tag, Collection or Warehouse is in use. Inactive things are not sold.
_Avoid_: Draft, published, enabled/disabled
