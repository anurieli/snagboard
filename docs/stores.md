# Stores

A store is where snags and their images live. It is always the host application's own storage. snagboard has no database of its own and no service to talk to.

## The three that ship

### `fileStore({ dir })`

```ts
import { fileStore } from "snagboard/stores/file";
store: fileStore(); // writes to .snag/ in the working directory
```

JSON files under `.snag/items/`, images under `.snag/blobs/`, and a `.gitignore` written for you so reports and screenshots of your app never get committed by accident.

This is the default because it makes the common case free: you are building your own app on localhost, you want the tab and the board, and you do not want to add a table to anything. It is also why the CLI needs no server and no token while you develop, since an agent on the same machine just reads the directory.

**It does not work on serverless.** Vercel, Lambda, Netlify, and Cloudflare have ephemeral filesystems, so every report vanishes on your next deploy. `npx snag doctor` detects these environments and fails. It also has no cross-process lock, so it is wrong for more than one instance.

### `sqlStore({ query, dialect, tablePrefix })`

```ts
import { sqlStore } from "snagboard/stores/sql";

store: sqlStore({
  query: (sql, params) => pool.query(sql, params).then((r) => r.rows),
});
```

Driver-agnostic: it never imports a database library, so it works with node-postgres, postgres.js, better-sqlite3, libSQL/Turso, D1, and Neon. Pass `dialect: "sqlite"` for `?` placeholders instead of `$1`.

Two tables are created on first use (`snags` and `snag_blobs`, renameable with `tablePrefix`). The queryable fields are real columns and the whole snag is also stored as JSON, so filters use indexes and adding a field to `Snag` never needs a migration.

### `memoryStore()`

Everything is lost on restart, which is the point. For tests and throwaway demos.

## Writing your own

Nine methods. Two are optional.

```ts
interface SnagStore {
  create(snag: Snag): Promise<Snag>;
  get(id: string): Promise<Snag | null>;
  list(filter: SnagFilter): Promise<Snag[]>;
  update(id: string, patch: Partial<Snag>): Promise<Snag | null>;
  addComment(id: string, comment: SnagComment): Promise<Snag | null>;
  putBlob(data: Uint8Array, contentType: string): Promise<AttachmentRef>;
  getBlob(ref: AttachmentRef): Promise<{ data: Uint8Array; contentType: string } | null>;
  init?(): Promise<void>;      // called once, before the first request
  describe?(): string;         // shown by snag doctor
}
```

### The contract

1. **`get` and `update` return null for an unknown id.** They never throw. The handler turns null into a 404.
2. **`list` returns newest first** and honours every field on `SnagFilter`: `lane`, `status`, `type`, `reporterId`, `pickable`, `excludeDuplicates`, `limit`. If your backend cannot push a predicate down, import `applyFilter` from `snagboard` and run it in memory, which is what the file and memory stores do.
3. **`update` is a patch.** Merge over the existing row and never lose a field you were not given. `id` is never changed.
4. **`addComment` appends** and preserves order.
5. **`putBlob` returns an opaque ref.** Whatever string you want. Never parse a ref you did not mint, and validate anything that arrives from outside: the file store rejects any ref that is not a plain `name.ext`, because a ref off the wire is user input and `../../etc/passwd` is a ref.
6. **Do not implement access control.** Stores are dumb on purpose. The owner-versus-self rule lives in the request handler so it exists exactly once and cannot be got wrong differently in each backend. A store that filters by user will silently break the owner's view.

### Testing yours

`tests/stores.test.ts` runs one contract suite against all three shipped stores. Add yours to the bottom of that file and it is held to the same behaviour:

```ts
contractTests("mine", async () => myStore({ ... }));
```

That is the fastest way to know your store is correct, and it is why the three shipped ones cannot drift apart.
