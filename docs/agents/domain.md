# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

- **`GLOSSARY-MAP.md`** at the repo root: it lists the contexts and how they relate, and points at one `GLOSSARY.md` per context. Read the Shared glossary (root `GLOSSARY.md`) and each context glossary relevant to the topic.
- **`docs/adr/`**: system-wide decisions. Read ADRs that touch the area you're about to work in. Also check `packages/<context>/docs/adr/` for context-specific decisions.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The `/domain-modeling` skill creates them lazily when terms or decisions actually get resolved.

## File structure

Multi-context repo. Contexts are the bounded-context packages of ADR-0022:

```
/
├── GLOSSARY-MAP.md
├── GLOSSARY.md                        ← Shared: terms every context uses
├── docs/adr/                          ← system-wide decisions
└── packages/
    ├── catalog/
    │   ├── GLOSSARY.md
    │   └── docs/adr/                  ← context-specific decisions
    ├── inventory/
    ├── identity/
    ├── orders/
    ├── partners/
    └── school-lists/
```

Pricing and Payments have no package or glossary yet.

A term goes in the glossary of the context that owns it; a term every context uses goes in the Shared glossary. A decision that touches more than one context goes in the root `docs/adr/`. ADR numbers are global across all `docs/adr/` directories: take the next number after the highest one anywhere.

## Use the glossary's vocabulary

When output names a domain concept in an issue title, refactor proposal, hypothesis, or test name, use the term as defined in its context's `GLOSSARY.md`. Don't drift to a synonym the glossary explicitly avoids.

If the concept needed is not in the glossary, reconsider whether it is a real gap and use `/domain-modeling` when appropriate.

## Flag ADR conflicts

If output contradicts an existing ADR, surface it explicitly rather than silently overriding it.
