import { schema } from "../signatures/schema";
import { defineClassType } from "./type";

export interface TurnBudgetRaw {
  readonly max: number;
  readonly remaining: number;
}

function assertTurnBudget(max: number, remaining: number): void {
  if (!Number.isSafeInteger(max) || max < 1) {
    throw new RangeError("TurnBudget max must be a positive integer");
  }
  if (!Number.isSafeInteger(remaining) || remaining < 0 || remaining > max) {
    throw new RangeError("TurnBudget remaining must be an integer between 0 and max");
  }
}

/** How many agent turns remain. Constructible and usable directly as a signature field type. */
class TurnBudgetClass {
  /** Maximum number of agent turns. */
  readonly max: number;
  /** Turns left, including the current one. `0` means no budgeted turns remain. */
  readonly remaining: number;

  constructor(max: number, remaining = max) {
    assertTurnBudget(max, remaining);
    this.max = max;
    this.remaining = remaining;
  }

  /** Spend one turn; clamps at zero. */
  consume() {
    return this.remaining === 0 ? this : new TurnBudgetClass(this.max, this.remaining - 1);
  }

  /** Reset remaining turns (defaults back to `max`). */
  reset(remaining = this.max) {
    return new TurnBudgetClass(this.max, remaining);
  }

  toString(): string {
    if (this.remaining === 0) {
      return "No turns remain.";
    }
    const turn = this.max - this.remaining + 1;
    const after = this.remaining - 1;
    return `Turn ${turn} of ${this.max} (${after === 0 ? "this is your last turn" : `${after} more after this one`}).`;
  }
};

export const TurnBudget = defineClassType(TurnBudgetClass, {
  // Wire/prompt JSON schema stays a plain string; runtime accepts `{ max, remaining }`
  // or an existing TurnBudget so modules can manage the budget as structured state.
  schema: schema.custom<TurnBudgetRaw, TurnBudgetRaw>({
    validate(value) {
      if (value instanceof TurnBudgetClass) {
        return { value: { max: value.max, remaining: value.remaining } };
      }
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        return { issues: [{ message: "Expected turn budget object" }] };
      }
      const max = (value as { max?: unknown }).max;
      const remaining = (value as { remaining?: unknown }).remaining;
      if (typeof max !== "number" || typeof remaining !== "number") {
        return { issues: [{ message: "Expected turn budget with numeric max and remaining" }] };
      }
      try {
        assertTurnBudget(max, remaining);
      } catch (error) {
        return { issues: [{ message: error instanceof Error ? error.message : "Invalid turn budget" }] };
      }
      return { value: { max, remaining } };
    },
    jsonSchema: {
      input: () => ({
        type: "string",
        description: "Your current turn and how many turns remain."
      }),
      output: () => ({
        type: "string",
        description: "Your current turn and how many turns remain."
      })
    }
  }),
  parse: (raw) => new TurnBudgetClass(raw.max, raw.remaining),
  format: (budget) => ({ type: "text", text: budget.toString() })
});
