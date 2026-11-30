import type { ConnectionManager, ExecuteOptions } from '../connection/connection-manager.ts';
import { Fn } from '../expressions/call-expressions.ts';

/**
 * Advisory lock key: a 64-bit integer, a string hashed by PostgreSQL with `hashtextextended(key, 0)`,
 * or a {@link hashtext} / {@link hashtextextended} call of a string.
 */
export type AdvisoryLockKey = number | bigint | string | Fn;

/**
 * Options of the advisory lock methods of {@link Transaction}.
 *
 * @example
 * ```ts
 * const options: AdvisoryLockOptions = { shared: true, session: true };
 * ```
 */
export type AdvisoryLockOptions = Readonly<{
  /**
   * Take (or release) a shared lock; shared holders do not block each other.
   * @defaultValue false
   */
  shared?: boolean;
  /**
   * Session-level lock (`pg_advisory_lock`) instead of a transaction-level one: it survives a
   * savepoint rollback and can be released early with `advisoryUnlock`. postgrelize releases what is
   * still held when the outermost transaction ends, before the connection returns to the pool.
   * PostgreSQL extension.
   * @defaultValue false
   * @postgrelize
   */
  session?: boolean;
}>;

/** @internal Arguments of the lock methods: one key, or two `int4` keys, then the options. */
export type AdvisoryLockArgs = readonly [
  key: AdvisoryLockKey,
  second?: number | Fn | AdvisoryLockOptions,
  third?: AdvisoryLockOptions,
];

type LockCall = Readonly<{
  params: string;
  values: readonly string[];
  options: AdvisoryLockOptions;
}>;

const INT4_LIMIT = 2 ** 31;

// Adds a bound value and returns its placeholder.
const bind = (values: string[], value: string): string => `$${values.push(value)}`;

/** Advisory locks taken on the connection of one transaction. */
export class AdvisoryLocks {
  readonly #connections: ConnectionManager;
  readonly #executeOptions: () => ExecuteOptions;

  /**
   * @param connections - Connection manager running the lock statements.
   * @param executeOptions - Execute options bound to the owning transaction.
   */
  constructor(connections: ConnectionManager, executeOptions: () => ExecuteOptions) {
    this.#connections = connections;
    this.#executeOptions = executeOptions;
  }

  /**
   * Waits for and takes the lock.
   *
   * @param args - Key or key pair, then options.
   * @returns Resolves when the lock is held.
   * @throws TypeError when a key of a pair is not an `int4`.
   */
  async lock(args: AdvisoryLockArgs): Promise<void> {
    const call = AdvisoryLocks.#parse(args);
    const scope = call.options.session === true ? '' : 'xact_';
    await this.#run(`pg_advisory_${scope}lock`, call, 'lock');
  }

  /**
   * Tries to take the lock without waiting.
   *
   * @param args - Key or key pair, then options.
   * @returns True when the lock was acquired.
   * @throws TypeError when a key of a pair is not an `int4`.
   */
  async tryLock(args: AdvisoryLockArgs): Promise<boolean> {
    const call = AdvisoryLocks.#parse(args);
    const scope = call.options.session === true ? '' : 'xact_';
    return (await this.#run(`pg_try_advisory_${scope}lock`, call, 'locked')) === true;
  }

  /**
   * Releases one hold of a session-level lock.
   *
   * @param args - Key or key pair, then options.
   * @returns False when this session did not hold the lock.
   * @throws TypeError when a key of a pair is not an `int4`.
   */
  async unlock(args: AdvisoryLockArgs): Promise<boolean> {
    const call = AdvisoryLocks.#parse(args);
    return (await this.#run('pg_advisory_unlock', call, 'unlocked')) === true;
  }

  /**
   * Releases every session-level lock of the connection.
   *
   * @returns Resolves when released.
   */
  async unlockAll(): Promise<void> {
    await this.#connections.execute(
      { text: 'SELECT pg_advisory_unlock_all()', values: [] },
      this.#executeOptions(),
    );
  }

  async #run(name: string, call: LockCall, alias: string): Promise<unknown> {
    const fn = call.options.shared === true ? `${name}_shared` : name;
    const result = await this.#connections.execute(
      { text: `SELECT ${fn}(${call.params}) AS "${alias}"`, values: [...call.values] },
      this.#executeOptions(),
    );
    return result.rows[0]?.[alias];
  }

  static #parse([key, second, third]: AdvisoryLockArgs): LockCall {
    const values: string[] = [];
    if (
      second === undefined ||
      (typeof second === 'object' && second !== null && !(second instanceof Fn))
    ) {
      return { params: AdvisoryLocks.#single(key, values), values, options: second ?? {} };
    }
    const first = AdvisoryLocks.#pairKey(key, values);
    return {
      params: `${first}, ${AdvisoryLocks.#pairKey(second, values)}`,
      values,
      options: third ?? {},
    };
  }

  static #single(key: AdvisoryLockKey, values: string[]): string {
    if (key instanceof Fn) {
      return AdvisoryLocks.#hash(key, values);
    }
    return typeof key === 'string'
      ? `hashtextextended(${bind(values, key)}, 0)`
      : `${bind(values, String(key))}::bigint`;
  }

  // A string is never hashed or coerced here: the pair must name the same lock as raw SQL does.
  static #pairKey(key: unknown, values: string[]): string {
    if (key instanceof Fn && key.fn === 'hashtext') {
      return AdvisoryLocks.#hash(key, values);
    }
    if (!Number.isInteger(key) || (key as number) < -INT4_LIMIT || (key as number) >= INT4_LIMIT) {
      throw new TypeError(
        `Advisory lock keys of a pair must be int4 integers or hashtext() keys, got ${String(key)}`,
      );
    }
    return `${bind(values, String(key))}::int4`;
  }

  // Only the two hash functions over a bound string: a key never carries other SQL.
  static #hash(key: Fn, values: string[]): string {
    const [text, seed, ...rest] = key.args;
    const valid =
      typeof text === 'string' &&
      rest.length === 0 &&
      (key.fn === 'hashtext' ? seed === undefined : key.fn === 'hashtextextended');
    if (!valid) {
      throw new TypeError(
        'An advisory lock key must be hashtext() or hashtextextended() of a string',
      );
    }
    const hashed = bind(values, text);
    return key.fn === 'hashtext'
      ? `hashtext(${hashed})`
      : `hashtextextended(${hashed}, ${bind(values, AdvisoryLocks.#seed(seed))}::bigint)`;
  }

  static #seed(seed: unknown): string {
    if (typeof seed !== 'bigint' && !Number.isSafeInteger(seed)) {
      throw new TypeError(`The hashtextextended() seed must be an integer, got ${String(seed)}`);
    }
    return String(seed);
  }
}
