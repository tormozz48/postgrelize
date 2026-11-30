# QA report — test suite load and developer experience (2026-11-30)

Decision: `.10x/decisions/qa/test-dx.md` (option B approved). Base: `origin/main` at `1a6302d` (1.15.0).

## Method

- Machine: Apple M1, 8 cores, 16 GB; Docker Desktop VM 8 CPU / 7.75 GB; Node 24.16, Vitest 5.1.0, TypeScript 6.0.3.
- Each project alone: `/usr/bin/time -l npx vitest run --project <p> --reporter=json`; a sampler every 0.5 s
  summed RSS and CPU of processes from the worktree, counted `tsc` PIDs, PostgreSQL connections and
  `pgz_*` database names; `docker stats` for the PG container.
- A/B: the dev server (`postgres:16`, amd64 under emulation, disk volume, `fsync=on`, port 54329) against a
  probe server (`postgres:17-alpine`, arm64, tmpfs `PGDATA`, `fsync/synchronous_commit/full_page_writes=off`,
  port 54339), runs interleaved.
- **Caveat:** other Claude sessions loaded the machine during the runs (load average 17–85). Whole-project
  wall times vary up to 2–3× between repeats; conclusions rest on medians, repeated pairs and micro
  measurements, not on single totals.

## Per project (dev server, load ~18–25)

| Project | Wall | Files / tests | Peak RSS (node) | CPU user+sys | Notes |
|---|---|---|---|---|---|
| unit | 14 s | 73 / 519 | 0.56 GB | 25 s | |
| decorators-legacy | 8 s | 1 / 5 | 0.22 GB | 4 s | |
| build | 10 s | 2 / 11 | 0.42 GB | 9 s | needs `npm run build` |
| integration | 86–134 s | 72 / 456 | 1.0 GB | 85 s | ≤ 16 PG connections; ~40 databases |
| compat | 196–220 s | 173 / 563 | 1.4–1.6 GB | 350 s | 25 `tsc`; ~140 databases |
| docs | 37 s | 8 / 98 | 0.9 GB | 36 s | examples 32 s, tsdoc-examples 19 s |

Slowest files: integration `sequelize-issues` 71 s, `connection-manager` 61 s, `security/ddl-objects` 61 s
(fast-check, 15 runs per property); compat `type-parity` 76 s, `type-generated` 57 s, then runtime files
≤ 26 s. Vitest default workers: `availableParallelism() - 1` = 7.

## PostgreSQL A/B

| Measure | Emulated amd64, disk, fsync on | Native arm64, tmpfs, fsync off |
|---|---|---|
| `--project integration` (paired run) | 94 s | 38 s |
| PG CPU during integration (avg / peak) | 444% / 782% | 229% / 446% |
| Median compat file | 1× | 0.49× |
| `CREATE DATABASE` / `DROP DATABASE` (5 runs, median) | 190 ms / 15 ms | 40 ms / 2 ms |
| Idle container CPU | ~19% | ~0% |

Root causes: `DOCKER_DEFAULT_PLATFORM=linux/amd64` in the owner's environment; the compose `tmpfs` at
`/var/lib/postgresql` is shadowed by the image's `VOLUME /var/lib/postgresql/data` (16/17).
The dev server also held 234 leaked `pgz_*` databases (1.7 GB): `pgz_file_*` 166, `pgz_run_*` 59, others 9.

## Type tests

| Compile (type-parity corpus, idle-ish) | Files | Time | Memory |
|---|---|---|---|
| against sequelize@6 declarations | 243 | 1.0 s | 140 MB |
| against postgrelize `src/index.ts` | 545 | 3.3 s | 325 MB |
| against postgrelize `dist/index.d.ts` | 371 | 1.4 s | 175 MB |

`tsc` processes per compat run: 25 (type-parity 16, type-generated 6, v6-types 2, type-equality 1), 13 of
them compile all of `src`. Plus in-process programs: TypeSurface ×2, TypeDiff ×2, TypeDoc model (docs),
the example compiler (docs). In a loaded run type-parity stretched 76 → 315 s and type-generated 57 → 171 s.

## CI (ci.yml on `main`)

