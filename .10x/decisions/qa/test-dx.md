# QA — Test suite developer experience (test-dx)

**Date:** 2026-11-30 · **Role:** QA engineer · **Status:** implemented 2026-11-30 (#377–#381); results in the report
**Report:** `.10x/reviews/2026-11-30-qa-test-dx-report.md` (measurements and method)

## Problem

The owner runs the full `npm test` before pushing, and Claude sessions run it too, often several at once on
one machine (Apple M1, 8 cores, 16 GB, Docker Desktop VM with 7.75 GB). The main complaint is resource load
(CPU/RAM, the machine stalls), not wall time as such. The owner wants no check removed from the local
default: every project of `npm test` stays.

## Findings (measured, see the report)

1. **Local PostgreSQL runs under x86_64 emulation.** The owner's shell exports
   `DOCKER_DEFAULT_PLATFORM=linux/amd64`, so `npm run db:up` starts an amd64 `postgres` image on arm64.
   An idle emulated container uses ~19% CPU; under integration tests PG used 444% CPU on average against
   229% for a native arm64 server.
2. **`tmpfs` in `docker-compose.yml` has no effect.** It is mounted at `/var/lib/postgresql`, but the
   image declares `VOLUME /var/lib/postgresql/data` (PG ≤ 17), so data lives on an anonymous disk volume.
   `fsync`, `synchronous_commit` and `full_page_writes` are on.
3. **Native arm64 + tmpfs + `fsync=off`:** `--project integration` 94 s → 38 s, median compat file 2×
   faster, `CREATE DATABASE` 190 → 40 ms, `DROP DATABASE` 15 → 2 ms. A run creates ~180 databases
   (one per compat file, ~40 in integration).
4. **Leaked databases.** 234 `pgz_*` databases (1.7 GB) were left on the dev server by runs that were
   killed before their `afterAll` / global teardown.
5. **Type tests are the CPU-bound critical path of compat.** 25 `tsc` processes per run (type-parity
   2 + 7 flag sets × 2, type-generated 3 × 2, v6-types 2, type-equality 1) plus in-process programs
   (TypeSurface, TypeDiff, TypeDoc model). The postgrelize side compiles all of `src` each time:
   3.3 s / 325 MB per `tsc` against 1.4 s / 175 MB with `paths` pointed at `dist/index.d.ts`
   (the corpus compiles clean either way). `type-parity` (76 s) and `type-generated` (57 s) are the longest
   files; under CPU contention they stretched to 315 s and 171 s.
6. **Oversubscription.** Vitest uses `availableParallelism() - 1` = 7 workers per run; `tsc` children run
   on top. Two concurrent agent runs = 14+ workers + emulated PG on 8 cores.
7. **CI.** `npm run test:db` grew 38 s (2026-11-16) → 81 s (2026-11-23) → 150–187 s (2026-11-28), on each
   of 4 db jobs. Type tests run in all 4, though they do not depend on the PostgreSQL version.

## Decision: option B

Approved 2026-11-30. Rejected: A alone (leaves type-test load and agent oversubscription), C (in-process
LanguageService shared across flag sets and a cross-worktree run queue: more gain on type tests, but
divergence from CLI `tsc` behaviour and more code to maintain; revisit if B is not enough). Template
database cloning rejected: creation costs ~40 ms on a native server.

| # | Change | Guards kept | Expected effect |
|---|--------|-------------|-----------------|
| B1 | Local PG native: `db:up` runs with the host's platform (unset `DOCKER_DEFAULT_PLATFORM` for compose, or a `platform` override), tmpfs at the real `PGDATA` for 16/17 and 18 (`/var/lib/postgresql/data` and `/var/lib/postgresql`), `command: -c fsync=off -c synchronous_commit=off -c full_page_writes=off` | CI keeps amd64 PG 16/17/18 with default durability settings | DB projects ~2× faster, PG CPU −50%, no idle emulation load |
| B2 | `npm run db:clean`: drops `pgz_*` databases with no connections (manual; `db:down`/`db:up` also clears them once tmpfs works) | none touched | frees leaked databases |
| B3 | `maxWorkers: '50%'` when `CI` is unset (CI keeps the default) | same tests | peak load of one local run roughly halved; concurrent agent runs stop starving each other |
| B4 | Type tests compile the postgrelize side against declarations emitted once per run (global setup, `tsc --emitDeclarationOnly` or the `vite build` d.ts into a temp dir) and limit concurrent `tsc` children (`cpus / 2`) | same corpora, same flag sets, same allow-lists; `typecheck` still checks `src`; `tests/build/declarations.test.ts` still checks `dist` | type-test CPU/RAM −40–50% |
| B5 | CI: type tests in one job (new vitest project or file filter), not in each of the 4 db jobs | same tests, run once per PR | db jobs ~1/3 shorter, fewer runner minutes |
| B6 | `AGENTS.md`: while iterating, agents run one project, a file, or `vitest related <files>`; the full `npm test` once before opening a PR; never two full runs at once from one session | full suite still required before PR and in CI | fewer full runs in parallel |

Not weakened: no test, corpus, flag set, allow-list or coverage threshold changes. B4 changes what the
postgrelize side of the type corpora is compiled against (declarations instead of sources); that is what
consumers compile against, and the build test plus `typecheck` keep both sides covered.

## Quality gates for the implementation PRs

- `npm test` green locally on the new compose setup; `npm run test:coverage` thresholds unchanged.
- B4: before/after the change the type tests report the same errors (run once with a deliberate type gap
  in `src` to see that the declarations-based run still fails).
- B5: every type test file runs exactly once in CI (job list in the PR description).
- Re-measure with the report's method (per project wall time, peak RSS, PG CPU via `docker stats`,
  ideally on an idle machine) and append the numbers to the report.
- Scripts/CI changes update `AGENTS.md` (Setup and commands) and the README "Development" section.
