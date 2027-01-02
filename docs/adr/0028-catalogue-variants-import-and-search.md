---
status: accepted
---

# Catalogue variants, packs, import and search

A product is sold through variants. A pack is a variant that points to a base variant of the same product, and stock is held only on base variants, in base units. Each product and category keeps its Arabic and English text in one row, under one shared Latin slug. It becomes Active only when both languages are filled in, and the database enforces this. Bulk import is all-or-nothing, with a dry run first. Search normalises Arabic in the application and requires every query word to match.

Phase 4a (one-row bilingual content, shared Latin slug, base-variant pack links, activation locks, Arabic/English search port, and cross-process cache revalidation) is implemented. Bulk import and image processing ship in Phase 4c.

Sources: [#644](https://github.com/3mrhussein/findeg/issues/644), [#646](https://github.com/3mrhussein/findeg/issues/646), [#647](https://github.com/3mrhussein/findeg/issues/647), [#653](https://github.com/3mrhussein/findeg/issues/653). The bilingual storage in #653 amends #644.

## Decisions

- **Packs are variants with a base unit.** A pack has a `base_variant_id` that points to a base variant of the same product, and a `base_unit_quantity` of two or more. A base variant has no base link and a quantity of one. Stock is held only on base variants, in base units, so selling a pack draws down its base. A base that is not sold singly exists as an Inactive variant. A sealed set that cannot be split is its own base unit. The model was tested on five stationery shapes. Pencils, notebooks and ballpoint pens each have a single item and a pack, on one shared stock pool. Copy paper has one ream as its base unit, and a carton of five reams as its pack. The marker set is a sealed set, and it is its own base unit.
- **Typed attributes per category.** A category defines its attributes with types `string`, `number`, `boolean` or `enum`. Each variant holds the values. Subcategories inherit the definitions. Enum options are rows with a stable key and bilingual labels. Keys are never renamed or deleted once used, only deactivated, because published school lists refer to them. Attribute values drive storefront filters and school-list specifications.
- **Both languages in one row.** Each product and category keeps its `{ en, ar }` text in one row, with one shared Latin slug used under `/ar` and `/en`. This replaces the separate translation rows proposed in #644. A database check refuses an Active row unless its required fields are filled in both languages.
- **One activation gate.** Forms, bulk actions and import all use one function to decide whether a product can be Active. It requires the bilingual fields, a slug, a Tax Category ([ADR-0025](0025-money-vat-and-rounding.md)), an Active category, at least one Active variant and an Active Default Variant. Required fields are the product name and description, and the category name. A product's long description and a category's description are both filled in or both empty. Variant labels are required in both languages when a product has more than one variant.
- **Import is a dry run, then all or nothing.** Staff upload a `.xlsx` or UTF-8 `.csv` file with one row per variant, grouped into products by `product_slug`. A pack names its base with `base_sku`. Categories and brands are given by slug, and attributes as `attr:<key>` columns. The dry run checks every row and collects all errors across the file. If any row is invalid, nothing is written, and the report lists `rowNumber`, `sku`, `field` and `error`. Otherwise the commit writes the whole file. Rows upsert by SKU: new SKUs are created, existing SKUs are updated, and SKUs not in the file are never deleted. Import never changes stock.
- **Import errors follow the activation gate.** A missing Arabic or English field is an error on an Active row, and a warning on an Inactive row, so Operations can stage spreadsheets. An attribute key must exist in the category and match its type. Unknown keys and invalid values are always errors, never dropped or created.
- **Images.** A variant holds up to eight images, and the first one is primary. An import names images in an ordered `images` column. Each entry is a filename from an optional companion ZIP, or an HTTPS URL. Staff can also upload and reorder images in the dashboard. Accepted formats are JPEG, PNG and WebP, checked by their leading bytes and not only by extension or MIME type. SVG and GIF are refused. Each upload is at most 5 MB. The server strips EXIF and writes responsive WebP sizes. Malware scanning is not part of this pipeline, because the owner has ruled it out of scope ([#655](https://github.com/3mrhussein/findeg/issues/655)).
- **A Default Variant needs an image.** A product cannot become Active until its Default Variant has at least one image. Other variants without images show the Default Variant's image. A product without images can be saved as Inactive.
- **One normaliser for Arabic search.** One pure function in `@findeg/domain` normalises both stored search text and queries, so they match the same way. It covers alef variants, ta marbuta, diacritics, tatweel, and Arabic-Indic and Extended Arabic-Indic digits. A leading ال is stripped only when at least three letters remain.
- **All words must match.** Every query word must appear in the searched text. Results are ranked by exact SKU, then exact name, then all words in the name, then all words in the full text, then product id. Search sits behind a search port, a deliberate exception to [ADR-0023](0023-application-seam-and-error-model.md)'s rule that ports are for external systems only. It uses no `pg_trgm` index and no Arabic stemmer.

## Considered options

- **Packs as separate products**, or **a flat SKU per pack** with no link to the single item. Rejected: a pack has to draw down the same stock as its single item.
- **A generic attribute table.** Rejected in favour of typed definitions per category, which drive filters and specifications.
- **Separate translation rows per language, with one slug per language.** Replaced by one row and one shared slug ([#653](https://github.com/3mrhussein/findeg/issues/653)).
- **PostgreSQL full-text search with the Arabic configuration.** Rejected: its stemmer pre-step does not map ة to ه or ى to ي, and its affix rules can merge distinct words. It was not measured on real catalogue data.
- **`pg_trgm` for typo tolerance.** Rejected, because the repo already decided against typo tolerance. It can be added later without changing the normaliser.

## Consequences

- A pack is never offered as a substitute for a single item. A school list's alternatives must have the same `base_unit_quantity` as the item's default variant, so a list asking for three pencils cannot accept three boxes of twelve ([#653](https://github.com/3mrhussein/findeg/issues/653)).
- Shoppers see a pack as available when the available base units, divided by its quantity and rounded down, is at least one. The in-stock filter counts packs in the same way, inside the query, so pagination stays correct.
- The 30 Arabic and English search fixtures in [#646](https://github.com/3mrhussein/findeg/issues/646) are the acceptance set for search.
- Import is limited to 2,000 rows per file ([#653](https://github.com/3mrhussein/findeg/issues/653)).
