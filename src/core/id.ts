// Short, sortable, collision-resistant ids. Sortable matters: ids sort into
// creation order, so a store that has no index still lists newest-first cheaply.

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

function randomPart(len: number): string {
  const bytes = new Uint8Array(len);
  // globalThis.crypto is present in Node 19+, Deno, Bun, workers, and browsers.
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}

/**
 * `<base36 ms timestamp><8 random>`, e.g. `m5k2p9x1a7f3qz2b`.
 * Lexicographic order matches chronological order for any date this century.
 */
export function newId(now: number = Date.now()): string {
  return now.toString(36).padStart(8, "0") + randomPart(8);
}
