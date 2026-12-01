import { describe, expect, it } from "vitest";
import {
  chatUserOutputRequirements,
  checkFields,
  defaultInstructions,
  formatFieldDescription,
  formatTaskDescription,
  jsonUserOutputRequirements,
  objectValue,
  renderChatFields,
  signatureLabel
} from "../../src/adapters/format";
import { schema } from "../../src/signatures/schema";
import { Signature } from "../../src/signatures/signature";

describe("format helpers", () => {
  const signature = Signature.with({
    inputFields: schema.object({ question: schema.string("The question.") }),
    outputFields: schema.object({
      answer: schema.string("The answer."),
      score: schema.number()
    })
  });

  it("builds default instructions and labels", () => {
    expect(defaultInstructions(signature.inputFields, signature.outputFields)).toBe(
      "Given the fields `question`, produce the fields `answer`, `score`.",
    );
    expect(signatureLabel(signature)).toBe("question -> answer, score");
  });

  it("formats field and task descriptions", () => {
    expect(formatFieldDescription(signature.inputFields, signature.outputFields)).toContain(
      "`question` (string): The question.",
    );
    expect(formatTaskDescription("  Be helpful.\n  Stay brief.")).toContain("Be helpful.");
  });

  it("builds chat and json output requirements", () => {
    expect(chatUserOutputRequirements(signature.outputFields)).toContain("[[ ## answer ## ]]");
    expect(chatUserOutputRequirements(signature.outputFields)).toContain("(must be a number)");
    expect(jsonUserOutputRequirements(signature.outputFields)).toContain("`score` (must be a number)");
    expect(chatUserOutputRequirements(schema.object({}))).toBe("");
  });

  it("renders chat fields and validates object values", () => {
    expect(renderChatFields({ question: "hi" }, signature.inputFields, JSON.stringify, true)).toBe(
      "[[ ## question ## ]]\nhi\n\n[[ ## completed ## ]]",
    );
    expect(objectValue({ a: 1 })).toEqual({ a: 1 });
    expect(() => objectValue([])).toThrow(/expects an object/);
    expect(() => checkFields({ answer: { type: "string" } }, { answer: 1 })).toThrow(
      /Expected output field "answer"/,
    );
  });
});
