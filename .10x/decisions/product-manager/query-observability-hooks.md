# Query and pool observability hooks

**Date:** 2026-11-28 · **Status:** approved by the owner (hooks without dependencies) · **Priority:** P1, after [v6-parity-closure](v6-parity-closure.md)

## Problem

Teams running postgrelize in production cannot see per-query timing, errors or pool pressure without wrapping `logging` or the `pg` client themselves. Today there are `logging` (with `benchmark`), pool acquire hooks and `connectionManager.pool` counters, but no structured event per query and no slow-query signal. Tracing tools (OpenTelemetry, Datadog) need such an event to build a span.

## Target user

Teams with postgrelize in production who want query timing, errors and pool state in their monitoring.

## Owner decision (2026-11-28)

Hooks without new dependencies. No OpenTelemetry package in postgrelize; integration is the user's code on top of the hooks, shown in the guide.

## Scope

- Query events: start, end (duration, row count), error; with SQL text with placeholders (no bound values), operation, model or table when known, transaction id, replica or primary.
- Slow-query threshold option that fires an event (or warning through `logging`) above N ms.
- Pool counters exposed through the same mechanism or the existing `connectionManager.pool`.
- Before design: check how Sequelize v6's undocumented `beforeQuery` / `afterQuery` hooks behave, so that postgrelize does not take those names with a different meaning.
- ADR (public API convention, hot path), `@postgrelize` TSDoc, option reference, guide section, runnable example "OpenTelemetry in ~20 lines" in `docs/examples`.

## User stories

- As an operator, I want a span per query in my tracing tool, so that I can see which query slows a request.
- As an operator, I want an event when a query exceeds a threshold, so that I can alert on slow queries.
- As an operator, I want pool counters, so that I can see pool exhaustion before timeouts.

## Success criteria

- The OpenTelemetry example runs in the docs test project and produces spans with the expected attributes.
- No measurable overhead when no hook is registered (bench gate within +10%; target ≈0%).
- Bound values never appear in the event payload (security test).

## Out of scope

A dependency on `@opentelemetry/*`; metrics exporters; logging redesign.

## Risks

- Overhead on the hot path → bench gate; skip event building when no listener is registered.
- Leaking values in SQL text → payload carries placeholders only; row on `docs/security.md`.
- Name clash with v6 internal hooks → check first (scope item 4).
