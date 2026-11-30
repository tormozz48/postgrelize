# Sessions and scaling

::: tip postgrelize extensions
Sections marked <Ext /> describe options, methods and statements that Sequelize v6 does not have. Everything else here behaves as in v6. All extensions are listed on the [extensions page](/extensions/).
:::

PostgreSQL features that work at the connection or transaction level: `LISTEN` / `NOTIFY`, transaction-local settings (for row-level security and timeouts), advisory locks, and read replicas.

## LISTEN / NOTIFY <Ext />

`sequelize.listen(channel, handler)` subscribes to notifications and resolves to an unsubscribe function. `sequelize.notify(channel, payload)` sends one with `pg_notify`; objects are sent as JSON text:

<<< @/examples/sessions.ts#listen-notify{ts}

- All `listen` calls of a `Sequelize` instance share one dedicated connection outside the pool. It re-subscribes automatically after the connection is lost; notifications sent while it was down are not delivered.
- The handler receives the payload as a string (`undefined` for an empty payload) and the channel name. Parse JSON yourself.
- `notify` inside a transaction is delivered when the transaction commits, and dropped on rollback — use this to announce committed changes.
- PostgreSQL limits a payload to about 8000 bytes; send ids, not documents.
- `sequelize.close()` closes the listener connection too.

## Transaction settings <Ext />

The `settings` option of `sequelize.transaction()` applies configuration parameters for the duration of the transaction (`set_config(name, value, true)`, the same as `SET LOCAL`). They are reset when the transaction ends, so pooled connections never leak them:

<<< @/examples/sessions.ts#settings{ts}

Typical uses:

- **Row-level security.** Policies read the current user from a custom setting:

  ```sql
  CREATE POLICY tenant_isolation ON documents
    USING (tenant_id = current_setting('app.tenant_id')::int);
  ```

  ```ts
  await sequelize.transaction({ settings: { 'app.tenant_id': tenantId } }, async (transaction) => {
    return Document.findAll({ transaction }); // only this tenant's rows
  });
  ```

- **Per-transaction limits:** `statement_timeout`, `lock_timeout`, `idle_in_transaction_session_timeout`.

Names and values are sent as bound parameters. Custom setting names need a dot (`app.user_id`).

## Statement timeout per query <Ext />

The `statementTimeout` option (milliseconds, a non-negative integer; `0` disables the limit) applies `statement_timeout` to one query. PostgreSQL cancels a longer statement and the call rejects with a `DatabaseError` (code `57014`). It works on `sequelize.query` and on model finders and writers:

<<< @/examples/sessions.ts#statement-timeout{ts}

Outside a transaction the query runs in its own short transaction, so the value never leaks to the pooled connection. Inside a transaction the previous timeout (for example from `settings`) is restored after the query. To limit a whole transaction use the `settings` option above; to limit every query of the pool use `dialectOptions.statement_timeout`.

## Advisory locks <Ext />

Advisory locks are application-defined locks managed by PostgreSQL — for example to make sure only one worker runs a job. postgrelize uses transaction-level locks (`pg_advisory_xact_lock`), which are released automatically on commit or rollback, so a crashed worker cannot leave a lock behind.

Keys are integers (64-bit, `number` or `bigint`) or strings; a string is hashed with PostgreSQL's `hashtextextended(key, 0)`. To share a lock with SQL that hashes its key with `hashtext`, pass `hashtext(text)` (see [Keys from `hashtext`](#keys-from-hashtext)).

<<< @/examples/sessions.ts#advisory-locks{ts}

- `transaction.advisoryLock(key)` waits until the lock is free.
- `transaction.tryAdvisoryLock(key)` returns `false` immediately when another session holds the lock.
- Both take `{ shared: true }` for a shared lock: shared holders do not block each other, only exclusive ones.

### Two-key and session locks <Ext />

`advisoryLock(key1, key2)` is `pg_advisory_xact_lock(int4, int4)`. Both keys must be 32-bit integers; they are never hashed, so the lock is the same one that raw SQL with those numbers takes. The two-key space is separate from the one-key space.

<<< @/examples/sessions.ts#advisory-pair{ts}

`{ session: true }` takes a session-level lock (`pg_advisory_lock`) on the transaction's connection. A savepoint rollback keeps it and `advisoryUnlock` releases it early (`{ shared: true }` for a shared hold). It never outlives the outermost transaction: postgrelize releases what is left before the connection returns to the pool.

