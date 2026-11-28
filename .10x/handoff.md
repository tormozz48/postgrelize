# Handoff

## Current Handoff

**From:** Product Manager · **To:** Principal Architect / Engineering Manager · **Date:** 2026-11-28

Roadmap after 1.15.0, in order (all approved by the owner):

1. `.10x/decisions/product-manager/v6-parity-closure.md` (P0) — details below.
2. `.10x/decisions/product-manager/recognition-launch.md` (P1, parallel, text only; the owner publishes).
3. `.10x/decisions/product-manager/query-observability-hooks.md` (P1) — ADR first; check v6 `beforeQuery` / `afterQuery` before naming.
4. `.10x/decisions/product-manager/tech-debt-audit.md` (P1) — after 1 and 3; report in `.10x/reviews/`, then refactor PRs under the bench gate.

### v6-parity-closure

Read `.10x/decisions/product-manager/v6-parity-closure.md` (scope B, approved by the owner).

Order: items 1–2 (unhide tests, extensions in the v6 suite container) → 3 (triage and classify what appears) → 6 (CI ratchet) → 4 (association hooks) → 5 (type parsers).

Acceptance: baseline without `bug` / `triage` / `unsupported` causes, enforced in CI; no unloaded v6 test files; one branch and PR per fix with a regression test.

Needs design first: items 4 and 5 add public API → spec and, for hook order, a check against v6 in `tests/compat`; item 6 changes CI → AGENTS.md "Setup and commands" in the same PR.

## Handoff History

(none recorded before 2026-11-28)
