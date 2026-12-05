# Glossary Map

FindEg is an Egyptian stationery store that also sells gifts and toys: Customers buy from the FindEg catalogue and pay cash on delivery. Its Partner Program makes buying easier between the store and the clients of its biggest business customers; schools are the first partner segment, served through School Supply Lists.

Contexts follow the bounded-context packages of [ADR-0020](docs/adr/0020-domain-single-source-and-bounded-context-packages.md). System-wide decisions live in [docs/adr/](docs/adr/); a context's own decisions live in its `docs/adr/`.

## Contexts

- [Shared](./GLOSSARY.md): Money and the application terms every context uses
- [Catalog](./packages/catalog/GLOSSARY.md): Products, variants and how they are grouped
- [Inventory](./packages/inventory/GLOSSARY.md): Warehouses, stock and Stock Reservations
- [Identity](./packages/identity/GLOSSARY.md): Customers, Guests and Staff
- [Orders](./packages/orders/GLOSSARY.md): Cart, Quote, Order Acceptance and fulfilment
- [Partners](./packages/partners/GLOSSARY.md): Business Partners, their members and Partner Sales
- [School Lists](./packages/school-lists/GLOSSARY.md): School Supply Lists and List Selections

## Relationships

- **Inventory → Catalog**: stock is held per Product Variant in a Warehouse
- **School Lists → Catalog**: list items name a default variant; a Specification is a Category plus Attribute values
- **School Lists → Partners**: every School Supply List is published for one Partner School
- **Orders → School Lists**: an Order comes from the Cart or from exactly one List Selection, priced with its List Offer
- **Orders → Inventory**: Order Acceptance creates Stock Reservations; Cancellation releases them
- **Partners → Orders**: the Attributed Order is the only link; Partner Reports count Live Orders only
- **Identity → Orders, Partners**: Customers and Guests place Orders; Partner Membership is separate from Staff access
- **Every context → Shared**: business values come from the Domain Package, never redeclared
