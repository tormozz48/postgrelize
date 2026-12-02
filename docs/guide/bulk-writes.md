# Bulk writes and COPY

::: tip postgrelize extensions
Sections marked <Ext /> describe options, methods and statements that Sequelize v6 does not have. Everything else here behaves as in v6. All extensions are listed on the [extensions page](/extensions/).
:::

Set-based writes avoid loading rows into Node.js and writing them back one by one. postgrelize exposes the PostgreSQL statements for this: `UPDATE ... FROM`, `DELETE ... USING`, `INSERT ... SELECT`, `MERGE`, and `COPY` for bulk import and export. None of them exist in Sequelize v6.

The examples use three models: `Stock` (`sku`, `qty`), `Delivery` (`sku`, `amount`) and `Archive` (`sku`, `qty`):

<<< @/examples/bulk-writes.ts#models{ts}

## Large inserts with `unnest` <Ext /> {#unnest}

`bulkCreate` sends one bound parameter per cell, and PostgreSQL accepts at most 65 535 parameters per statement. `bulkCreate(rows, { unnest: true })` sends one array parameter per column instead (`INSERT … SELECT * FROM unnest($1::integer[], $2::text[])`), so one statement can insert hundreds of thousands of rows:

<<< @/examples/bulk-writes.ts#unnest{ts}