| Date | `test:db` (PG 17 job) | `test:unit` | `docs` |
|---|---|---|---|
| 2026-11-16 | 38 s | 5 s | 17 s |
| 2026-11-23 | 81 s | 8 s | 45 s |
| 2026-11-27…28 | 109–187 s | 6–7 s | 32–40 s |

Last run (`1a6302d`): 4 db jobs 199–220 s each; check jobs 35–81 s. Growth is gradual (one PR per parity
fix, each adding compat files); type tests run in all 4 db jobs.

## Risks and gaps

- No bug-detection loss in option B: CI keeps amd64 PG 16/17/18 with durable settings; corpora, flag sets
  and allow-lists unchanged.
- B4 compiles the postgrelize side against emitted declarations: a type that is correct in `src` but
  emitted differently would now be caught by the corpus (an improvement), while errors only visible from
  sources are caught by `typecheck`.
- Not measured: an idle-machine full `npm test` before/after; to be added by the implementation PR.

## After implementation (2026-11-30)

Merged: #377 (native PG, tmpfs, `fsync=off`, `db:clean`), #381 (`init: true`), #378 (`maxWorkers: '50%'` locally,
agent test rules, `.gitignore` for a symlinked `node_modules`), #379 (`types` project, one CI job), #380 (type
corpora against emitted declarations).

Method: `/usr/bin/time -p npx vitest run …`, RSS of the worktree's processes sampled every 0.5 s, PostgreSQL CPU
from `docker stats` integrated over the run. Machine loaded by other sessions (load average 16–30), so each pair
is shown run by run; take the direction, not the exact figure. "old" is the previous compose server (amd64 under
emulation, disk), "new" the new compose setup.

### Local PostgreSQL (#377, #381)

| Run | Wall old → new | PG CPU-seconds old → new | Result |
|---|---|---|---|
| integration, run 1 | 278 s → 33 s | 1138 → 57 | 452 passed on both |
| integration, run 2 | 94 s → 77 s | 399 → 172 | 452 passed on both |
| compat | 493 s → 575 s | 2156 → 1437 | 563 passed on both (new with `init: true`) |

Compat wall time did not improve under this load: it is bound by the node side (430–510 CPU-seconds); PostgreSQL
CPU fell by a third.

### Half the cores (#378), `--project unit --project integration`, new server

| Run | Wall before → after | PG CPU-seconds before → after | Result before → after |
|---|---|---|---|
| 1 | 882 s → 118 s | 2101 → 195 | 74 failed on 60 s timeouts → 971 passed |
| 2 | 183 s → 88 s | 504 → 119 | 971 passed → 971 passed |

### Type tests (#379, #380), the five type files, 44 tests, all passed

| Setup | Wall (2 runs) | Node CPU-seconds | Peak RSS |
|---|---|---|---|
| before: inside `compat` | 286 s, 203 s | 245, 229 | 1.8 GB, 1.3 GB |
| `types` project (#379) | 159 s, 215 s | 176, 194 | 0.8 GB |
| plus declarations (#380) | 96 s, 96 s | 134, 134 | 0.8 GB |

Against the start: CPU −42%, peak RSS −40…55%, wall −53…66%.

Guard check for #380: with `CreationOptional` removed from the exports, 10 type tests fail. `v6-types` still
compiles `src` (its allow-list keys errors by message).

### CI (PR runs)

| | before (`1a6302d`) | after (#379 / #380 runs) |
|---|---|---|
| each of 4 db jobs | 199–220 s | 122–158 s |
| type tests | inside every db job | one `Type parity` job, 65–91 s |

### Found on the way

- PostgreSQL as PID 1 adopted orphaned healthchecks: a `pg_isready` exiting with 2 was taken for a crashed backend
  and the server restarted mid-run (also on the old setup; one compat run 17 failed, 58 skipped). Fixed in #381.
- A `node_modules` symlink with an absolute path was committed on three PR branches; rewritten before merge,
  never reached `main`.
- Still open: leaked `pgz_*` databases on the old dev container are not dropped (needs the owner's yes; recreating
  the container with the new compose discards them, as its data volume is replaced by tmpfs).
- Not measured: a full `npm test` on an idle machine.
