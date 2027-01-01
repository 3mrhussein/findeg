# Approved decisions

Dated record. The owner accepted all eight recommendations on **30 Dec 2026** ("Accept all"). Each approval is recorded on the refactor map and in the ticket it shapes.

Related: [Refactor effort](refactor-effort.md) · [Owner preferences](owner-preferences.md) · [Publication rule](publication-rule.md) · [Wiki index](index.md)

## The eight approvals (30 Dec 2026)

| # | Decision | Register row | Ticket it shapes | Status after 30 Dec 2026 |
|---|---|---|---|---|
| 1 | Ask Egyptian counsel before hosting real customer data. Staging uses synthetic data only. | HOST-1 | Counsel on personal-data hosting | Approved to ask. Counsel's answers are still open. |
| 2 | Reserve stock at staff confirmation, not at order acceptance. | INV-2, TX-1 | Acceptance and reservation transaction | Approved. The acceptance ticket (#639) is closed on this answer. |
| 3 | Eight business contexts plus a platform layer. | CTX-1 | Context map, data ownership, migration baseline | Approved. Other parts of the ticket remain open. |
| 4 | Cash on delivery at launch; bank and wallet transfers later, behind a flag. | PAY-1 | Payment methods and ledger | Approved. Ledger, verification and gateway questions remain open. |
| 5 | Per-city delivery fee, every city seeded at 50 EGP. | DEL-1 | Delivery coverage and fee model | Approved seed. Launch coverage and fee-change rules remain open. |
| 6 | Each app's server code calls the business contexts in-process. HTTP only for outside callers (payment webhooks, cron, public JSON). | SEAM-1 | Application seam and error model | Approved. Error model and authorization wrapper remain open. |
| 7 | Prices stored with VAT included; VAT derived per line; order discounts spread by largest remainder. The VAT rate comes from the accountant. | MON-2, MON-3 | VAT rate and rounding rule | Method approved. The rate and the delivery fee's VAT treatment are open. |
| 8 | Move every existing table into its owning context without changing its shape (except dropping cross-schema foreign keys). Keep every existing feature working in every phase. | MIG-3 | Context map, data ownership, migration baseline | Approved. Other parts of the ticket remain open. |

## Rules that follow from the approvals

- **No real customer data** is stored in any hosted environment until counsel answers (approval 1). Staging is synthetic only.
- **Stock is held only at confirmation** (approval 2). Acceptance writes orders and reads availability without holding stock.
- **Money is VAT-inclusive** in storage, with tax derived per line (approval 7). No VAT rate is hard-coded anywhere until the accountant supplies it.
- **No feature is switched off** to make the refactor easier (approval 8). Each phase deletes only the old code it replaces, once its replacement works.

## Why this page exists

The approvals are the first recorded owner decisions on the refactor. Future decisions are added as new dated rows, never by editing an approved row. If an approved decision is later reversed, add a new row that cites this one.
