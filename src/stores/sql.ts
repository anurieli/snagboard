// ============================================================================
// SQL STORE: the one to use once real users are filing reports.
// ============================================================================
// Driver-agnostic on purpose: you hand it a `query` function, it never imports
// a database library, and so it works with node-postgres, postgres.js, better-
// sqlite3, libSQL/Turso, D1, Neon, or anything else you can wrap in six lines.
//
// Shape: the queryable columns are real columns, and the whole snag is also
// stored as JSON in `data`. That means filters use indexes, and adding a field
// to Snag never needs a migration. The JSON is the source of truth; the columns
// are a projection kept in sync on every write.
// ============================================================================

import type { Snag, SnagComment, SnagFilter, SnagStore, AttachmentRef } from "../types.js";
import { newId } from "../core/id.js";

export type SqlDialect = "postgres" | "sqlite";

export interface SqlStoreOptions {
  /**
   * Run one statement and return the rows. Placeholders are `$1, $2, ...` for
   * postgres and `?` for sqlite, matching what those drivers expect.
   *
   *   const store = sqlStore({
   *     query: (sql, params) => pool.query(sql, params).then((r) => r.rows),
   *   })
   */
  query(sql: string, params: unknown[]): Promise<Record<string, unknown>[]>;
  /** Defaults to `postgres`. */
  dialect?: SqlDialect;
  /** Defaults to `snags` / `snag_blobs`. */
  tablePrefix?: string;
}

export function sqlStore(options: SqlStoreOptions): SnagStore {
  const dialect = options.dialect ?? "postgres";
  const prefix = options.tablePrefix ?? "snag";
  const ITEMS = `${prefix}s`;
  const BLOBS = `${prefix}_blobs`;
  const pg = dialect === "postgres";

  // Placeholder generator: postgres numbers them, sqlite does not.
  let n = 0;
  const p = () => (pg ? `$${++n}` : "?");
  const reset = () => {
    n = 0;
  };

  const JSON_COL = pg ? "jsonb" : "text";
  const BLOB_COL = pg ? "bytea" : "blob";

  function decode(row: Record<string, unknown>): Snag {
    const raw = row.data;
    return (typeof raw === "string" ? JSON.parse(raw) : raw) as Snag;
  }

  function encode(snag: Snag): string {
    return JSON.stringify(snag);
  }

  async function writeItem(snag: Snag): Promise<Snag> {
    reset();
    await options.query(
      `insert into ${ITEMS} (id, created_at, reporter_id, lane, status, type, pickable_at, duplicate_of, data)
       values (${p()}, ${p()}, ${p()}, ${p()}, ${p()}, ${p()}, ${p()}, ${p()}, ${p()})
       on conflict (id) do update set
         lane = excluded.lane, status = excluded.status,
         type = excluded.type, pickable_at = excluded.pickable_at,
         duplicate_of = excluded.duplicate_of, data = excluded.data`,
      [
        snag.id,
        snag.createdAt,
        snag.reporter.id,
        snag.lane,
        snag.status,
        snag.type,
        snag.pickableAt ?? snag.createdAt,
        snag.duplicateOf ?? null,
        encode(snag),
      ],
    );
    return snag;
  }

  async function readItem(id: string): Promise<Snag | null> {
    reset();
    const rows = await options.query(`select data from ${ITEMS} where id = ${p()}`, [id]);
    return rows[0] ? decode(rows[0]) : null;
  }

  return {
    describe: () => `sql (${dialect}, tables ${ITEMS} + ${BLOBS})`,

    async init() {
      await options.query(
        `create table if not exists ${ITEMS} (
           id text primary key,
           created_at bigint not null,
           reporter_id text not null,
           lane text not null,
           status text not null,
           type text not null,
           pickable_at bigint not null default 0,
           duplicate_of text,
           data ${JSON_COL} not null
         )`,
        [],
      );
      // The board's three questions: which lane, whose is it, newest first.
      await options.query(
        `create index if not exists ${ITEMS}_lane_status_idx on ${ITEMS} (lane, status, created_at desc)`,
        [],
      );
      await options.query(
        `create index if not exists ${ITEMS}_reporter_idx on ${ITEMS} (reporter_id, created_at desc)`,
        [],
      );
      await options.query(
        `create table if not exists ${BLOBS} (
           ref text primary key,
           content_type text not null,
           data ${BLOB_COL} not null
         )`,
        [],
      );
    },

    create: writeItem,
    get: readItem,

    async list(filter: SnagFilter) {
      reset();
      const where: string[] = [];
      const params: unknown[] = [];
      const add = (col: string, value: unknown) => {
        where.push(`${col} = ${p()}`);
        params.push(value);
      };
      if (filter.lane) add("lane", filter.lane);
      if (filter.status) add("status", filter.status);
      if (filter.type) add("type", filter.type);
      if (filter.reporterId) add("reporter_id", filter.reporterId);
      if (filter.pickable) {
        where.push(`pickable_at <= ${p()}`);
        params.push(Date.now());
      }
      if (filter.excludeDuplicates) where.push("duplicate_of is null");

      const clause = where.length ? `where ${where.join(" and ")}` : "";
      let sql = `select data from ${ITEMS} ${clause} order by created_at desc`;
      if (filter.limit) {
        sql += ` limit ${p()}`;
        params.push(filter.limit);
      }
      const rows = await options.query(sql, params);
      return rows.map(decode);
    },

    async update(id, patch) {
      const existing = await readItem(id);
      if (!existing) return null;
      return writeItem({ ...existing, ...patch, id: existing.id });
    },

    async addComment(id, comment: SnagComment) {
      const existing = await readItem(id);
      if (!existing) return null;
      return writeItem({ ...existing, comments: [...existing.comments, comment] });
    },

    async putBlob(data, contentType) {
      reset();
      const ref: AttachmentRef = newId();
      await options.query(
        `insert into ${BLOBS} (ref, content_type, data) values (${p()}, ${p()}, ${p()})`,
        [ref, contentType, pg ? Buffer.from(data) : Buffer.from(data)],
      );
      return ref;
    },

    async getBlob(ref) {
      reset();
      const rows = await options.query(
        `select content_type, data from ${BLOBS} where ref = ${p()}`,
        [ref],
      );
      const row = rows[0];
      if (!row) return null;
      const raw = row.data as Buffer | Uint8Array;
      return {
        data: raw instanceof Uint8Array ? raw : new Uint8Array(raw),
        contentType: String(row.content_type),
      };
    },
  };
}
