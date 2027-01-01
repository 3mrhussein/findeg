---
status: accepted
---

# Hosting, personal-data gate and staging defaults

Real customer personal data is not stored until Egyptian counsel has answered the hosting and privacy questions. That answer gates opening the shop to customers. It does not gate planning, building or staging. Until then, hosting and staging use a managed EU cloud with synthetic data only. Transactional email goes first, behind a notification port, and SMS is deferred. Observability uses OpenTelemetry, and logs and traces hold no personal data.

This is the target, not today's code. These are the defaults for planning and staging, and they are not built yet.

Sources: [#633](https://github.com/3mrhussein/findeg/issues/633), [#634](https://github.com/3mrhussein/findeg/issues/634), [#655](https://github.com/3mrhussein/findeg/issues/655).

## Decisions

- **Counsel gates customer data, not work.** The owner chose to ask counsel first. No real customer personal data is stored until counsel answers the questions in [#634](https://github.com/3mrhussein/findeg/issues/634). That gate applies before opening the shop to customers. It does not apply to planning, building or staging with synthetic data. [#634](https://github.com/3mrhussein/findeg/issues/634) stays open until counsel answers. This ADR records it as a gate, not as an answer.
- **Managed EU cloud, synthetic data only.** Hosting is a managed EU cloud, for example in Frankfurt. Staging uses synthetic data only. The provider and region stay configurable, so moving to a local host later is an operations change.
- **Email first, behind a notification port.** Transactional email goes through a `NotificationPort`, with a standard email provider behind it. SMS is deferred behind a flag until an SMS provider is contracted. No SMS adapter is built, and the mail port is not extended to cover SMS ([#655](https://github.com/3mrhussein/findeg/issues/655)).
- **OpenTelemetry, with no personal data in logs or traces.** Observability uses OpenTelemetry with a managed backend. Logs and traces carry no personal data.

## Considered options

- **A foreign host for production before counsel answers.** Not chosen. [#634](https://github.com/3mrhussein/findeg/issues/634) records it as not recommended.
- **Local hosting only, even if slower or costlier.** Offered in [#634](https://github.com/3mrhussein/findeg/issues/634). Not chosen as the default. Keeping the provider and region configurable leaves this option open.

## Consequences

- Opening the shop waits for counsel's answers. Planning, building and synthetic-data staging do not.
- Counsel's answers are not recorded in this repository. The hosting fact sheet from [#633](https://github.com/3mrhussein/findeg/issues/633) is kept outside it too.
- If counsel requires a local host, the ops change is a provider and region change, and this ADR would need to be revisited.
