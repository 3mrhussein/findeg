# Publication rule

Dated record of what may and may not appear in this public repository. Adopted **30 Dec 2026** with the owner's approval. The repository is public.

Related: [Approved decisions](approved-decisions.md) · [Refactor effort](refactor-effort.md) · [Owner preferences](owner-preferences.md) · [Wiki index](index.md)

## What is never published

Issues, docs, wiki pages, commit messages and pull request text must not include:

- **Security weaknesses and hardening details** of the current code: credential and token handling, password hashing parameters, session or guest-token weaknesses, missing authorization.
- **Legal exposure analysis:** whether the business is or may be non-compliant, passed deadlines, licensing gaps.
- **Local file paths** on any machine, and references to private workspaces.
- **Personal names, email addresses, account numbers and phone numbers.**
- **Business-confidential rules** that an architecture decision does not need.

## How legal topics appear

Legal topics appear only in neutral form, for example: "confirm data-hosting requirements with counsel before storing real customer data."

## How private sources are cited

- Private source material is never published, never linked, and never quoted in bulk.
- Where a public document would cite a private source, it says **"private notes"**.
- When unsure whether something is publishable, leave it out and list it in the report to the owner.

## Checks before publishing

Before any public write, search the text for the excluded categories above: local paths, email addresses, personal names, and security and legal terms. Any hit is removed or rephrased before the write.

## Why this page exists

The refactor plan and its sources include material that is private. The rule is recorded here so every future contributor, human or agent, applies it the same way.
