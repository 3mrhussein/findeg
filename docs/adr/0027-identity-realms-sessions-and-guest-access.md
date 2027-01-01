---
status: accepted
---

# Identity account types, sessions and guest order access

The `identity` context holds two account types, Customer and Staff. A Partner Member is a Customer account that also has an active Partner Membership, checked on every request. Sessions are server-side, opaque and hashed, with absolute lifetimes. Staff permissions come from one static matrix. A guest reads an order through one order-scoped link, and the database never holds that link in usable form.

This is the target, not today's code. Today's code still uses JWT session managers and a shared `admin_session` cookie, and guest access uses the emailed code that ADR-0008 describes.

This ADR supersedes the guest-access half of ADR-0008.

Sources: [#640](https://github.com/3mrhussein/findeg/issues/640), [#648](https://github.com/3mrhussein/findeg/issues/648), [#654](https://github.com/3mrhussein/findeg/issues/654), [#655](https://github.com/3mrhussein/findeg/issues/655).

## Decisions

- **Two account types.** Accounts in `identity` are either `customer` or `staff`. An email is unique per account type, so one person may hold a Customer account and a Staff account with separate passwords and sessions. The storefront signs in only customers, and the dashboard signs in only staff.
- **Partner Members are Customers with a membership.** A Partner Member is a Customer account with an active Partner Membership for the partner in the URL. That membership is read from the database on every request. Partner Membership and the Business Partner status rules stay in [ADR-0003](0003-partner-membership-model.md) and [ADR-0012](0012-business-partner-status-scope.md). An earlier plan made Partner Member a third principal type. That was replaced.
- **Server-side opaque sessions.** Sessions are rows in `identity`. Only a hash of each token is stored. Sessions can be revoked and they expire. Lifetimes are absolute, with no sliding renewal: 30 days for customers and 24 hours for staff. Signing in always creates a new session. Changing a password ends every other session, and resetting a password ends all of them.
- **One password-hashing configuration.** Passwords are hashed with Argon2id, through one module with one parameter set (19 MiB memory, 2 passes, parallelism 1).
- **Static Staff permission matrix.** Staff have three roles: Administrator, Catalogue and Content Editor, and Operations. The matrix is a constant in code, and a person may hold several roles whose permissions add up. There are no per-person exceptions and no Administrator bypass. Ownership checks, such as whether an order is the caller's, stay in the owning context. Customers and Partner Members have their own scopes. The exact permission rows are in [#654](https://github.com/3mrhussein/findeg/issues/654).
- **One active guest link per order.** A guest order has at most one active link. Asking for a new link ends the previous one. The link carries a random id and a signature over that id, made with a server secret. The database stores the id, never a usable link. The secret can be rotated, and the current and previous secrets are both accepted. The link works until 30 days after delivery or cancellation. Reopening an order makes its link work again, and a link requested after that window works for 7 days. Every order email carries the same link. A link request gets the same reply whether or not the order matches. Pages reached through the link act in the `guest-order` realm from [ADR-0023](0023-application-seam-and-error-model.md).
- **Email-only tracking until SMS.** Tracking links are sent by email only, until an SMS provider is contracted. [ADR-0029](0029-hosting-privacy-and-staging-defaults.md) covers the notification port.
- **Guest orders in My Orders only after verification.** A signed-in customer sees a guest order in My Orders when the order's email matches the account's verified email. The match is made when the list is read, and nothing is copied or reassigned.

## Considered options

- **Stateless tokens, or a hosted auth provider.** Offered in [#640](https://github.com/3mrhussein/findeg/issues/640) as alternatives. The owner accepted server-side opaque sessions.
- **A role table per permission** instead of a static matrix. Offered in [#640](https://github.com/3mrhussein/findeg/issues/640). Not chosen.
- **A guest identity, or an emailed one-time code.** Offered in [#640](https://github.com/3mrhussein/findeg/issues/640). The one-time code is the approach ADR-0008 describes. It is replaced by the order-scoped link, which works for 30 days after delivery or cancellation. ADR-0008 gave the code 15 minutes.
- **Partner Member as a third principal type.** Offered in [#640](https://github.com/3mrhussein/findeg/issues/640). Replaced by the Customer account with a membership, in [#654](https://github.com/3mrhussein/findeg/issues/654).
- **A random guest token, stored only as a hash.** The form first proposed in [#640](https://github.com/3mrhussein/findeg/issues/640). Replaced by the random id with a server-secret signature, in [#655](https://github.com/3mrhussein/findeg/issues/655). Every email can carry the same working link, and the database still holds no usable one.

## Consequences

- Every request reads session and partner access from the database. Revoking a session or ending a membership takes effect on the next request.
- Each order has one guest credential at a time. Requesting a new link is the only way to replace a lost one, and it ends the old link.
- Until the identity and order phases land, the code keeps the JWT session code and the emailed guest code that this ADR replaces.
