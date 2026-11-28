import type { PoolConfig } from 'pg';
import type { HooksOption } from '../hooks/hooks.ts';
import type { RetryOptions } from './retry.ts';

/**
 * Function receiving executed SQL, like in Sequelize v6. Finders and deletes have the values inlined as
 * literals, so the text can be run as it is; row writes and queries with `bind` show their placeholders
 * (`logQueryParameters` appends the values). The statement sent to PostgreSQL keeps its bound parameters.
 *
 * With `benchmark: true` the second argument is the duration in ms; otherwise it is an object
 * `{ bind, parameterizedSql }` (v6 passes its query options there, whose typings declare the parameter
 * as `timing?: number`): `bind` holds the bound values and `parameterizedSql` the statement as it was
 * sent (`$1`, `$2`, ...), without the `Executing (...)` prefix. `parameterizedSql` is a postgrelize
 * extension.
 */
export type LoggingFunction = (sql: string, timing?: number) => void;

/**
 * Connection pool settings (Sequelize v6 `PoolOptions`), given as the `pool` option of {@link SequelizeOptions}.
 *
 * @example
 * ```ts
 * const pool: PoolOptions = { max: 10, idle: 10_000, acquire: 30_000 };
 * const db = new Sequelize('postgres://user:pass@localhost:5432/app', { pool });
 * ```
 */
export type PoolOptions = Readonly<{
  /** Maximum number of connections. Default 5. */
  max?: number;
  /** Minimum number of connections. Accepted for compatibility; `pg` does not keep idle minimums. */
  min?: number;
  /** Milliseconds a connection may be idle before release. Default 10000. */
  idle?: number;
  /** Milliseconds to wait for a connection before throwing `ConnectionAcquireTimeoutError`. Default 60000. */
  acquire?: number;
  /** Accepted for compatibility; eviction is handled by `idle`. */
  evict?: number;
  /** Maximum times a connection may be used before it is replaced (`pg` `maxUses`). */
  maxUses?: number;
}>;

/**
 * Named prepared statement cache settings, given as the `statementCache` option of {@link SequelizeOptions}. PostgreSQL extension.
 *
 * @postgrelize
 * @example
 * ```ts
 * const db = new Sequelize('postgres://user:pass@localhost:5432/app', { statementCache: { max: 50 } });
 * ```
 */
export type StatementCacheOptions = Readonly<{
  /** Maximum named statements per connection. Default 100. Further statements run unnamed. */
  max?: number;
}>;

/** Defaults applied to every model defined through this instance (Sequelize v6 `define` option). */
export type ModelDefaults = Readonly<{
  /** Add `createdAt` / `updatedAt`. Default true. */
  timestamps?: boolean;
  /** Use snake_case column names for attributes and the table name. */
  underscored?: boolean;
  /** Use the model name as table name without pluralization. */
  freezeTableName?: boolean;
  /** PostgreSQL schema of the tables. */
  schema?: string;
  /** Soft-delete rows (`deletedAt`) instead of deleting them. */
  paranoid?: boolean;
  /** Hooks added to every model; a model hook of the same name replaces the one given here. */
  hooks?: HooksOption;
}>;

/** Connection settings of one replication member. */
export type ReplicationMember = Readonly<{
  /** Host. */
  host?: string;
  /** Port. */
  port?: number;
  /** User name. */
  username?: string;
  /** Password. */
  password?: string;
  /** Database name. */
  database?: string;
}>;

/**
 * The `replication` option: readers receive SELECTs outside transactions, the writer everything else.
 *
 * Members inherit missing connection settings from the top-level options. See {@link ReplicationMember}.
 *
 * @example
 * ```ts
 * const replication: ReplicationOptions = {
 *   read: [{ host: 'replica-1.internal' }, { host: 'replica-2.internal' }],
 *   write: { host: 'primary.internal' },
 * };
 * const db = new Sequelize('app', 'user', 'pass', { dialect: 'postgres', replication });
 * ```
 */
export type ReplicationOptions = Readonly<{
  /** Reader(s). */
  read: ReplicationMember | readonly ReplicationMember[];
  /** Writer; defaults to the top-level connection settings. */
  write?: ReplicationMember;
}>;

/**
 * Options of the {@link Sequelize} constructor (PostgreSQL subset of Sequelize v6 `Options`).
 *
 * All fields are optional; values given in a connection URL are overridden by these fields.
 *
 * @example
 * ```ts
 * const options: SequelizeOptions = {
 *   dialect: 'postgres',
 *   host: 'localhost',
 *   port: 5432,
 *   pool: { max: 10 },
 *   logging: false,
 *   define: { underscored: true },
 * };
 * const db = new Sequelize('app', 'user', 'pass', options);
 * ```
 */
