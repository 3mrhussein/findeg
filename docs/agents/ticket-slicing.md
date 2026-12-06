# Ticket slicing

This repo's rules for slicing a **spec** into code **tickets**, applied on top of `/to-tickets`' vertical-slice rules. Planning that produces no code skips this file.

Sandcastle builds a spec's `ready-for-agent` tickets in parallel, one **frontier** layer at a time, each on a ticket branch forked from the **spec branch**. Sibling tickets on one layer never see each other's code until they merge. These rules keep siblings from colliding on a **module** or building two flows for one job.

## Shared seams become prefactor tickets

When two or more tickets would each need the same module (a flow, a query, a type, an **adapter**), its **interface** is designed once, in a **prefactor** ticket that blocks all of them. The later tickets call that **seam**; none of them builds its own version.

Test: name the modules each ticket adds. A module named by two tickets is a prefactor ticket.

## One module, one ticket per layer

Two tickets that change the same module get a **blocking edge**: the one that makes the other easier goes first. Tickets on the same frontier layer change disjoint modules.

A **wide refactor** is the exception: sequence it as expand–contract, as `/to-tickets` describes.

## Route by risk

- `ready-for-agent`: a **tracer bullet** inside one bounded context, behind seams that already exist or that a prefactor ticket creates.
- `ready-for-human`: a ticket that sets an interface other bounded contexts depend on, moves a seam between bounded contexts, or is a one-way door (an ADR-worthy decision, a destructive migration).

## In the breakdown

When `/to-tickets` presents the breakdown for approval, each ticket also lists the modules it adds or changes, so shared seams and overlaps are visible before anything is published.

Done when every module appears in at most one ticket per frontier layer, and every module two tickets need has its prefactor ticket.
