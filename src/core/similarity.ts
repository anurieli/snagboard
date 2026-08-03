// ============================================================================
// SIMILARITY: how snagboard notices that two people reported the same thing.
// ============================================================================
// Deliberately NOT a model. This runs on every submission, in the request path,
// on the host's own server, and it has to be free, instant, deterministic, and
// explainable. An embedding call would be none of those, and would drag an API
// key into a tool whose whole pitch is that it has no dependencies.
//
// What it does instead: character trigrams plus word overlap. Trigrams survive
// typos, plurals, and different word order ("save button broken" vs "the save
// button is broken"), which is exactly the shape of duplicate bug reports.
// Word overlap guards against trigram coincidences between short strings.
//
// What it will NOT catch: paraphrase with no shared vocabulary. "I can't log
// in" and "authentication is busted" score near zero. That is why a strong
// match links and a weak match only *suggests*, and why nothing is ever
// deleted or merged automatically.
// ============================================================================

/** Words carrying no signal about what is broken. */
const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "but", "by", "can", "cant", "do", "does", "for",
  "from", "get", "gets", "had", "has", "have", "how", "i", "if", "in", "is", "it", "its", "just",
  "me", "my", "no", "not", "of", "on", "or", "so", "that", "the", "then", "there", "this", "to",
  "up", "was", "we", "what", "when", "why", "will", "with", "you", "your",
]);

/** Lowercase, strip punctuation, collapse whitespace. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Crudest possible stemmer: strip a few English suffixes so "buffers",
 * "buffered", and "buffering" all land on "buffer".
 *
 * This is not linguistics and does not try to be. It exists because a bug
 * report and a changelog line describing the same thing almost never inflect a
 * verb the same way ("the export buffers everything" against "rewrote the
 * export to stop buffering"), and without it those two share no words at all.
 * It over-stems happily ("everything" becomes "everyth"), which costs nothing:
 * both sides are stemmed the same way, so they still match each other.
 */
export function stem(word: string): string {
  for (const suffix of ["ing", "ed", "es", "s"]) {
    // Keep at least four characters, so "is" and "does" survive intact.
    if (word.length > suffix.length + 3 && word.endsWith(suffix)) {
      return word.slice(0, -suffix.length);
    }
  }
  return word;
}

/** Content words: stopwords removed, stemmed, deduplicated. */
export function contentWords(text: string): Set<string> {
  return new Set(
    normalize(text)
      .split(" ")
      .filter((word) => word.length > 2 && !STOPWORDS.has(word))
      .map(stem),
  );
}

/** Character trigrams of the normalized text. */
export function trigrams(text: string): Set<string> {
  const normalized = ` ${normalize(text)} `;
  const out = new Set<string>();
  for (let i = 0; i < normalized.length - 2; i++) out.add(normalized.slice(i, i + 3));
  return out;
}

function countShared<T>(a: Set<T>, b: Set<T>): number {
  let shared = 0;
  for (const item of a) if (b.has(item)) shared++;
  return shared;
}

function jaccard<T>(a: Set<T>, b: Set<T>): number {
  if (a.size === 0 || b.size === 0) return 0;
  const shared = countShared(a, b);
  return shared / (a.size + b.size - shared);
}

/**
 * Overlap coefficient: shared over the SMALLER set.
 *
 * Used when comparing texts of very different lengths, which is exactly the
 * changelog case: a terse one-line entry against a rambling bug report. Jaccard
 * punishes the length difference and buries a real match; this does not.
 */
function containment<T>(a: Set<T>, b: Set<T>): number {
  if (a.size === 0 || b.size === 0) return 0;
  return countShared(a, b) / Math.min(a.size, b.size);
}

/**
 * `balanced`     two reports of similar length. Trigrams lead, words confirm.
 * `containment`  a long report against a short reference line, e.g. a changelog
 *                entry. Shared vocabulary over the shorter side.
 */
export type SimilarityMode = "balanced" | "containment";

export interface SimilarityDetail {
  /** 0 to 1. What the thresholds are compared against. */
  score: number;
  trigram: number;
  words: number;
  /** Content words both texts used. This is what gets shown as the reason. */
  shared: string[];
}

/**
 * How alike two reports are.
 *
 * The score is the trigram overlap, held back when the two texts share almost
 * no actual content words. Without that guard, two short reports about
 * completely different things score high purely on English-language trigrams
 * ("the", "ing", "ion").
 */
export function similarity(a: string, b: string, mode: SimilarityMode = "balanced"): SimilarityDetail {
  const trigram = jaccard(trigrams(a), trigrams(b));
  const wordsA = contentWords(a);
  const wordsB = contentWords(b);
  const shared = [...wordsA].filter((word) => wordsB.has(word));

  if (mode === "containment") {
    // Comparing a long report against a short reference line. Vocabulary is the
    // signal; trigram overlap is mostly noise from the length difference.
    const words = containment(wordsA, wordsB);
    return { score: shared.length === 0 ? 0 : words, trigram, words, shared };
  }

  const words = jaccard(wordsA, wordsB);
  // Two reports that share no vocabulary are not duplicates however their
  // trigrams line up. Below one shared content word, cap the score hard.
  const score = shared.length === 0 ? Math.min(trigram, 0.2) : trigram * 0.7 + words * 0.3;
  return { score, trigram, words, shared };
}