export type SequelizeOptions = Readonly<{
  /** Must be `'postgres'` when given. */
  dialect?: 'postgres';
  /** Database name. */
  database?: string;
  /** User name. */
  username?: string;
  /** Password. */
  password?: string;
  /** Host. Default `'localhost'`. */
  host?: string;
  /** Port. Default 5432. */
  port?: number;
  /** SSL settings passed to `pg`. */
  ssl?: PoolConfig['ssl'];
  /** Extra options passed to the `pg` pool/client as is. */
  dialectOptions?: Readonly<
    Omit<PoolConfig, 'types'> & {
      /** Apply the `searchPath` option of the instance and of queries (Sequelize v6). */
      prependSearchPath?: boolean;
      /** Like the `clientMinMessages` option, which it replaces when given. */
      clientMinMessages?: string | false;
    }
  >;
  /**
   * `search_path` of queries without their own `searchPath` (Sequelize v6), applied only with
   * `dialectOptions.prependSearchPath`.
   * @defaultValue 'DEFAULT'
   */
  searchPath?: string;
  /**
   * Accepted for Sequelize v6 type compatibility; postgrelize ignores it and always loads `pg`.
   * @defaultValue undefined
   */
  dialectModule?: object;
  /** Pool settings. */
  pool?: PoolOptions;
  /** SQL logger, or `false` to disable. Default `console.log`. */
  logging?: LoggingFunction | false;
  /** Pass query duration to the logger. */
  benchmark?: boolean;
  /**
   * Append the bound values to logged statements that show placeholders: writes of rows and
   * statements with `bind` (Sequelize v6). The values may be sensitive.
   * @defaultValue false
   */
  logQueryParameters?: boolean;
  /**
   * `client_min_messages` of the sessions (Sequelize v6): a PostgreSQL message level, or `false` /
   * `'ignore'` for the server default.
   * @defaultValue 'warning'
   */
  clientMinMessages?: string | false;
  /** Session time zone. Default `'+00:00'`. */
  timezone?: string;
  /** Defaults for all models. */
  define?: ModelDefaults;
  /**
   * Check that every value bound for a model attribute fits its data type before the statement
   * runs (a string for `INTEGER`, an unknown `ENUM` label), and reject it with `ValidationError`.
   * @defaultValue false
   */
  typeValidation?: boolean;
  /** Read replicas and writer (Sequelize v6 `replication`); entries inherit missing connection settings. */
  replication?: ReplicationOptions;
  /** Sequelize-level hooks run for every model (and `beforeConnect`). */
  hooks?: HooksOption;
  /**
   * Shorten the aliases of included columns (`Posts.Comments.title` becomes `_0`) and of table aliases
   * of 64 or more characters, as in Sequelize v6, so deep includes stay within PostgreSQL's 63-byte
   * identifier limit. Without it PostgreSQL truncates longer aliases and columns can collide.
   * Default `false`.
   */
  minifyAliases?: boolean;
  /**
   * Retries failed queries and transaction starts (Sequelize v6 `retry`, backed by the same rules as
   * `retry-as-promised`). Applies to connection acquisition and query execution of `query`, finders
   * and writes, and to acquiring the connection and `BEGIN` of a transaction; never to a statement
   * inside an open transaction (PostgreSQL aborts it) or to COPY. A per-query or per-transaction
   * `retry` option is merged over it. Off by default.
   */
  retry?: RetryOptions;
  /**
   * IN lists longer than this compile to `= ANY($n)`. Default 100. PostgreSQL extension.
   * @postgrelize
   */
  inAsAnyThreshold?: number;
  /**
   * Opt-in named prepared statements (PostgreSQL extension): repeated SELECT / INSERT / UPDATE / DELETE texts are
   * parsed and planned once per connection. `true` uses the default bound of 100 statements per connection.
   * Off by default; not for PgBouncer in transaction pooling mode; pair with a bounded `pool.max`.
   * @postgrelize
   */
  statementCache?: boolean | StatementCacheOptions;
}>;

/** Connection settings exposed as `sequelize.config` (Sequelize v6 shape). */
export type ConnectionConfig = Readonly<{
  /** Database name. */
  database: string | undefined;
  /** User name. */
  username: string | undefined;
  /** Password. */
  password: string | undefined;
  /** Host. */
  host: string;
  /** Port. */
  port: number;
  /** The `dialectOptions` option, as given. */
  dialectOptions?: SequelizeOptions['dialectOptions'];
}>;