### Keys from `hashtext` <Ext />

`hashtext(text)` and `hashtextextended(text, seed)` are accepted as keys wherever a key is: `advisoryLock`, `tryAdvisoryLock`, `advisoryUnlock` (with `shared` and `session`) and `withAdvisoryLock`. The lock is `pg_advisory_xact_lock(hashtext($1))` with the text bound, so it is the lock raw SQL takes with `hashtext('invoice:' || id)` when the texts are equal. `hashtext` may also be either key of the two-key form (`pg_advisory_xact_lock(hashtext($1), $2::int4)`); `hashtextextended` returns a `bigint` and is only a one-key key. The text must be a string; any other function or argument throws a `TypeError` before SQL is sent.

<<< @/examples/sessions.ts#advisory-hashtext{ts}

`sequelize.withAdvisoryLock(key, run, options?)` wraps the common case: it starts a transaction, takes the lock, runs the callback and commits. Concurrent callers with the same key run one after another:

<<< @/examples/sessions.ts#with-advisory-lock{ts}

## Read replicas <Ext />

The `replication` option of Sequelize v6 is supported. Reads go to the readers in round-robin order; writes go to the writer:

```ts
const sequelize = new Sequelize({
  database: 'app',
  username: 'app',
  password: process.env.DB_PASSWORD,
  replication: {
    read: [{ host: 'replica-1.internal' }, { host: 'replica-2.internal' }],
    write: { host: 'primary.internal' },
  },
});
```

Each member inherits missing settings (`port`, `database`, `username`, `password`) from the top-level options, and each has its own pool with the `pool` settings.

<<< @/examples/sessions.ts#replication{ts}

Routing rules:

- Finders, `count` and other aggregates, `copyTo`, and `sequelize.query` with `type: QueryTypes.SELECT` use a reader.
- Everything else (writes, DDL, `copyFrom`, `listen` / `notify`) uses the writer.
- Queries with `transaction` always use the writer, as does `useMaster: true`.

Replicas lag behind the primary. To read your own writes immediately, pass `useMaster: true` or read inside the writing transaction. There is no automatic failover: a failing reader surfaces as a `ConnectionError`, as in v6.

## Routing connections

`sequelize.connectionManager` is the Sequelize v6 object that hands out pooled connections. Routing uses two methods:

- `getConnection(options?: { type?: 'read' | 'write'; useMaster?: boolean; uuid?: string })` returns a connection (the pooled `pg` client). `type: 'read'` (or `'SELECT'`, what v6 passes for a SELECT) selects a read replica when one is configured and `useMaster` is not set. `uuid` is the id of the transaction the connection is for.
- `releaseConnection(connection)` gives a connection back to the pool it came from.

Every query, finder, write, managed or unmanaged transaction, `findEach`, `copyFrom` / `copyTo`, advisory lock and `sync` acquires through `getConnection` and releases through `releaseConnection`, looked up on the manager at call time. A transaction takes one connection when it starts and releases it on commit or rollback. As in v6, you can reassign both methods on the instance to route connections, for example each request to one of several databases chosen from an `AsyncLocalStorage` value:

<<< @/examples/sessions.ts#connection-routing{ts}

Rules for a replacement:

- Keep acquire and release paired: whatever `getConnection` returns must reach `releaseConnection` exactly once per use. Releasing the same connection twice is ignored.
- Release a connection to the pool that owns it. A connection from another `Sequelize` instance's manager works on this instance's queries and transactions, but only that instance's `releaseConnection` returns it to its pool; remember the owner (a `WeakMap` keyed by the connection, as above).
- Wrap the original methods (`manager.getConnection.bind(manager)`) to fall back to the default pool.

### Raw connections, destroying and pool counters

You can hold a connection outside any query, for example a replica connection for a long running report, and watch the pools from a health check:

<<< @/examples/sessions.ts#connection-pool{ts}

