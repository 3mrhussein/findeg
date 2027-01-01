# Architecture Decision Records

Decisions in force, grouped by area. Each file says what was decided and why. A decision that is replaced is deleted and stays in git history. Where a decision describes a target, its file says so.

ADRs 0003, 0004, 0007, 0010, 0011, 0013 and 0014 predate ADRs 0022-0029. Where they conflict, 0022-0029 win. The school-list, offer, partner and report amendments accepted in [#657](https://github.com/3mrhussein/findeg/issues/657) are written into 0003, 0004, 0007, 0010, 0011 and 0014 in Phase 8.

## Platform and architecture

- [`@findeg/domain` is FindEg's pure, rich business domain](0018-domain-package-is-the-pure-rich-business-domain.md)
- [Bounded contexts, data ownership and the platform spine](0022-bounded-contexts-data-ownership-and-platform-spine.md)
- [Application seam and error model](0023-application-seam-and-error-model.md)

## Engineering workflow

- [Enforce Conventional Commits and matching branch naming](0002-conventional-branch-and-commit-naming.md)
- [Develop-branch flow, tiered CI and automated releases](0015-develop-branch-flow-and-release-model.md)
- [Shared standards and package source conventions](0019-shared-standards-and-package-source-conventions.md)
- [Sandcastle runs in Docker, with a golden Linux install](0021-sandcastle-docker-with-golden-linux-install.md)

## Catalogue

- [Catalogue variants, packs, import and search](0028-catalogue-variants-import-and-search.md)

## Orders, payments and money

- [Order acceptance, confirmation and state machines](0024-order-acceptance-confirmation-and-state-machines.md)
- [Money, VAT and rounding](0025-money-vat-and-rounding.md)
- [Payments, the payment ledger and delivery fees](0026-payments-ledger-and-delivery-fees.md)

## Identity and access

- [Identity account types, sessions and guest order access](0027-identity-realms-sessions-and-guest-access.md)

## Partners and School Lists

- [Model Partner Workspace membership as a parallel `PartnerMembership` concept, not unified RBAC](0003-partner-membership-model.md)
- [School Supply List: vocabulary rename, lifecycle, and substitution model](0004-school-supply-list-lifecycle-and-vocabulary.md)
- [List Offer and School Supply List line pricing](0007-list-offer-pricing.md)
- [Partner Reports](0010-partner-reports.md)
- [List Selection and List Completeness](0011-list-selection-and-completeness.md)
- [Business Partner Status affects only the Partner's own access](0012-business-partner-status-scope.md)
- [Partner Rewards deferred: phase one keeps only Order attribution and its reads](0013-partner-rewards-deferred-to-attributed-order-reads.md)
- [FindEg Staff author School Supply Lists and Partner School Profiles](0014-staff-author-school-supply-lists.md)

## Hosting, security and privacy

- [Hosting, personal-data gate and staging defaults](0029-hosting-privacy-and-staging-defaults.md)
- [Security baseline (SEC-1)](0030-security-baseline.md)
