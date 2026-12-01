import type { Example } from "../primitives/example";
import type { Metric } from "./metric";
import { Prediction } from "../primitives/prediction";

/** Same character set as Python `string.punctuation`. */
const PUNCTUATION = new Set(`!"#$%&'()*+,-./:;<=>?@[\\]^_\`{|}~`);

/**
 * Normalize text for string comparisons (aligned with DSPy `normalize_text`):
 * NFD, lowercase, strip punctuation, drop English articles, collapse whitespace.
 */
export function normalizeText(value: string): string {
  const lower = value.normalize("NFD").toLowerCase();
  let withoutPunctuation = "";
  for (const ch of lower) {
    if (!PUNCTUATION.has(ch)) {
      withoutPunctuation += ch;
    }
  }
  const withoutArticles = withoutPunctuation.replace(/\b(a|an|the)\b/g, " ");
  return withoutArticles.split(/\s+/).filter(Boolean).join(" ");
}

function predictionField(
  prediction: Prediction<Record<string, unknown>> | Record<string, unknown>,
  field: string,
): unknown {
  const values = prediction instanceof Prediction ? prediction.values : prediction;
  return values[field];
}

/**
 * Exact-match metric on a label field after {@link normalizeText}.
 * Compares `example.labels[field]` to `prediction.values[field]` (or a bare object).
 */
export function exactMatch<I, L extends Record<string, unknown>, K extends keyof L & string>(
  field: K,
): Metric<I, L, Prediction<Record<string, unknown>> | Record<string, unknown>> {
  return (example: Example<I, L>, prediction) => {
    const gold = example.labels[field];
    const pred = predictionField(prediction, field);
    return normalizeText(String(gold ?? "")) === normalizeText(String(pred ?? ""));
  };
}