Every row must provide every column (there is no per-row `DEFAULT`), and `ARRAY` columns and the conflict options (`ignoreDuplicates`, `updateOnDuplicate`, `onConflict`) are not supported with `unnest`; those calls throw. Values, hooks, validation and returned instances behave as for the default path. For millions of rows prefer [`copyFrom`](#copy).

## `UPDATE ... FROM` <Ext />

The `from` option of `Model.update` joins other relations, keyed by alias. Reference their columns with `col('alias.attr')` in `where` and with `literal` or `col` in the new values:

<<< @/examples/bulk-writes.ts#update-from{ts}

A `from` value can be a model, a subquery from `Model.subquery()`, or a table / CTE name as a string.

## Subquery values and a named target <Ext /> {#update-subquery}

A value of `Model.update` can be a subquery from `Model.subquery()` or `sequelize.subquery()`. It is written as `SET "column" = (SELECT …)`, its values are bound with the rest of the statement, and plain values and subqueries can be mixed.

`as` names the updated table (`UPDATE "Jobs" AS "t"`), so that the subquery, `where` (also inside `exists()` / `notExists()`) and the new values can refer to the row being updated with `col('t.attr')`. Without `as` the table has an alias only when `from` is used (the model name). `as` cannot be combined with `individualHooks`.

<<< @/examples/bulk-writes.ts#update-subquery{ts}

### `CASE` and other expressions as values <Ext /> {#update-expressions}

A value of `Model.update` may be any expression: `caseWhen()`, `operation()`, `cast()`, `fn()`, `col()` or a subquery; the types accept them.

<<< @/examples/arrays-arithmetic.ts#update-case{ts}

PostgreSQL checks the shape of the subquery: more than one column or more than one row rejects the statement with a `DatabaseError`, and no row stores `NULL` (hence the `coalesce`). A subquery of the same model is aliased with the model name, so give the target a different alias.

## `DELETE ... USING` <Ext />

`Model.destroy` takes `using` with the same shape:

<<< @/examples/bulk-writes.ts#destroy-using{ts}

## `INSERT ... SELECT` <Ext /> {#insert-select}

`Model.insertFrom(subquery, { columns })` inserts the rows a subquery produces, without a round trip through Node.js. `columns` lists the target attributes in the order of the subquery columns:

<<< @/examples/bulk-writes.ts#insert-from{ts}

It returns the written rows as instances (with `wasInserted`) and accepts [`onConflict`](./upserts#onconflict), so it can upsert from another table. Fill `NOT NULL` timestamps in the subquery, e.g. `attributes: ['sku', [literal('now()'), 'createdAt']]`.

### From arrays, `VALUES` or another relation <Ext /> {#insert-from-relation}

`Model.subquery({ source })` can read from `unnest(...)` or another set-returning function, `VALUES` rows or `JSON_TABLE` instead of the model table. `columns` of the source are named like the attributes:

<<< @/examples/bulk-writes.ts#insert-unnest{ts}

## Writes without hooks or `updatedAt` <Ext /> {#without-hooks}

Pass `hooks: false` to skip hooks and `silent: true` to leave `updatedAt` as it is. `returning` keeps working.

<<< @/examples/bulk-writes.ts#without-hooks{ts}

| Write                                                        | No hooks       | `updatedAt`                                                                      |
| ------------------------------------------------------------ | -------------- | -------------------------------------------------------------------------------- |
| `update` (also with `from`)                                  | `hooks: false` | `silent: true` keeps it                                                          |
| `upsert`; `insert`, `create`, `bulkCreate` with `onConflict` | `hooks: false` | `silent: true` keeps it on existing rows; new rows get it                        |
| `insertFrom`                                                 | runs none      | `silent: true` keeps it on existing rows; new rows get only the listed `columns` |
| `bulkCreate` with `updateOnDuplicate`                        | `hooks: false` | changes only the listed attributes when `silent: true`                           |
| `destroy`                                                    | `hooks: false` | not written, also by a paranoid soft delete                                      |
| `updateStatement`, `deleteStatement`, `insertStatement`      | run none       | `updateStatement` takes `silent: true`                                           |

Do not combine `hooks: false` with `individualHooks: true`: the per-row hooks of `individualHooks` still run, as in v6.

## `MERGE` <Ext />

`Model.merge` runs `MERGE INTO ... USING ...` (PostgreSQL 15+): one statement that updates, deletes or inserts depending on whether each source row matches a target row. The source is an array of plain objects (sent as a `VALUES` list with bound parameters) or a subquery:

<<< @/examples/bulk-writes.ts#merge{ts}

- `on` is the join condition; the source alias is `source` unless you pass `as`.
- `whenMatched` and `whenNotMatched` take one action or an array, evaluated in order. Each action may have a `where` condition.
- Matched actions: `{ update: {...} }`, `{ delete: true }` or `{ nothing: true }`. Not-matched actions: `{ insert: true }` (copy same-named source columns), `{ insert: {...} }` or `{ nothing: true }`.
- Timestamps are set automatically. Hooks and validation do not run.
- The result is `{ rowCount, rows }`; `rows` is filled only with `returning: true`.

With a subquery source and an explicit insert map:

<<< @/examples/bulk-writes.ts#merge-subquery{ts}

### `RETURNING` and `NOT MATCHED BY SOURCE` (PostgreSQL 17+) <Ext />

On PostgreSQL 17, `returning: true` returns each written row with the action taken, and `whenNotMatchedBySource` handles target rows that have no source row — for example to retire items missing from a full import:

<<< @/examples/merge-returning.ts#merge-returning{ts}

On older servers these options throw before any SQL runs. With `returningOld: true` (PostgreSQL 18), each instance also has [`oldValues`](./upserts#old-values-with-returningold-postgresql-18).

## COPY <Ext /> {#copy}

`COPY` is the fastest way to move many rows in or out of PostgreSQL.

### Import with `copyFrom` <Ext />

`Model.copyFrom(rows, options)` streams rows with `COPY ... FROM STDIN`. `rows` can be an array, an iterable or an async iterable, so you can pipe a file parser or another database cursor through it without holding everything in memory:

<<< @/examples/copy.ts#source{ts}

<<< @/examples/copy.ts#copy-from{ts}

- `columns` lists the attributes to copy. It defaults to the keys of the first row of an array and is required for iterables.
- Values are serialized like in `create` (JSON, arrays, dates); escaping is handled for you.
- `createdAt` / `updatedAt` are filled when the model has timestamps.
- No hooks, validation or defaults defined in Node.js run, and missing values are `NULL` (column defaults of the table do not apply to listed columns). The result is the number of copied rows.
- With `transaction`, the copy is rolled back together with the transaction.

### Export with `copyTo` <Ext />

`Model.copyTo(options)` runs `COPY (SELECT ...) TO STDOUT` and returns an async iterator of `Buffer` chunks. It takes the find options (`attributes`, `where`, `order`, `include`, scopes, `with`) and the output format:

<<< @/examples/copy.ts#copy-to{ts}

| Option       | Description                                  |
| ------------ | -------------------------------------------- |
| `format`     | `'text'` (default), `'csv'` or `'binary'`    |
| `header`     | Header line with column names (text and CSV) |
| `delimiter`  | Single-character field delimiter             |
| `nullString` | Text written for `NULL`                      |
| `quote`      | Single-character quote (CSV)                 |

Write the chunks straight to an HTTP response or a file stream. Stopping the iteration early is safe: the rest of the output is drained before the connection returns to the pool. Because `COPY` cannot take parameters, values of the query are inlined as escaped literals.

## API reference

- [`Model`](/api/classes/Model) — `update`, `destroy`, `insertFrom`, `merge`, `copyFrom`, `copyTo`
- [`UpdateOptions`](/api/type-aliases/UpdateOptions), [`DestroyOptions`](/api/type-aliases/DestroyOptions), [`JoinSources`](/api/type-aliases/JoinSources)
- [`MergeOptions`](/api/interfaces/MergeOptions), [`MergeResult`](/api/type-aliases/MergeResult)
- [`CopyFromOptions`](/api/type-aliases/CopyFromOptions), [`CopyToOptions`](/api/type-aliases/CopyToOptions)