- `releaseConnection(connection)` returns the connection to the pool it came from: a read connection goes back to its replica pool. A connection that is acquired late (the caller timed out and the promise resolved afterwards) is released the same way, and releasing it twice is ignored.
- `destroyConnection(connection)` closes a broken connection and removes it from its pool without returning it; the pool opens a replacement when one is needed. A later `releaseConnection` of the same connection is ignored.
- `pool` has `size` (open connections), `available` (idle), `using` (checked out), `waiting` (acquisitions queued for a free connection) and `maxSize` (`pool.max`, default 5). They are read live, are `0` before the first connection and never open one. They mirror the `pg` pool: `size = totalCount`, `available = idleCount`, `waiting = waitingCount`, `using = size - available`.
- With `replication`, v6 has no totals: `pool` is an object with separate `read` and `write` pools. Here `pool.size` and the other counters are the sums over the writer and all replicas, and `pool.write` and `pool.read` hold the counters of each side (`pool.read` sums all replicas). Without replication `pool.read` and `pool.write` are `undefined`.

`getConnection({ type: 'read' })` goes to a replica. In v6 the runtime only recognises the query type `'SELECT'` there, so `type: 'read'` (the value its typings document) reaches the writer; postgrelize accepts both names.

`listen` does not go through the manager: it opens a dedicated connection outside the pool, from this instance's own settings, so it is not routed. The [pool acquire hooks](./hooks-validation) run around every `getConnection`.

## Retrying failed queries

The `retry` option of Sequelize v6 repeats a query or a transaction start that failed. It takes the same fields as v6 (`max`, `match`, `backoffBase`, `backoffExponent`, `backoffJitter`, `timeout`, `name`, `report`) and follows the same rules as `retry-as-promised`:

<<< @/examples/sessions.ts#retry{ts}

- Nothing is retried unless `max` is set (the number of attempts, the first one included) and `retry` is configured. There is no default retry on PostgreSQL.
- `match` lists the errors worth retrying. An entry is a string equal to `error.message` or to `String(error)`, a regular expression tested against both, an error class (`instanceof`), or an arrow function used as a predicate. An empty or missing `match` retries every error, including constraint violations, so always list the errors you mean.
- Connection errors carry the v6 names, so `match: [/SequelizeConnectionError/]` style lists keep working: `SequelizeConnectionError`, `SequelizeConnectionRefusedError`, `SequelizeHostNotFoundError`, `SequelizeHostNotReachableError`, `SequelizeInvalidConnectionError`, `SequelizeConnectionTimedOutError` (and `SequelizeConnectionAcquireTimeoutError` for an exhausted pool).
- The delay before retry _n_ is `backoffBase * backoffExponent ** (n - 1)` milliseconds (defaults 100 and 1.1), plus or minus up to `backoffJitter`. An attempt that runs longer than `timeout` ms fails with a `TimeoutError` and is not retried.
- A per-query `retry` is merged over the instance option field by field, so `{ max: 2 }` keeps the instance `match`.

What is retried: connection acquisition and execution of `sequelize.query`, finders, writes and the other statements outside a transaction; for a transaction, acquiring the connection and `BEGIN` (the transaction option `retry` is merged the same way, and the callback of a managed transaction runs once, after a successful start). A statement inside an open transaction is never retried: PostgreSQL has aborted the transaction, so run the whole `sequelize.transaction(...)` again in your code when you need that. `COMMIT` / `ROLLBACK`, `copyFrom` / `copyTo` and `listen` are not retried either.

Differences from v6: v6 also retries statements that run inside a transaction (they fail again on the aborted transaction); a timed out attempt is not retried in the background.

## API reference

- [`Sequelize`](/api/classes/Sequelize) — `listen`, `notify`, `withAdvisoryLock`
- [`Transaction`](/api/classes/Transaction) — `advisoryLock`, `tryAdvisoryLock`
- [`TransactionOptions`](/api/type-aliases/TransactionOptions), [`AdvisoryLockKey`](/api/type-aliases/AdvisoryLockKey)
- [`ConnectionManagerContract`](/api/interfaces/ConnectionManagerContract), [`ConnectionPool`](/api/interfaces/ConnectionPool), [`PoolCounters`](/api/interfaces/PoolCounters), [`GetConnectionOptions`](/api/type-aliases/GetConnectionOptions), `Sequelize#connectionManager`
- [`RetryOptions`](/api/type-aliases/RetryOptions), [`RetryMatch`](/api/type-aliases/RetryMatch)
- [`ReplicationOptions`](/api/type-aliases/ReplicationOptions), [`NotificationHandler`](/api/type-aliases/NotificationHandler)
