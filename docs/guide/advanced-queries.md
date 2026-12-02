# Advanced queries

::: tip postgrelize extensions
Sections marked <Ext /> describe options, methods and statements that Sequelize v6 does not have. Everything else here behaves as in v6. All extensions are listed on the [extensions page](/extensions/).
:::

In Sequelize v6, subqueries, CTEs and window functions need `literal()` SQL strings. postgrelize builds them from the same find options you already use, with bound parameters and quoted identifiers, and returns model instances where that makes sense.

The examples use `User` (`name`), `Post` (`title`, `rank`, `published`, `UserId`; `User.hasMany(Post)`) and `Category` (`name`, `parentId`), a tree.

## Subqueries <Ext />

`Model.subquery(findOptions)` builds a `SELECT` that can be embedded in another query instead of running it. It accepts the find options (`attributes`, `where`, `order`, `limit`, `include`, scopes) plus `as` for the table alias, which defaults to the model name. The default scope and the paranoid filter apply.

Use it with `Op.in` / `Op.notIn`, as a scalar value in `attributes`, as a `from` / `using` source, and as the source of [`insertFrom`](./bulk-writes#insert-select) and [`merge`](./bulk-writes#merge):

<<< @/examples/advanced-queries.ts#subquery{ts}

A subquery can reference the outer query with `col('User.id')` (a correlated subquery). Its parameters are numbered together with the outer statement.

## `EXISTS` <Ext />

`exists(subquery)` and `notExists(subquery)` produce `EXISTS (...)` conditions. Use them as the `where` value or inside `Op.and` / `Op.or`:

<<< @/examples/advanced-queries.ts#exists{ts}

## `DISTINCT ON` <Ext />

`distinctOn` keeps the first row of each group, as defined by `order`. It is the idiomatic PostgreSQL way to get "the latest / best row per key":

<<< @/examples/advanced-queries.ts#distinct-on{ts}

As PostgreSQL requires, the `order` must start with the `distinctOn` expressions.

## `SELECT DISTINCT` <Ext />

`selectDistinct: true` on finders and `Model.subquery` removes duplicate result rows, for example of a join through `from` or `include`:

<<< @/examples/case-distinct.ts#select-distinct{ts}

- It is not the v6 option `distinct`, which belongs to `count` and `findAndCountAll` and keeps its meaning.
- PostgreSQL only allows `ORDER BY` expressions that are in the select list. Order an expression with bound values by its alias (`order: [[col('rank'), 'ASC']]`); the same applies to `group`.
- Includes select the primary keys of the included models, so rows stay distinct per joined row unless the include has `attributes: []`.
- `count` and `findAndCountAll` do not apply it: use `count({ distinct: true, col })`.

## `CASE` <Ext />

`caseWhen().when(condition, value).else(value)` builds a searched `CASE` expression for `attributes`, `where`, `order`, `group` and `having`. A condition is anything `where` accepts. Without `else` the result is `NULL`.

<<< @/examples/case-distinct.ts#case{ts}

Values are bound parameters. Numbers, bigints, booleans and dates are cast, so `10` sorts after `2`; strings take the type PostgreSQL infers.

`order` takes any expression with a direction, without `literal()`:

<<< @/examples/case-distinct.ts#computed-order{ts}

## Window functions <Ext />

`over(fn, { partitionBy, orderBy })` adds an `OVER (...)` clause to a function call. Use it in `attributes` (and, through a subquery or CTE, in filters):

<<< @/examples/advanced-queries.ts#window{ts}

`orderBy` uses the same format and the same direction allow-list as `order`.

## Aggregate `FILTER` <Ext />

`filter(aggregate, where)` writes `aggregate FILTER (WHERE …)`, so one query can count or sum different subsets of the rows. Use it in `attributes`, `having`, `order` and `where(...)`; wrap it in `over()` for a window aggregate. Supported by every PostgreSQL version postgrelize supports.

The condition is an ordinary `where`: attribute names resolve to the queried model, values are bound, `Op.*`, `col()` and `exists()` work. Write `COUNT(*)` as `fn('count', col('*'))` and `COUNT(DISTINCT x)` as `fn('count', fn('distinct', col('x')))`. `count` and integer `sum` are `bigint`, which reads back as a string.

<<< @/examples/advanced-queries.ts#filter{ts}

## Ordered aggregates and array slices <Ext />

`arrayAgg`, `stringAgg` and `jsonbAgg` take `{ distinct, orderBy }`, which are written inside the call: `array_agg(DISTINCT x ORDER BY y DESC NULLS LAST)`. `arraySlice(expr, from, to)` adds `(...)[from:to]`. Strings are attribute names (mapped to columns); pass `col`, `fn` or `literal` for anything else. `orderBy` uses the same format and direction allow-list as `order`, and the `stringAgg` separator is written as an escaped literal. With `distinct`, PostgreSQL requires every `orderBy` expression to be an argument of the call.

<<< @/examples/aggregates.ts#ordered{ts}

`filter()` accepts these expressions too (`filter(arrayAgg('id'), where)`), and a filtered one keeps its value type and can be sliced.

Finders do not derive row types from `attributes` (as in v6). Each expression carries the type of its value, read with `ExpressionResult<typeof expr>`; the element type is the one you declare (`arrayAgg<number>`) and is not checked against the database. The driver returns `bigint` and `numeric` array elements as strings, and arrays of enum types as one string.

`jsonbObjectAgg(key, value)` and `jsonObjectAgg(key, value)` build one object from the rows, with the same options. They return `NULL` for no rows, so wrap them in `fn('coalesce', …, cast('{}', 'jsonb'))` for an empty object. PostgreSQL rejects a `NULL` key; of duplicate keys `jsonb` keeps the last.

<<< @/examples/aggregates.ts#object{ts}

## Ordered-set aggregates (`WITHIN GROUP`) <Ext />

`percentileCont(fraction, orderBy)` is `percentile_cont(fraction) WITHIN GROUP (ORDER BY …)`: the continuous percentile, interpolated between values (the median for `0.5`). `percentileDisc(fraction, orderBy)` returns the first value that reaches the fraction, so the result is always one of the values. `mode(orderBy)` is the most frequent value. Each takes `{ desc: true }` to sort the values in descending order. The fraction is a bound parameter cast to `double precision`; PostgreSQL rejects one outside 0..1. `orderBy` is an attribute name or an expression such as `col('c.businessHours')`. They compose with `filter()`, `cast()`, `group` (also grouping sets) and `sequelize.select`, and return `NULL` when no row is aggregated. Supported by every PostgreSQL version postgrelize supports.

<<< @/examples/aggregates.ts#ordered-set{ts}

## `ROLLUP`, `CUBE` and `GROUPING SETS` <Ext />

`rollup(items)`, `cube(items)` and `groupingSets(sets)` are `group` items, and `grouping(...items)` is the `GROUPING()` function for `attributes`, `having` and `order`. Each takes plain arrays, so the list can be built at run time. A nested list is one parenthesized group; `[]` in `groupingSets` is the grand total. An empty list of items or sets throws. They work in finders and `Model.subquery()`.

<<< @/examples/aggregates.ts#grouping-sets{ts}

## Row comparison and keyset pagination <Ext />

`tuple(...)` builds a row value `(a, b)`. Combined with `where(left, operator, right)`, it expresses keyset ("seek") pagination, which stays fast on deep pages where `OFFSET` does not:

<<< @/examples/advanced-queries.ts#keyset{ts}

`Op.isDistinctFrom` and `Op.isNotDistinctFrom` also compare rows, treating `NULL` as a value:

<<< @/examples/case-distinct.ts#row-distinct{ts}

Back the comparison with an index on the same columns in the same order, e.g. `indexes: [{ fields: ['rank', 'id'] }]`.

## Common table expressions <Ext />

The `with` option adds `WITH` clauses to `findAll`, `findOne`, `count`, aggregates and `copyTo`. Each CTE is a subquery, or `{ query, recursive?, unionAll?, materialized? }`.

`source` reads the model rows from a CTE instead of the table, and the result is still model instances. A recursive CTE walks a tree in one query:

<<< @/examples/advanced-queries.ts#recursive-cte{ts}

- `recursive` makes the clause `WITH RECURSIVE` and is joined to `query` with `UNION ALL` (`unionAll: false` for `UNION`).
- Inside the recursive part, `from: { tree: 'tree' }` adds the CTE as an extra relation, so `col('tree.id')` can reference it.
- `materialized: true` / `false` adds `MATERIALIZED` / `NOT MATERIALIZED`.

A recursive part can follow an array column:

<<< @/examples/case-distinct.ts#array-walk{ts}

A CTE is also a join target (`from: { alias: '<cte name>' }`, an inner join through `where`) and a source for `exists()` (`Model.subquery({ source: '<cte name>', as: 'alias', ... })`).

CTEs can also be used as filters:

<<< @/examples/advanced-queries.ts#cte{ts}

### `SEARCH` and `CYCLE` <Ext />

A recursive CTE definition accepts `search` and `cycle`:

- `search: { by, mode?, set }` adds a column `set` that orders the rows depth first (`mode: 'depth'`, the default) or breadth first (`'breadth'`) by the `by` columns. Order the result by it.
- `cycle: { columns, set, using }` adds a boolean column `set` that is true on the row that revisits the same `columns`, and an array column `using` with the path. The recursion stops at such a row, so cyclic data cannot loop forever.

Both need `recursive`. The added columns are not model attributes: select them with `[col('walk'), 'walk']` (or read `raw` rows).

<<< @/examples/advanced-queries.ts#cte-search{ts}

<<< @/examples/advanced-queries.ts#cte-cycle{ts}

### Data-modifying CTEs <Ext />

`Model.updateStatement(values, { where, returning })`, `Model.deleteStatement({ where, returning })` and `Model.insertStatement(rows, { returning })` build a statement for the `with` option. The statement runs as part of the finder's query. With `returning: true`, read its rows through `source: '<cte name>'`, or filter with them. No hooks or validation run; `updatedAt` is set (not with `silent: true`), defaults and timestamps are filled for inserts, and `deleteStatement` is a real delete, also for paranoid models.

<<< @/examples/advanced-queries.ts#data-modifying-cte{ts}

- The query is sent to the writer, never to a read replica.
- A data-modifying statement cannot be `recursive`, and cannot be the main statement of a finder: only the CTE body is supported (for example, there is no `INSERT … SELECT FROM cte`).
- All CTEs of one statement see the same snapshot: the main query does not see the changes of a data-modifying CTE in the tables, only in its `RETURNING` rows.

## Set operations <Ext />

`Subquery` has `union()`, `intersect()` and `except()` (pass `{ all: true }` for the `ALL` forms). The result is another subquery, so it works wherever a subquery does: in `Op.in`, in `with`, as a source of `insertFrom` or `merge`. Both sides must select the same columns.

<<< @/examples/advanced-queries.ts#set-operations{ts}

`source` also accepts a subquery: the finder then reads model rows from `(… UNION …) AS "User"`, and its own `order`, `limit` and `offset` apply to the combined result. Select all attributes in the operands for that (no `attributes` option), because the finder selects every attribute of the model.

`source` takes a relation too: `{ function, args, columns }`, `{ values }` or `{ jsonTable }`, aliased with the model name (see [inserting from arrays](./bulk-writes#insert-from-relation)). A paranoid model needs `paranoid: false` when the relation has no `deletedAt`.

## `FETCH FIRST … WITH TIES` <Ext />

`withTies: true` with `limit` and `order` returns the first `limit` rows plus every row that ties with the last one on the `order` columns (`FETCH FIRST $1 ROWS WITH TIES`). PostgreSQL rejects it without `ORDER BY`; postgrelize throws `withTies requires a limit` when `limit` is missing.

<<< @/examples/advanced-queries.ts#with-ties{ts}

## Extra relations with `from` <Ext />

`from` on finders adds relations to the `FROM` clause, keyed by alias, without an association. Correlate them in `where`:

```ts
const parents = await Category.findAll({
  attributes: ['name', [fn('count', col('child.id')), 'children']],
  from: { child: Category },
  where: { id: col('child.parentId') },
  group: ['Category.id', 'Category.name'],
  raw: true,
});
```

### VALUES, set-returning functions and `JSON_TABLE` <Ext />

A `from` entry can also be an object that produces rows. Every value is a bound parameter; names are quoted identifiers.

| Entry                                                   | SQL                                                                                    |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `{ values: { columns, rows } }`                         | `(VALUES (…), …) AS "alias"("col", …)`                                                 |
| `{ function, args?, columns?, ordinality? }`            | `fn(args) [WITH ORDINALITY] AS "alias"("col", …)`; `ordinality` names the extra column |
| `{ lateral: subquery }`                                 | `LATERAL (subquery) AS "alias"`                                                        |
| `{ model, sample }`                                     | the model table with `TABLESAMPLE`                                                     |
| `{ jsonTable: { doc, path, columns } }` (PostgreSQL 17) | `JSON_TABLE(doc, path COLUMNS (…)) AS "alias"`                                         |

<<< @/examples/advanced-queries.ts#from-sources{ts}

PostgreSQL cannot always infer the type of a bound parameter in a function call or `VALUES` cell (`generate_series($1, $2)` is ambiguous). Wrap such values in `cast(value, 'integer')`.

`JSON_TABLE` turns a JSON document, given as a value or an expression such as `col('Order.data')`, into rows. The `path` and each column `path` are jsonpath strings, which PostgreSQL only accepts as constants, so they are rendered as escaped string literals. Column `type` is checked against the same list as `'attr::type'` casts. It needs PostgreSQL 17; older servers reject the query. Nested paths (`NESTED PATH`) are not supported.

<<< @/examples/json-table.ts#json-table{ts}

## `LATERAL` joins and top-N per parent <Ext />

A `LATERAL` subquery may reference relations that come before it in `FROM`, so it runs once per row. Use it for "latest N per parent" queries. A lateral entry in `from` behaves like an inner join: rows without a match disappear.

For includes, `lateral: true` on a `separate` include with `limit` makes the database return only the first `limit` rows per parent (`unnest(keys)` joined with a `LATERAL` subquery), instead of loading every child and trimming in memory. `order` applies per parent. It cannot have nested includes.

<<< @/examples/advanced-queries.ts#lateral{ts}

## Queries without a model, and `joins` <Ext />

`sequelize.select(options)` runs a SELECT whose `FROM` is not a model, and `sequelize.subquery(options)` embeds the same SELECT in `exists()`, `Op.in`, `insertFrom`, `from`, `joins` or `with`. `from` takes the entries listed above; the first is the main source and the others are comma-joined. Rows are plain objects, and no scope, paranoid filter or hook applies.

Column names are written as in the database: `'alias.column'` in `attributes`, `order` and `group`, `col('alias.column')` anywhere an expression fits. In `where`, use `'$alias.column$'` or `where(col('alias.column'), …)`; a bare `'a.b'` key is a JSON path, as in finders.

<<< @/examples/source-queries.ts#main-source{ts}

### `SELECT` without `FROM` <Ext /> {#select-without-from}

`from` is optional: `sequelize.select({ attributes: [...] })` is a `SELECT` with no `FROM`, a constant row (`SELECT 1`, `SELECT now()`), and `sequelize.subquery` the same as an expression. It needs `attributes` and cannot be combined with `joins`; an empty `from` object still throws.

<<< @/examples/arrays-arithmetic.ts#no-from{ts}

`joins: { alias: { source, type, on } }` works on `select`, `subquery`, `findAll`, `findOne` and `count`. `type` is `'inner'` (default) or `'left'`; without `on` the join is `ON true`. A `{ lateral: subquery }` source gives `JOIN LATERAL`, and the subquery may reference the outer alias.

<<< @/examples/source-queries.ts#joins{ts}

A set-returning function can reference columns to its left. Name its output with `columns`: without it the column of `jsonb_array_elements` is called `value`, not the alias. `jsonb_each` has two columns, `key` and `value`.

<<< @/examples/source-queries.ts#jsonb{ts}

<<< @/examples/source-queries.ts#insert-from{ts}

- `joins` cannot be combined with a joined `include`; `separate` includes work.
- `on` can reference the main source and earlier joins, not comma-joined `from` entries.

## `TABLESAMPLE` <Ext />

`sample: { method, percent, seed? }` on `findAll` and `count` reads a random part of the table: `BERNOULLI` samples row by row, `SYSTEM` block by block (faster, clustered). `percent` is from 0 to 100; the same `seed` gives the same sample while the data is unchanged (`REPEATABLE`). The same option works on a `from` entry: `{ model, sample }`.

<<< @/examples/advanced-queries.ts#tablesample{ts}

## Server-side cursors with `findEach` <Ext />

`Model.findEach(findOptions, { batchSize })` streams rows with a server-side cursor (`DECLARE ... CURSOR` and `FETCH n`), so a large result is never loaded at once:

<<< @/examples/advanced-queries.ts#find-each{ts}

- The cursor needs a transaction. Pass `transaction`, or `findEach` opens one and commits it when the iteration ends.
- Leaving the loop early (`break`, `return`, an exception) closes the cursor.
- `batchSize` defaults to 100. Includes must be `separate: true`; they are loaded with one extra query per batch. Joined includes are rejected.

For exporting rows as text, [`copyTo`](./bulk-writes#export-with-copyto) is faster still.

## API reference

- [`Model`](/api/classes/Model) — `subquery`, `findEach`
- [`exists`](/api/functions/exists), [`filter`](/api/functions/filter), [`notExists`](/api/functions/notExists), [`caseWhen`](/api/functions/caseWhen), [`over`](/api/functions/over), [`tuple`](/api/functions/tuple), [`where`](/api/variables/where)
- [`CteDefinition`](/api/type-aliases/CteDefinition), [`CteFindOptions`](/api/type-aliases/CteFindOptions), [`WindowOptions`](/api/type-aliases/WindowOptions)
