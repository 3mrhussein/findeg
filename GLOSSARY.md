# Shared

Terms every context uses. Context-specific terms live in the glossaries listed in [GLOSSARY-MAP.md](GLOSSARY-MAP.md).

## Language

**Money**:
An amount in Egyptian pounds with exactly two decimals, such as 12.00 or 12.99. It is never negative. Prices include VAT.
_Avoid_: Price (for amounts that are not a price), piasters (in business language)

## Application terms

Terms of the software that runs the business, not of the business itself. The domain package never exports them.

**Outbox**:
The durable record of messages that must be sent because something was committed, written in the same transaction and delivered afterwards, at least once.
_Avoid_: Queue, notification log, email jobs

**Package Boundary**:
The public import surface and dependency direction of a workspace package. Consumers import only declared public entries; implementation files remain private, and package dependency edges stay acyclic.
_Avoid_: Deep import, internal API

**Domain Package**:
`@findeg/domain`: the one place FindEg's business values, entities, relations and rules are declared, pure and free of application concerns. Every other layer maps to it; none redeclares what it holds. See [ADR-0018](docs/adr/0018-domain-package-is-the-pure-rich-business-domain.md) and [ADR-0022](docs/adr/0022-bounded-contexts-data-ownership-and-platform-spine.md).
_Avoid_: Business Domain Schema, shared types, enums file, constants
