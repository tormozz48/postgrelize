# Product Manager — Index

Users: Node.js teams on Sequelize v6 + PostgreSQL. Principle: never break v6 behaviour; PG features are additive.

## Features
- [postgrelize-mvp](postgrelize-mvp.md) — scope, user stories, success criteria
- [v6-parity-closure](v6-parity-closure.md) — close remaining v6 parity on the public API; baseline ratchet; approved 2026-11-28, P0
- [recognition-launch](recognition-launch.md) — finalise the owner's launch drafts and README positioning; approved 2026-11-28, P1, parallel
- [query-observability-hooks](query-observability-hooks.md) — query start/end/error events, slow-query threshold, pool counters, no new dependencies; approved 2026-11-28, P1
- [tech-debt-audit](tech-debt-audit.md) — audit `src` after the parity fixes, 3–5 refactor PRs; approved 2026-11-28, P1, last

Order: v6-parity-closure and recognition-launch now → query-observability-hooks → tech-debt-audit.

## Principles

- Parity covers the public v6 API; v6 internals stay documented `harness` exceptions (owner, 2026-11-28).
- Stabilisation over new features for the cycle after 1.15.0.
