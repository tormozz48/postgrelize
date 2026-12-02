# Handoff

## Current Handoff

**Release 1.17.0 (SDE, 2026-12-02):** SQL expressibility round 2 for ddt (NumicaTech/ddt#24010), PR #388, ADR-045. Open: tag after the release PR merges, then bump the dependency in ddt.

**Release 1.16.0 (SDE, 2026-11-30):** SQL expressibility for ddt (NumicaTech/ddt#24010), PR #384, ADR-043 and ADR-044. Open: bump the dependency in ddt after the publish.

**From:** QA Engineer · **To:** DevOps Engineer / SDE · **Date:** 2026-11-30

Test suite DX, option B approved by the owner (`.10x/decisions/qa/test-dx.md`, measurements in
`.10x/reviews/2026-11-30-qa-test-dx-report.md`). Separate from the roadmap below; the PM handoff of
2026-11-28 is in the history and still current for the roadmap.

Implemented 2026-11-30 (#377–#381, results appended to the report). The planned steps were:

1. B1 + B2 (compose: native platform, tmpfs at the real `PGDATA`, durability off locally; `db:clean`).
2. B3 (`maxWorkers: '50%'` when `CI` is unset) + B6 (agent rules in `AGENTS.md`).
3. B4 (type tests against declarations emitted once per run; `tsc` concurrency limit).
4. B5 (type tests in one CI job instead of 4).

Constraints: no test, corpus, flag set, allow-list or coverage threshold changes; scripts/CI changes update
`AGENTS.md` (Setup and commands) and the README "Development" section. The owner may also remove
`DOCKER_DEFAULT_PLATFORM=linux/amd64` from their shell profile (it affects other projects, their call).

## Handoff History

### 2026-11-28 — Product Manager → Principal Architect / Engineering Manager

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

(none recorded before 2026-11-28)
