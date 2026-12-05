# Partners

FindEg's Business Partners, the people who work on their behalf, and what they see of the sales they bring.

## Language

**Business Partner**:
An organization FindEg has a commercial relationship with. A Partner School is one kind of Business Partner. It is always in one Business Partner Status.
_Avoid_: Partner (ambiguous alone; always qualify: Partner School, etc.)

**Business Partner Status**:
Where a Business Partner stands in its relationship with FindEg: **Onboarding** (being set up; its code can still change), **Active** (live), **Suspended** (temporarily paused by Staff, reversible) or **Closed** (the relationship has ended, permanently). It governs only the Partner's own access and Staff list authoring; Customers, School Supply Lists and Orders behave the same in every status.
_Avoid_: Partner state, enabled/disabled

**Partner Code**:
A Business Partner's short code, used in its Partner Workspace address. It can change only while the partner is onboarding.
_Avoid_: Slug, handle

**Partner Membership**:
A person's standing inside one Business Partner: which Partner Roles they hold and whether it is active, suspended or ended. It is per Business Partner and separate from Staff access, so the same person can be a Customer and a Partner Administrator.
_Avoid_: Partner account, partner login, organization membership

**Partner Role**:
One of four fixed responsibilities a Partner Membership can hold, several at once: partner administrator, list manager, collection staff, report viewer. List manager and collection staff can be held but grant nothing yet.
_Avoid_: Permission, Staff Role

**Partner Administrator**:
A member holding the partner administrator Partner Role: the only role that manages invitations and memberships. Every Business Partner that is not closed always keeps at least one active Partner Administrator.
_Avoid_: Partner admin, owner

**Partner Invitation**:
An emailed offer to join a Business Partner with specific Partner Roles, valid for 7 days from when it was last sent. Opening its link never accepts it: the invitee signs in with the invited email and explicitly accepts.
_Avoid_: Partner invite link, signup link

**Partner Workspace**:
The storefront area where members work on behalf of their Business Partner. Non-members see it as not found.
_Avoid_: Partner portal, partner dashboard

**Partner School**:
A Business Partner that is a school: the organization a School Supply List is published for. A Business Partner becomes a Partner School when it is given a Partner School Profile, and stays one. The Partner School directory lists only schools with at least one published list.
_Avoid_: School (ambiguous; a school is always a kind of Business Partner, never a standalone entity)

**Partner School Profile**:
The school-specific details of a Partner School (governorate, area, school type, academic system, optional logo) shown in the Partner School directory. Maintained by Staff.
_Avoid_: School profile, school record

### Partner Sales

**Attributed Order**:
An Order placed from a School Supply List, recording that list, its Public Code and its Partner School's Business Partner. It is the only link between a Business Partner and Orders.
_Avoid_: Partner order, referral, commission order

**Partner Report**:
What a Business Partner's members see of the sales from its School Supply Lists: quantities and amounts per month, list, item and variant, in Cairo time, over Live Orders only. A row built from fewer than 3 distinct Orders is folded into "Other items", and the report never shows a Customer, an Order Reference or an Order count.
_Avoid_: Dashboard, analytics, statement
