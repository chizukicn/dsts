import { describe, expect, it } from "vitest";
import { exactMatch, normalizeText } from "../../src/evaluate/metrics";
import { Example } from "../../src/primitives/example";
import { Prediction } from "../../src/primitives/prediction";

describe("normalizeText", () => {
  it("matches DSPy-style normalization", () => {
    expect(normalizeText("The,  Eiffel  Tower!")).toBe("eiffel tower");
    expect(normalizeText("Paris")).toBe("paris");
  });
});

describe("exactMatch", () => {
  const metric = exactMatch("answer");

  it("compares normalized label and prediction field", () => {
    const example = new Example({ question: "q" }, { answer: "The Eiffel Tower" });
    expect(metric(example, new Prediction({ answer: "eiffel tower" }))).toBe(true);
    expect(metric(example, { answer: "Louvre" })).toBe(false);
  });
});
